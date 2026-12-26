import { prisma } from "@/lib/db/client";
import type {
  DmQueueJob,
  ProcessCommentJob,
  ProcessMessageJob,
} from "@/lib/queue/client";
import { TRACKED_LINK_ORDER } from "@/lib/tracking/link-order";
import { matchKeywords } from "@/lib/utils/keyword-matcher";

export function connectionScope(data: DmQueueJob) {
  return data.accountConnectionId
    ? { instagramAccountId: data.accountConnectionId }
    : {};
}

export function matchAutomationTrigger(
  text: string,
  automation: {
    matchAnyWord: boolean;
    keywords: string[];
    wholeWordMatch: boolean;
  }
) {
  // "Any word" campaigns fire on every comment/message; otherwise require a keyword hit.
  return automation.matchAnyWord
    ? { matched: true, matchedKeyword: null }
    : matchKeywords(text, automation.keywords, automation.wholeWordMatch);
}

export function findCommentAutomations(data: ProcessCommentJob) {
  const { instagramAccountId, mediaId, originalMediaId } = data;

  return prisma.automation.findMany({
    where: {
      ...connectionScope(data),
      // Match campaigns bound to this specific post, plus any-post campaigns.
      // A comment left on an ad carries the ad's own media id, while the
      // campaign is bound to the post the ad was created from, so both ids
      // have to be considered or the comment is dropped without a trace.
      OR: [
        { postId: mediaId },
        ...(originalMediaId ? [{ postId: originalMediaId }] : []),
        { matchAnyPost: true },
      ],
      isActive: true,
      instagramAccount: {
        instagramId: instagramAccountId,
      },
    },
    include: {
      instagramAccount: true,
      workspace: true,
      trackedLinks: {
        select: {
          slug: true,
          label: true,
          destinationUrl: true,
        },
        orderBy: TRACKED_LINK_ORDER,
      },
    },
    orderBy: { createdAt: "asc" },
  });
}

export function findMessageAutomations(data: ProcessMessageJob) {
  return prisma.automation.findMany({
    where: {
      ...connectionScope(data),
      dmTriggerEnabled: true,
      isActive: true,
      instagramAccount: { instagramId: data.instagramAccountId },
    },
    include: {
      instagramAccount: true,
      workspace: true,
      trackedLinks: {
        select: { slug: true, label: true, destinationUrl: true },
        orderBy: TRACKED_LINK_ORDER,
      },
    },
    orderBy: { createdAt: "asc" },
  });
}

export function findPostbackAutomation(automationId: string, data: DmQueueJob) {
  return prisma.automation.findFirst({
    where: { id: automationId, isActive: true, ...connectionScope(data) },
    include: {
      instagramAccount: true,
      workspace: true,
      trackedLinks: {
        select: { slug: true, label: true, destinationUrl: true },
        orderBy: TRACKED_LINK_ORDER,
      },
    },
  });
}

export function findFollowUpAutomation(automationId: string, data: DmQueueJob) {
  return prisma.automation.findFirst({
    where: { id: automationId, isActive: true, ...connectionScope(data) },
    include: { instagramAccount: true },
  });
}
