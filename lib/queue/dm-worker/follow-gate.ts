import type { Job } from "bullmq";
import { prisma } from "@/lib/db/client";
import {
  classifySendError,
  isConfirmedSendRejection,
} from "@/lib/instagram/delivery-errors";
import {
  getUserFollowStatus,
  sendDirectMessage,
  type InstagramContext,
} from "@/lib/instagram/provider";
import {
  FOLLOWUP_JOB_NAME,
  getDMQueue,
  getRedisConnection,
  POSTBACK_JOB_NAME,
  type ProcessCommentJob,
  type ProcessPostbackJob,
} from "@/lib/queue/client";
import { MAX_COMMENT_SEND_ATTEMPTS } from "@/lib/queue/comment-delivery";
import {
  ACCOUNT_BLOCK_PAUSE_MS,
  releaseDMSlot,
  releaseHeldSlot,
  reserveDMSlot,
  type RateLimitResult,
} from "@/lib/utils/rate-limiter";
import {
  ACCOUNT_BLOCK_HOLD_MESSAGE,
  FOLLOW_RECHECK_DELAYS_MS,
  FOLLOW_RECHECK_TOTAL_MS,
  formatError,
} from "./types";

export async function shouldPromptForFollow(
  accessToken: InstagramContext,
  recipientId: string
): Promise<boolean> {
  const follows = await getUserFollowStatus({
    context: accessToken,
    recipientId,
  });
  return accessToken.provider === "ZERNIO"
    ? follows === false
    : follows !== true;
}

// A comment the rate limiter will not send now: queue it again for when it may,
// or log it as skipped once it has been held too often. Returns true when it
// was queued again; that job runs every matching campaign, so the caller must
// not hold the comment a second time for another one.
//
// The write is conditional, so a duplicate job can never overwrite a DM another
// job already sent or is sending. ownsClaim: this job's own claim is in flight
// (the send was refused), so it clears the unconfirmed flag the claim set.
export async function holdComment(
  job: Job<ProcessCommentJob>,
  automationId: string,
  matchedKeyword: string | null,
  rateLimit: RateLimitResult,
  {
    heldMessage,
    ownsClaim = false,
  }: { heldMessage?: string; ownsClaim?: boolean } = {}
): Promise<boolean> {
  const { instagramAccountId, commentId } = job.data;
  const where = {
    automationId,
    commentId,
    status: { not: "SENT" as const },
    dmDeliveryUnconfirmed: ownsClaim,
    attempts: { lt: MAX_COMMENT_SEND_ATTEMPTS },
  };
  const clearClaim = ownsClaim ? { dmDeliveryUnconfirmed: false } : {};

  if (rateLimit.shouldSkip) {
    await prisma.dmLog.updateMany({
      where,
      data: {
        status: "SKIPPED_RATE_LIMIT",
        matchedKeyword,
        errorMessage:
          "Instagram DM rate limit reached (hourly cap, or Instagram throttling the account)",
        ...clearClaim,
      },
    });
    return false;
  }

  const held = await prisma.dmLog.updateMany({
    where,
    data: {
      status: "PENDING",
      matchedKeyword,
      errorMessage:
        heldMessage ??
        (rateLimit.slotAt
          ? "Waiting for its send slot (comment DMs are paced); retry scheduled"
          : "Rate limited (hourly cap, or Instagram throttling the account); retry scheduled"),
      ...clearClaim,
    },
  });
  if (held.count !== 1) {
    // Nothing to hold (sent, claimed, or out of tries): give the slot back.
    if (rateLimit.slotAt) {
      await releaseHeldSlot(instagramAccountId, commentId, rateLimit.slotAt).catch(
        () => {}
      );
    }
    return false;
  }
  // Another job already holds this comment's slot and will send it.
  if (rateLimit.duplicate) return true;

  const requeueAttempt = (job.data.requeueAttempt ?? 0) + 1;
  await getDMQueue().add(
    "process-comment",
    { ...job.data, requeueAttempt, slotAt: rateLimit.slotAt },
    {
      delay: rateLimit.requeueDelayMs,
      // One id per slot for a paced hold: a fixed id could match a job kept from
      // an earlier hold of the same comment, and BullMQ would drop the add.
      // The block path's hold must never be dropped as a duplicate either.
      jobId: rateLimit.slotAt
        ? `comment_${instagramAccountId}_${commentId}_slot_${rateLimit.slotAt}`
        : ownsClaim
          ? `comment_${instagramAccountId}_${commentId}_block_${Date.now()}`
          : `comment_${instagramAccountId}_${commentId}_retry_${requeueAttempt}`,
    }
  );
  return true;
}

