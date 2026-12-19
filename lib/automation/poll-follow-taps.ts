import { prisma } from "@/lib/db/client";
import { getConversations } from "@/lib/meta/client";
import { createInstagramContext, type ProviderAccount } from "@/lib/instagram/context";
import { getDMQueue, getRedisConnection, POSTBACK_JOB_NAME } from "@/lib/queue/client";

/**
 * Follow-gate fallback for Meta apps on Unified login.
 *
 * Under Unified login Meta delivers comment webhooks but never the
 * messaging_postbacks or messages webhooks (upstream issues #138, #141). The
 * follow prompt's "i'm following" button is still sent and tapped, but the tap
 * never reaches /api/webhook, so the link is never revealed.
 *
 * The taps and DMs do show up in the Conversations API within seconds, so this
 * reads each gated account's inbox once a minute and turns a fresh reply from
 * someone who got a follow prompt into the same `followcheck:` postback job a
 * real webhook would have queued. The worker then verifies the follow with
 * is_user_follow_business and sends the link, or re-prompts a non-follower.
 *
 * To keep a free Neon database able to scale to zero, the per-minute path
 * reads only Redis and the Graph API. Postgres is touched when the target list
 * is refreshed (with the 30-minute comment poll, or when the cache is empty)
 * and when a candidate reply is found.
 */

const TARGETS_KEY = "followgate:targets";
const TARGETS_TTL_SECONDS = 35 * 60;
const SEEN_TTL_SECONDS = 3 * 24 * 60 * 60;
// Only replies this recent count, so a cold start never replays an old inbox.
const MAX_REPLY_AGE_MS = 20 * 60_000;

// Typed replies that mean "I followed", for people who answer instead of tapping.
const TYPED_CONFIRMATIONS = [
  // Answers to "are you following?"
  "yes",
  "yes i am",
  "yes i'm following",
  "yes im following",
  "yep",
  "yeah",
  "yea",
  "ya",
  "i am",
  "done",
  "followed",
  "following",
  "i followed",
  "i'm following",
  "im following",
  "i am following",
  "followed you",
  "following you",
];

// Taps on (or typed answers to) an opening DM such as "Want me to send you the
// link?". These are queued with the ":open" marker, so a non-follower gets the
// follow prompt straight away instead of the delayed re-checks a "yes, I'm
// following" claim earns.
const OPENING_CONFIRMATIONS = [
  "send me the link",
  "send the link",
  "send it",
  "yes please",
  "link please",
];

type GatedAccount = {
  account: ProviderAccount & { id: string };
  automationIds: string[];
  buttonLabels: string[];
  // Optional so a target list cached before this field existed still loads.
  openingLabels?: string[];
};

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Reload the follow-gated campaigns from Postgres into Redis. */
export async function refreshFollowGateTargets(): Promise<GatedAccount[]> {
  const automations = await prisma.automation.findMany({
    where: { isActive: true, requireFollow: true },
    select: {
      id: true,
      followPromptButtonLabel: true,
      openingDmEnabled: true,
      openingDmButtonLabel: true,
      instagramAccount: {
        select: {
          id: true,
          provider: true,
          metaLogin: true,
          workspaceId: true,
          zernioAccountId: true,
          instagramId: true,
          accessToken: true,
        },
      },
    },
  });

  const byAccount = new Map<string, GatedAccount>();
  for (const automation of automations) {
    const account = automation.instagramAccount;
    // Zernio delivers its own webhooks; only direct Meta connections need this.
    if (account.provider !== "META" || !account.accessToken) continue;
    const entry = byAccount.get(account.id) ?? {
      account,
      automationIds: [],
      buttonLabels: [],
      openingLabels: [],
    };
    entry.automationIds.push(automation.id);
    entry.buttonLabels.push(normalize(automation.followPromptButtonLabel || "i'm following"));
    if (automation.openingDmEnabled && automation.openingDmButtonLabel) {
      entry.openingLabels!.push(normalize(automation.openingDmButtonLabel));
    }
    byAccount.set(account.id, entry);
  }

  const targets = [...byAccount.values()];
  // The access token is stored as it is in Postgres: encrypted with ENCRYPTION_KEY.
  await getRedisConnection().set(TARGETS_KEY, JSON.stringify(targets), "EX", TARGETS_TTL_SECONDS);
  return targets;
}

async function loadTargets(): Promise<GatedAccount[]> {
  const cached = await getRedisConnection().get(TARGETS_KEY);
  if (cached) return JSON.parse(cached) as GatedAccount[];
  return refreshFollowGateTargets();
}

/** Read gated inboxes and queue a follow check for each fresh "I followed" reply. */
export async function pollFollowTaps(): Promise<{ accounts: number; queued: number }> {
  const targets = await loadTargets();
  if (targets.length === 0) return { accounts: 0, queued: 0 };

  const redis = getRedisConnection();
  const queue = getDMQueue();
  const cutoff = Date.now() - MAX_REPLY_AGE_MS;
  let queued = 0;

  for (const target of targets) {
    const { account } = target;
    let conversations;
    try {
      const context = await createInstagramContext(account);
      if (context.provider !== "META") continue;
      conversations = await getConversations(
        { accessToken: context.accessToken, unifiedLogin: context.unifiedLogin },
        account.instagramId
      );
    } catch (error) {
      console.error(
        "[Follow taps] Inbox read failed:",
        error instanceof Error ? error.message : error
      );
      continue;
    }

    const followClaims = new Set([...TYPED_CONFIRMATIONS, ...target.buttonLabels]);
    const openingTaps = new Set([...OPENING_CONFIRMATIONS, ...(target.openingLabels ?? [])]);

    for (const conversation of conversations) {
      // Conversations come newest first; stop at the first stale one.
      if (conversation.updated_time && Date.parse(conversation.updated_time) < cutoff) break;
      const last = conversation.messages?.data?.[0];
      if (!last?.id || !last.from?.id || !last.message) continue;
      if (last.from.id === account.instagramId) continue;
      if (last.created_time && Date.parse(last.created_time) < cutoff) continue;
      const text = normalize(last.message);
      const isFollowClaim = followClaims.has(text);
      if (!isFollowClaim && !openingTaps.has(text)) continue;

      const first = await redis.set(`followgate:seen:${last.id}`, "1", "EX", SEEN_TTL_SECONDS, "NX");
      if (first !== "OK") continue;

      // Which campaign gated this person: the latest one that DMed them.
      const log = await prisma.dmLog.findFirst({
        where: {
          commenterId: last.from.id,
          instagramAccountId: account.id,
          automationId: { in: target.automationIds },
        },
        orderBy: { createdAt: "desc" },
        select: { automationId: true },
      });
      if (!log) continue;

      await queue.add(
        POSTBACK_JOB_NAME,
        {
          instagramAccountId: account.instagramId,
          accountConnectionId: account.id,
          userId: last.from.id,
          payload: `followcheck:${log.automationId}${isFollowClaim ? "" : ":open"}`,
          mid: last.id,
        },
        { jobId: `followtap_${account.instagramId}_${last.from.id}_${last.id}`.replace(/:/g, "_") }
      );
      queued++;
    }
  }

  return { accounts: targets.length, queued };
}
