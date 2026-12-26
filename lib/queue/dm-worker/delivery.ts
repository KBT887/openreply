import { DEFAULT_FOLLOW_PROMPT_MESSAGE } from "@/lib/campaigns/defaults";
import { prisma } from "@/lib/db/client";
import {
  classifySendError,
  isConfirmedSendRejection,
} from "@/lib/instagram/delivery-errors";
import {
  sendCommentReply,
  sendDirectMessage,
  sendDirectMessageWithLinkButton,
  sendPrivateReply,
  sendPrivateReplyWithButton,
  sendPrivateReplyWithLinkButton,
  type InstagramContext,
} from "@/lib/instagram/provider";
import { claimCommentDelivery } from "@/lib/queue/comment-delivery";
import {
  buildTrackedUrl,
  renderMessageWithoutLink,
  renderMessageWithTracking,
} from "@/lib/tracking/message";
import { hashRecipientId } from "@/lib/tracking/server";
import {
  formatError,
  isTemplateRejection,
  type RevealAutomation,
  type WorkerTrackedLink,
} from "./types";

/**
 * Build the tappable link buttons for a DM. The first link uses the campaign's
 * `linkButtonLabel`; each additional link uses its own stored `label`. Capped at
 * Meta's 3-button limit for a button template.
 */
export function buildLinkButtons(
  trackedLinks: WorkerTrackedLink[],
  primaryLabel: string | null,
  recipientToken: string
): { title: string; url: string }[] {
  return trackedLinks.slice(0, 3).map((link, index) => ({
    url: buildTrackedUrl(link.slug, undefined, recipientToken),
    title:
      (index === 0 ? primaryLabel : link.label) || link.label || "Open link",
  }));
}

/**
 * Fallback text when Meta rejects the button template: render the primary link
 * inline, then append any extra tracked URLs on their own lines so no link is
 * lost.
 */
export function buildInlineLinkFallback(
  message: string,
  commenterName: string | null | undefined,
  trackedLinks: WorkerTrackedLink[],
  bodyText: string,
  recipientToken: string
): string {
  const base =
    renderMessageWithTracking({
      message,
      commenterName,
      trackedLinks,
      recipientToken,
    }) || bodyText;
  const extraUrls = trackedLinks
    .slice(1)
    .map((link) => buildTrackedUrl(link.slug, undefined, recipientToken));
  return extraUrls.length > 0 ? `${base}\n${extraUrls.join("\n")}` : base;
}

/**
 * Deliver a campaign's reveal message as a direct message. Shared by the
 * button-tap (postback) path and the DM keyword-trigger path — both already
 * have an open conversation with the user, so neither uses a private reply.
 */
export async function sendRevealDirectMessage({
  accessToken,
  automation,
  userId,
  commenterName,
  context,
}: {
  accessToken: InstagramContext;
  automation: RevealAutomation;
  userId: string;
  commenterName: string | null;
  context: string;
}): Promise<void> {
  if (automation.trackedLinks.length === 0) {
    await sendDirectMessage({
      context: accessToken,
      instagramAccountId: automation.instagramAccount.instagramId,
      userId: userId,
      message: renderMessageWithTracking({
        message: automation.dmMessage,
        commenterName,
        trackedLinks: automation.trackedLinks,
      }),
    });
    return;
  }

  // Try button template first; if Meta rejects it, fall back to inline links.
  const bodyText =
    renderMessageWithoutLink({
      message: automation.dmMessage,
      commenterName,
    }) || "Here's your link:";
  const recipientToken = hashRecipientId(userId);
  const buttons = buildLinkButtons(
    automation.trackedLinks,
    automation.linkButtonLabel,
    recipientToken
  );

  try {
    await sendDirectMessageWithLinkButton({
      context: accessToken,
      instagramAccountId: automation.instagramAccount.instagramId,
      userId: userId,
      text: bodyText,
      buttons: buttons,
    });
  } catch (buttonError) {
    // A closed messaging window rejects the text retry too, so don't let it
    // overwrite the original error with a misleading one.
    if (!isTemplateRejection(buttonError)) throw buttonError;

    console.log(
      `[DM Worker] Button template rejected in ${context}, falling back to inline link:`,
      formatError(buttonError)
    );
    try {
      await sendDirectMessage({
        context: accessToken,
        instagramAccountId: automation.instagramAccount.instagramId,
        userId: userId,
        message: buildInlineLinkFallback(
          automation.dmMessage,
          commenterName,
          automation.trackedLinks,
          bodyText,
          recipientToken
        ),
      });
    } catch (fallbackError) {
      throw classifySendError(fallbackError);
    }
  }
}