export async function tryHoldBlockedComment({
  job,
  automationId,
  matchedKeyword,
  existingAttempts,
}: {
  job: Job<ProcessCommentJob>;
  automationId: string;
  matchedKeyword: string | null;
  existingAttempts: number | undefined;
}): Promise<boolean> {
  const { instagramAccountId, commentId } = job.data;
  const requeueAttempt = job.data.requeueAttempt ?? 0;

  // The count after this job's own claim, read fresh: another job may have
  // claimed and been refused since existingLog was read.
  const attemptsNow =
    (
      await prisma.dmLog
        .findUnique({
          where: {
            automationId_commentId: {
              automationId,
              commentId,
            },
          },
          select: { attempts: true },
        })
        .catch(() => null)
    )?.attempts ?? (existingAttempts ?? 0) + 1;

  if (attemptsNow >= MAX_COMMENT_SEND_ATTEMPTS) {
    return false;
  }

  try {
    // Taken during the pause, so the slot is after it (and spaced out
    // from the other held comments when pacing is on).
    let hold = await reserveDMSlot(
      instagramAccountId,
      requeueAttempt,
      0,
      commentId
    );
    // The pause did not take, or another job claims to hold the comment
    // (it may be gone: its hold write can fail while this claim was in
    // flight). Hold for the pause anyway, with no slot: a live job will
    // make the requeued one a duplicate, which then steps aside.
    if (hold.allowed || hold.duplicate) {
      if (hold.reserved) await releaseDMSlot(instagramAccountId);
      hold = {
        ...hold,
        allowed: false,
        reserved: false,
        duplicate: false,
        shouldSkip: false,
        shouldRequeue: true,
        requeueDelayMs: ACCOUNT_BLOCK_PAUSE_MS,
        slotAt: undefined,
      };
    }
    const deferred = await holdComment(
      job,
      automationId,
      matchedKeyword,
      hold,
      { heldMessage: ACCOUNT_BLOCK_HOLD_MESSAGE, ownsClaim: true }
    );
    if (deferred) {
      console.warn(
        `[DM Worker] Instagram is refusing new conversations from ${instagramAccountId}: comment DMs paused, comment ${commentId} held for ${Math.round(hold.requeueDelayMs / 60_000)} min`
      );
      return true;
    }
  } catch (holdError) {
    console.error(
      "[DM Worker] Failed to hold a comment during an account block:",
      formatError(holdError)
    );
  }
  return false;
}

export async function sendPostbackOnce({
  operationId,
  send,
}: {
  operationId: string;
  send: () => Promise<unknown>;
}): Promise<boolean> {
  try {
    await prisma.postbackDelivery.create({ data: { id: operationId } });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    )
      return false;
    throw error;
  }
  try {
    await send();
    return true;
  } catch (error) {
    // A durable claim survives queue eviction, concurrent redelivery, and a
    // process crash during delivery. Only confirmed rejections permit retry.
    if (isConfirmedSendRejection(error)) {
      await prisma.postbackDelivery.delete({ where: { id: operationId } });
      throw error;
    }
    throw classifySendError(error);
  }
}

// Tells someone whose "I'm following" tap is being re-checked that it is being
// looked at, so the chat does not sit silent while Instagram catches up with
// the follow. Opt-in through FOLLOW_RECHECK_ACK_MESSAGE, and best-effort: it
// never holds up the re-check, which is already queued when this runs.
export async function sendFollowRecheckAck({
  context,
  instagramAccountId,
  automationId,
  userId,
  operationId,
}: {
  context: InstagramContext;
  instagramAccountId: string;
  automationId: string;
  userId: string;
  operationId: string | null;
}): Promise<void> {
  const message = process.env.FOLLOW_RECHECK_ACK_MESSAGE?.trim();
  if (!message) return;
  try {
    // One acknowledgement per re-check cycle: a burst of taps collapses into a
    // single re-check (bucketed job id) and should get a single reply too.
    const first = await getRedisConnection().set(
      `follow_recheck_ack:${automationId}:${userId}`,
      "1",
      "PX",
      FOLLOW_RECHECK_TOTAL_MS,
      "NX"
    );
    if (first !== "OK") return;
    const send = () =>
      sendDirectMessage({ context, instagramAccountId, userId, message });
    // Its own id: the tap's id is claimed later by the link or prompt that
    // the re-check sends, and claiming it here would suppress that message.
    // Without an id the Redis NX above is the only dedupe.
    if (operationId) {
      await sendPostbackOnce({ operationId: `${operationId}:ack`, send });
    } else {
      await send();
    }
  } catch (error) {
    console.log(
      "[DM Worker] Failed to send follow re-check acknowledgement:",
      formatError(error)
    );
  }
}

