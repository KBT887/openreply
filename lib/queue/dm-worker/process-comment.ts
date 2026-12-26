import type { Job } from "bullmq";
import {
  releaseWorkspaceDMReservation,
  reserveWorkspaceDMSend,
} from "@/lib/billing/usage";
import { prisma } from "@/lib/db/client";
import {
  classifySendError,
  hasLegacyUnconfirmedDelivery,
  isConfirmedSendRejection,
  isDeliveryUnconfirmed,
} from "@/lib/instagram/delivery-errors";
import {
  createInstagramContext,
  hasInstagramCredentials,
  RateLimitError,
  type InstagramContext,
} from "@/lib/instagram/provider";
import type { ProcessCommentJob } from "@/lib/queue/client";
import {
  claimCommentDelivery,
  MAX_COMMENT_SEND_ATTEMPTS,
} from "@/lib/queue/comment-delivery";
import {
  ACCOUNT_BLOCK_PAUSE_MS,
  pauseDMSends,
  recordDelivery,
  recordThreadRefusal,
  releaseDMSlot,
  reserveDMSlot,
} from "@/lib/utils/rate-limiter";
import {
  deliverCommentPrivateReply,
  deliverPublicCommentReply,
} from "./delivery";
import {
  holdComment,
  shouldPromptForFollow,
  tryHoldBlockedComment,
} from "./follow-gate";
import { findCommentAutomations, matchAutomationTrigger } from "./triggers";
import { formatError, isThreadRefusal } from "./types";