export async function deliverPublicCommentReply({
  automation,
  accessToken,
  commentId,
  commenterName,
  mediaId,
  existingLog,
}: {
  automation: {
    id: string;
    publicReplyEnabled: boolean;
    publicReplyMessage: string | null;
    publicReplyMessages: string[];
    trackedLinks: WorkerTrackedLink[];
  };
  accessToken: InstagramContext;
  commentId: string;
  commenterName: string | undefined;
  mediaId: string;
  existingLog: {
    publicReplySentAt: Date | null;
    publicReplyDeliveryUnconfirmed?: boolean;
  } | null;
}): Promise<void> {
  // Public reply leg — decoupled from the DM and posted first so a DM failure
  // (e.g. a non-follower whose messaging is restricted) never suppresses it.
  // Idempotent across retries via publicReplySentAt.
  const replyPool =
    automation.publicReplyMessages.length > 0
      ? automation.publicReplyMessages
      : automation.publicReplyMessage
        ? [automation.publicReplyMessage]
        : [];
  if (
    automation.publicReplyEnabled &&
    replyPool.length > 0 &&
    !existingLog?.publicReplySentAt &&
    !existingLog?.publicReplyDeliveryUnconfirmed &&
    (await claimCommentDelivery(automation.id, commentId, "public"))
  ) {
    try {
      const chosen = replyPool[Math.floor(Math.random() * replyPool.length)];
      const publicReply = renderMessageWithTracking({
        message: chosen,
        commenterName,
        trackedLinks: automation.trackedLinks,
      });
      await sendCommentReply({
        context: accessToken,
        commentId: commentId,
        message: publicReply,
        postId: mediaId,
      });
      await prisma.dmLog.update({
        where: {
          automationId_commentId: { automationId: automation.id, commentId },
        },
        data: {
          publicReplySentAt: new Date(),
          publicReplyError: null,
          publicReplyDeliveryUnconfirmed: false,
        },
      });
    } catch (error) {
      console.error(
        "[DM Worker] Public comment reply failed:",
        formatError(error)
      );
      await prisma.dmLog
        .update({
          where: {
            automationId_commentId: {
              automationId: automation.id,
              commentId,
            },
          },
          data: {
            publicReplyError: formatError(classifySendError(error)),
            publicReplyDeliveryUnconfirmed: !isConfirmedSendRejection(error),
          },
        })
        .catch(() => {});
    }
  }
}

export async function deliverCommentPrivateReply({
  automation,
  accessToken,
  commentId,
  commenterId,
  commenterName,
  mediaId,
  useOpeningDm,
  sendFollowPrompt,
}: {
  automation: {
    id: string;
    dmMessage: string;
    openingDmMessage: string | null;
    openingDmButtonLabel: string | null;
    requireFollow: boolean;
    followPromptMessage: string | null;
    followPromptButtonLabel: string | null;
    linkButtonLabel: string | null;
    trackedLinks: WorkerTrackedLink[];
    instagramAccount: { instagramId: string };
  };
  accessToken: InstagramContext;
  commentId: string;
  commenterId: string;
  commenterName: string | undefined;
  mediaId: string;
  useOpeningDm: boolean;
  sendFollowPrompt: boolean;
}): Promise<void> {
  if (useOpeningDm) {
    const openingText = renderMessageWithTracking({
      message: automation.openingDmMessage as string,
      commenterName,
      trackedLinks: [],
    });
    await sendPrivateReplyWithButton({
      context: accessToken,
      instagramAccountId: automation.instagramAccount.instagramId,
      commentId: commentId,
      text: openingText,
      buttonTitle: automation.openingDmButtonLabel as string,
      // The ":open" marker tells a tap here apart from the follow prompt's
      // own "I'm following" button, which sends the same prefix.
      payload: `${automation.requireFollow ? "followcheck" : "reveal"}:${automation.id}:open`,
      postId: mediaId,
    });
  } else if (sendFollowPrompt) {
    const promptText = renderMessageWithoutLink({
      message:
        automation.followPromptMessage || DEFAULT_FOLLOW_PROMPT_MESSAGE,
      commenterName,
    });
    await sendPrivateReplyWithButton({
      context: accessToken,
      instagramAccountId: automation.instagramAccount.instagramId,
      commentId: commentId,
      text: promptText,
      buttonTitle: automation.followPromptButtonLabel || "i'm following",
      payload: `followcheck:${automation.id}`,
      postId: mediaId,
    });
  } else if (automation.trackedLinks.length > 0) {
    // Try button template first; if Meta rejects it, fall back to inline links.
    const bodyText =
      renderMessageWithoutLink({
        message: automation.dmMessage,
        commenterName,
      }) || "Here's your link:";
    const buttons = buildLinkButtons(
      automation.trackedLinks,
      automation.linkButtonLabel,
      hashRecipientId(commenterId)
    );

    try {
      await sendPrivateReplyWithLinkButton({
        context: accessToken,
        instagramAccountId: automation.instagramAccount.instagramId,
        commentId: commentId,
        text: bodyText,
        buttons: buttons,
        postId: mediaId,
      });
    } catch (buttonError) {
      // Only a template rejection is worth retrying as text. Anything else
      // (closed window, comment already replied to) fails the same way and
      // would replace the real error with a misleading one.
      if (!isTemplateRejection(buttonError)) throw buttonError;

      console.log(
        "[DM Worker] Button template rejected, falling back to inline link:",
        formatError(buttonError)
      );
      const fallbackMessage = buildInlineLinkFallback(
        automation.dmMessage,
        commenterName,
        automation.trackedLinks,
        bodyText,
        hashRecipientId(commenterId)
      );
      try {
        await sendPrivateReply({
          context: accessToken,
          instagramAccountId: automation.instagramAccount.instagramId,
          commentId: commentId,
          message: fallbackMessage,
          postId: mediaId,
        });
      } catch (fallbackError) {
        throw classifySendError(fallbackError);
      }
    }
  } else {
    const dmMessage = renderMessageWithTracking({
      message: automation.dmMessage,
      commenterName,
      trackedLinks: automation.trackedLinks,
      recipientToken: hashRecipientId(commenterId),
    });
    await sendPrivateReply({
      context: accessToken,
      instagramAccountId: automation.instagramAccount.instagramId,
      commentId: commentId,
      message: dmMessage,
      postId: mediaId,
    });
  }
}