export async function handleFollowRecheckOrRejection({
  job,
  accessToken,
  automation,
  userId,
  commenterName,
  operationId,
}: {
  job: Job<ProcessPostbackJob>;
  accessToken: InstagramContext;
  automation: {
    id: string;
    name: string;
    workspaceId: string;
    instagramAccount: { instagramId: string };
  };
  userId: string;
  commenterName: string | null;
  operationId: string;
}): Promise<boolean> {
  // A `false` on a button tap: give the follow time to register and look
  // again, rather than rejecting someone who just followed.
  //
  // The job id is bucketed by the recheck window, not fixed per user.
  // BullMQ keeps completed jobs (removeOnComplete: count 1000) and silently
  // drops an add whose id is still retained, so a fixed id let a person be
  // re-checked once and then never again — their next false tap did
  // nothing at all, no link and no prompt. Bucketing still collapses a burst
  // of taps into a single re-check, which is what the fixed id was for.
  //
  // Jobs queued before re-checks were counted carry only `followRecheck`,
  // which meant one re-check done.
  const rechecksDone =
    job.data.followRecheckAttempt ?? (job.data.followRecheck ? 1 : 0);
  if (rechecksDone < FOLLOW_RECHECK_DELAYS_MS.length) {
    const delay = FOLLOW_RECHECK_DELAYS_MS[rechecksDone];
    const window = Math.floor(Date.now() / delay);
    await getDMQueue().add(
      POSTBACK_JOB_NAME,
      {
        ...job.data,
        followRecheck: true,
        followRecheckAttempt: rechecksDone + 1,
      },
      {
        delay,
        jobId: `postback_recheck_${automation.id}_${userId}_${rechecksDone + 1}_${window}`,
      }
    );
    if (rechecksDone === 0) {
      await sendFollowRecheckAck({
        context: accessToken,
        instagramAccountId: automation.instagramAccount.instagramId,
        automationId: automation.id,
        userId,
        operationId,
      });
    }
    return true;
  }

  // Last `false`: they are genuinely not following. Record it — this
  // branch used to return without writing anything at all, so a gate that
  // turned people away left no trace and its rejection rate could not be
  // measured, only guessed at from complaints.
  await prisma.operationalEvent
    .create({
      data: {
        workspaceId: automation.workspaceId,
        source: "WORKER",
        level: "INFO",
        message: "Follow gate rejected a button tap",
        payload: {
          automationId: automation.id,
          automationName: automation.name,
          userId,
          commenterName,
        },
      },
    })
    .catch(() => {});
  return false;
}

export async function scheduleFollowUpIfEnabled({
  automation,
  userId,
  commenterName,
}: {
  automation: {
    id: string;
    instagramAccountId: string;
    followUpEnabled: boolean;
    followUpMessage: string | null;
    followUpDelayMinutes: number | null;
    instagramAccount: { instagramId: string };
  };
  userId: string;
  commenterName: string | null;
}): Promise<void> {
  if (automation.followUpEnabled && automation.followUpMessage?.trim()) {
    const delayMs =
      Math.max(0, automation.followUpDelayMinutes ?? 0) * 60_000;
    await getDMQueue().add(
      FOLLOWUP_JOB_NAME,
      {
        instagramAccountId: automation.instagramAccount.instagramId,
        accountConnectionId: automation.instagramAccountId,
        userId,
        automationId: automation.id,
        commenterName,
      },
      {
        delay: delayMs,
        jobId: `followup_${automation.id}_${userId}`,
      }
    );
  }
}