export async function processComment(
  job: Job<ProcessCommentJob>
): Promise<void> {
  const {
    instagramAccountId,
    commentId,
    commentText,
    commenterId,
    commenterName,
    mediaId,
  } = job.data;
  const requeueAttempt = job.data.requeueAttempt ?? 0;

  const automations = await findCommentAutomations(job.data);

  // Set once this job has left the comment's DM to another job: it was held for
  // later (the requeued job runs every campaign again) or another job already
  // holds its slot. Public replies still go out for the remaining campaigns.
  let dmDeferred = false;

  for (const automation of automations) {
    const matchResult = matchAutomationTrigger(commentText, automation);
    if (!matchResult.matched) {
      continue;
    }

    const existingLog = await prisma.dmLog.findUnique({
      where: {
        automationId_commentId: {
          automationId: automation.id,
          commentId,
        },
      },
    });

    if (
      existingLog?.status === "FAILED" &&
      hasLegacyUnconfirmedDelivery(existingLog.errorMessage)
    ) {
      await prisma.dmLog.update({
        where: {
          automationId_commentId: { automationId: automation.id, commentId },
        },
        data: { dmDeliveryUnconfirmed: true },
      });
      existingLog.dmDeliveryUnconfirmed = true;
    }

    const alreadyDmd = existingLog?.status === "SENT";
    const alreadyPublicReplied = Boolean(existingLog?.publicReplySentAt);
    const needsDm =
      !alreadyDmd &&
      !existingLog?.dmDeliveryUnconfirmed &&
      (existingLog?.attempts ?? 0) < MAX_COMMENT_SEND_ATTEMPTS;

    // Skip only when there is genuinely nothing left to do. A comment whose DM
    // already sent but whose public reply never posted (e.g. it hit a rate
    // limit) must still come back so the public reply can be retried.
    if (existingLog?.status === "SKIPPED_PLAN_LIMIT") continue;
    if (
      !needsDm &&
      (alreadyPublicReplied ||
        existingLog?.publicReplyDeliveryUnconfirmed ||
        !automation.publicReplyEnabled)
    ) {
      continue;
    }

    if (!hasInstagramCredentials(automation.instagramAccount)) {
      await prisma.dmLog.upsert({
        where: {
          automationId_commentId: {
            automationId: automation.id,
            commentId,
          },
        },
        create: {
          workspaceId: automation.workspaceId,
          automationId: automation.id,
          instagramAccountId: automation.instagramAccountId,
          commenterId,
          commenterName,
          commentText,
          commentId,
          matchedKeyword: matchResult.matchedKeyword,
          status: "FAILED",
          errorMessage: "No Instagram access token available",
        },
        update: {
          status: "FAILED",
          errorMessage: "No Instagram access token available",
        },
      });
      continue;
    }

    let accessToken: InstagramContext;
    try {
      accessToken = await createInstagramContext(
        automation.instagramAccount,
        `${job.id}:${automation.id}`
      );
    } catch {
      await prisma.dmLog.upsert({
        where: {
          automationId_commentId: {
            automationId: automation.id,
            commentId,
          },
        },
        create: {
          workspaceId: automation.workspaceId,
          automationId: automation.id,
          instagramAccountId: automation.instagramAccountId,
          commenterId,
          commenterName,
          commentText,
          commentId,
          matchedKeyword: matchResult.matchedKeyword,
          status: "FAILED",
          errorMessage: "Failed to decrypt Instagram access token",
        },
        update: {
          status: "FAILED",
          errorMessage: "Failed to decrypt Instagram access token",
        },
      });
      continue;
    }

    await prisma.dmLog.upsert({
      where: {
        automationId_commentId: { automationId: automation.id, commentId },
      },
      create: {
        workspaceId: automation.workspaceId,
        automationId: automation.id,
        instagramAccountId: automation.instagramAccountId,
        commenterId,
        commenterName,
        commentText,
        commentId,
        matchedKeyword: matchResult.matchedKeyword,
        status: "PENDING",
      },
      update: {},
    });

    await deliverPublicCommentReply({
      automation,
      accessToken,
      commentId,
      commenterName,
      mediaId,
      existingLog,
    });

    // DM already sent on an earlier pass; the public reply retry above was all
    // this run needed. Don't re-send the DM.
    if (!needsDm || dmDeferred) continue;

    // Meta allows exactly ONE private reply per comment, ever — across every
    // campaign. When several campaigns match the same comment (duplicated
    // campaigns, or an any-post campaign overlapping a post-specific one), only
    // the first can deliver; the rest would fail with "The comment is invalid
    // for a private reply". Skip them explicitly instead of burning an API call
    // and logging a failure the user can do nothing about. The public reply
    // above still goes out per campaign — only the DM leg is deduped.
    const privateReplyUsedBy = await prisma.dmLog.findFirst({
      where: {
        commentId,
        status: "SENT",
        automationId: { not: automation.id },
      },
      select: { automation: { select: { name: true } } },
    });
    if (privateReplyUsedBy) {
      await prisma.dmLog.update({
        where: {
          automationId_commentId: { automationId: automation.id, commentId },
        },
        data: {
          status: "SKIPPED_DEDUP",
          matchedKeyword: matchResult.matchedKeyword,
          errorMessage: `Another campaign (${privateReplyUsedBy.automation?.name ?? "unknown"}) already sent the one private reply Instagram allows for this comment`,
        },
      });
      continue;
    }

    const usage = await reserveWorkspaceDMSend(automation.workspaceId);
    if (!usage.allowed) {
      await prisma.dmLog.update({
        where: {
          automationId_commentId: {
            automationId: automation.id,
            commentId,
          },
        },
        data: {
          status: "SKIPPED_PLAN_LIMIT",
          matchedKeyword: matchResult.matchedKeyword,
          errorMessage: `Monthly DM limit reached (${usage.limit})`,
        },
      });
      continue;
    }

    let rateLimit;
    try {
      rateLimit = await reserveDMSlot(
        instagramAccountId,
        requeueAttempt,
        job.data.slotAt,
        commentId
      );
    } catch (error) {
      await releaseWorkspaceDMReservation(
        automation.workspaceId,
        usage.periodStart
      );
      await prisma.dmLog.update({
        where: {
          automationId_commentId: {
            automationId: automation.id,
            commentId,
          },
        },
        data: {
          status: "FAILED",
          errorMessage: formatError(error),
        },
      });
      throw error;
    }

    if (!rateLimit.allowed) {
      await releaseWorkspaceDMReservation(
        automation.workspaceId,
        usage.periodStart
      );
      dmDeferred =
        rateLimit.duplicate ||
        (await holdComment(
          job,
          automation.id,
          matchResult.matchedKeyword,
          rateLimit
        ));
      continue;
    }

    // With an opening DM, the private reply is a button message; tapping it
    // fires a postback that delivers the reveal (see processPostback). Without
    // one, we send the reveal text directly as today.
    const useOpeningDm =
      automation.openingDmEnabled &&
      Boolean(automation.openingDmMessage) &&
      Boolean(automation.openingDmButtonLabel);

    // Follow-gating: the link is revealed only after a follow. When an opening
    // DM is enabled it comes FIRST, and its button routes into the follow check
    // (opening DM → follow gate → link). Without an opening DM, we check follow
    // status at comment time: confirmed followers get the link now, everyone
    // else gets the "follow me first" prompt (re-verified on tap).
    let sendFollowPrompt = false;
    if (automation.requireFollow && !useOpeningDm) {
      sendFollowPrompt = await shouldPromptForFollow(accessToken, commenterId);
    }

    let claimed;
    try {
      claimed = await claimCommentDelivery(automation.id, commentId, "dm");
    } catch (error) {
      if (rateLimit?.reserved) await releaseDMSlot(instagramAccountId);
      await releaseWorkspaceDMReservation(
        automation.workspaceId,
        usage.periodStart
      );
      throw error;
    }
    if (!claimed) {
      if (rateLimit?.reserved) await releaseDMSlot(instagramAccountId);
      await releaseWorkspaceDMReservation(
        automation.workspaceId,
        usage.periodStart
      );
      continue;
    }

    let delivered = false;
    try {
      await deliverCommentPrivateReply({
        automation,
        accessToken,
        commentId,
        commenterId,
        commenterName,
        mediaId,
        useOpeningDm,
        sendFollowPrompt,
      });

      delivered = true;
      await prisma.dmLog.update({
        where: {
          automationId_commentId: {
            automationId: automation.id,
            commentId,
          },
        },
        data: {
          status: "SENT",
          dmSentAt: new Date(),
          dmDeliveryUnconfirmed: false,
          errorMessage: null,
        },
      });
      // The account can still open conversations: start the refusal count again.
      await recordDelivery(instagramAccountId).catch((recordError) =>
        console.error(
          "[DM Worker] Failed to record a delivery:",
          formatError(recordError)
        )
      );
    } catch (error) {
      const sendError = classifySendError(error);
      // Retain reservations if the provider may have delivered the message.
      if (isConfirmedSendRejection(sendError)) {
        if (rateLimit?.reserved) await releaseDMSlot(instagramAccountId);
        await releaseWorkspaceDMReservation(
          automation.workspaceId,
          usage.periodStart
        );
      }
      // Meta is throttling the account: stop every queued comment for it from
      // sending until the pause ends, instead of each one failing in turn and
      // keeping the account throttled.
      if (sendError instanceof RateLimitError) {
        await pauseDMSends(instagramAccountId).catch((pauseError) =>
          console.error(
            "[DM Worker] Failed to pause sends after a rate limit:",
            formatError(pauseError)
          )
        );
      }
      // Instagram refusing every new conversation from the account: pause it,
      // and hold this comment for when the block lifts instead of dropping it.
      const accountBlocked =
        !delivered &&
        isThreadRefusal(sendError) &&
        (await recordThreadRefusal(instagramAccountId, commenterId).catch(
          (recordError) => {
            console.error(
              "[DM Worker] Failed to record a thread refusal:",
              formatError(recordError)
            );
            return false;
          }
        ));
      if (accountBlocked) {
        await pauseDMSends(instagramAccountId, ACCOUNT_BLOCK_PAUSE_MS).catch(
          (pauseError) =>
            console.error(
              "[DM Worker] Failed to pause sends for an account block:",
              formatError(pauseError)
            )
        );
        const deferred = await tryHoldBlockedComment({
          job,
          automationId: automation.id,
          matchedKeyword: matchResult.matchedKeyword,
          existingAttempts: existingLog?.attempts,
        });
        if (deferred) {
          dmDeferred = true;
          continue;
        }
      }
      await prisma.dmLog.update({
        where: {
          automationId_commentId: { automationId: automation.id, commentId },
        },
        data: {
          status: delivered ? "SENT" : "FAILED",
          ...(delivered ? { dmSentAt: new Date() } : {}),
          errorMessage: formatError(sendError),
          dmDeliveryUnconfirmed: isDeliveryUnconfirmed(sendError),
        },
      });
      throw sendError;
    }
  }
}
