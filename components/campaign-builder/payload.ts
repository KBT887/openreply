import type { useI18n } from "@/lib/i18n/provider";
import type { ImportRow } from "@/lib/import-queue";
import type { LoadedCampaign, MatchMode, TriggerScope } from "./types";

type TranslateFn = ReturnType<typeof useI18n>["t"];

export interface CampaignDraftInput {
  name: string;
  username: string;
  selectedAccountId: string;
  triggerScope: TriggerScope;
  postId: string | null;
  postUrl: string | null;
  matchMode: MatchMode;
  keywords: string[];
  wholeWordMatch: boolean;
  dmTriggerEnabled: boolean;
  dmMessage: string;
  openingDmEnabled: boolean;
  openingDmMessage: string;
  openingDmButtonLabel: string;
  publicReplyEnabled: boolean;
  publicReplyMessages: string[];
  trackedDestinationUrl: string;
  linkButtonLabel: string;
  secondaryDestinationUrl: string;
  secondaryButtonLabel: string;
  requireFollow: boolean;
  followPromptMessage: string;
  followPromptButtonLabel: string;
  followUpEnabled: boolean;
  followUpMessage: string;
  followUpDelayMinutes: number;
  activeValue: boolean;
}

export function validateCampaignDraft(
  draft: CampaignDraftInput,
  t: TranslateFn
): string | null {
  if (!draft.selectedAccountId) {
    return t("Connect an Instagram account first.");
  }
  if (draft.triggerScope === "specific" && !draft.postId) {
    return t("Pick a post or reel to trigger the campaign.");
  }
  if (draft.matchMode === "specific" && draft.keywords.length === 0) {
    return t("Add at least one keyword, or switch to any word.");
  }
  if (!draft.dmMessage.trim()) {
    return t("Add the DM with the link.");
  }
  if (
    draft.openingDmEnabled &&
    (!draft.openingDmMessage.trim() || !draft.openingDmButtonLabel.trim())
  ) {
    return t("Your opening DM needs a message and a button label.");
  }
  return null;
}

export function buildCampaignPayload(draft: CampaignDraftInput) {
  return {
    name: draft.name.trim() || `Campaign for @${draft.username}`,
    instagramAccountId: draft.selectedAccountId,
    postId: draft.triggerScope === "specific" ? draft.postId : null,
    postUrl: draft.triggerScope === "specific" ? draft.postUrl : null,
    matchAnyPost: draft.triggerScope === "any",
    pendingNextReel: draft.triggerScope === "next",
    matchAnyWord: draft.matchMode === "any",
    keywords: draft.matchMode === "any" ? [] : draft.keywords,
    wholeWordMatch: draft.wholeWordMatch,
    dmTriggerEnabled: draft.dmTriggerEnabled,
    dmMessage: draft.dmMessage,
    openingDmEnabled: draft.openingDmEnabled,
    openingDmMessage: draft.openingDmEnabled ? draft.openingDmMessage : null,
    openingDmButtonLabel: draft.openingDmEnabled
      ? draft.openingDmButtonLabel
      : null,
    publicReplyEnabled: draft.publicReplyEnabled,
    publicReplyMessages: draft.publicReplyEnabled
      ? draft.publicReplyMessages.map((m) => m.trim()).filter(Boolean)
      : [],
    trackedDestinationUrl: draft.trackedDestinationUrl.trim() || "",
    linkButtonLabel: draft.linkButtonLabel.trim() || "Open link",
    secondaryDestinationUrl: draft.secondaryDestinationUrl.trim() || "",
    secondaryButtonLabel: draft.secondaryButtonLabel.trim() || "Open link",
    requireFollow: draft.requireFollow,
    followPromptMessage: draft.requireFollow
      ? draft.followPromptMessage.trim()
      : "",
    followPromptButtonLabel: draft.requireFollow
      ? draft.followPromptButtonLabel.trim() || "i'm following"
      : "",
    followUpEnabled: draft.followUpEnabled,
    followUpMessage: draft.followUpEnabled ? draft.followUpMessage.trim() : "",
    followUpDelayMinutes: draft.followUpEnabled
      ? draft.followUpDelayMinutes
      : 0,
    isActive: draft.activeValue,
  };
}

export function deriveLoadedCampaignFields(c: LoadedCampaign) {
  const primaryLink = c.trackedLinks?.[0]?.destinationUrl ?? "";
  const secondLink = c.trackedLinks?.[1];
  return {
    triggerScope: (c.matchAnyPost
      ? "any"
      : c.pendingNextReel
        ? "next"
        : "specific") as TriggerScope,
    matchMode: (c.matchAnyWord ? "any" : "specific") as MatchMode,
    keywordText: c.keywords.join(", "),
    wholeWordMatch: c.wholeWordMatch ?? true,
    dmTriggerEnabled: c.dmTriggerEnabled ?? false,
    publicReplyMessages: c.publicReplyMessages?.length
      ? c.publicReplyMessages
      : c.publicReplyMessage
        ? [c.publicReplyMessage]
        : [""],
    openingDmMessage: c.openingDmMessage ?? "",
    openingDmButtonLabel: c.openingDmButtonLabel ?? "",
    linkButtonLabel: c.linkButtonLabel ?? "Open link",
    primaryLink,
    linkOpen: Boolean(primaryLink),
    secondaryDestinationUrl: secondLink?.destinationUrl ?? "",
    secondaryButtonLabel: secondLink?.label ?? "Open link",
    secondLinkOpen: Boolean(secondLink?.destinationUrl),
    requireFollow: c.requireFollow ?? false,
    followPromptMessage: c.followPromptMessage ?? "",
    followPromptButtonLabel: c.followPromptButtonLabel ?? "i'm following",
    followUpEnabled: c.followUpEnabled ?? false,
    followUpMessage: c.followUpMessage ?? "",
    followUpDelayMinutes: c.followUpDelayMinutes ?? 0,
  };
}

export function deriveImportRowFields(row: ImportRow) {
  const hasOpening = Boolean(row.openingDmMessage);
  const link = row.trackedUrl ?? "";
  return {
    name: row.name ?? "",
    keywordText: (row.keywords ?? []).join(", "),
    dmMessage: row.dmMessage ?? "",
    publicReplyEnabled: Boolean(row.publicReply),
    publicReplyMessages: row.publicReply ? [row.publicReply] : [""],
    openingDmEnabled: hasOpening,
    openingDmMessage: row.openingDmMessage ?? "",
    openingDmButtonLabel:
      row.openingDmButtonLabel || (hasOpening ? "Send link" : ""),
    trackedDestinationUrl: link,
    linkOpen: Boolean(link),
  };
}
