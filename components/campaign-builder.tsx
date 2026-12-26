"use client";

/**
 * Campaign Builder
 *
 * Two-pane campaign editor: a control panel on the left and a live phone
 * preview on the right. Used for both creating and editing a campaign.
 */

import { useSyncExternalStore } from "react";
import CampaignPreview from "@/components/campaign-preview";
import { BuilderHeader } from "./campaign-builder/builder-header";
import { KeywordReplySection } from "./campaign-builder/keyword-reply-section";
import { OpeningGateSection } from "./campaign-builder/opening-gate-section";
import { RevealFollowupSection } from "./campaign-builder/reveal-followup-section";
import {
  emptySubscribe,
  getNullSnapshot,
  readStagedImportSnapshot,
} from "./campaign-builder/staged-import";
import { TriggerScopeSection } from "./campaign-builder/trigger-scope-section";
import type {
  CampaignBuilderProps,
  StagedImport,
} from "./campaign-builder/types";
import { useCampaignBuilder } from "./campaign-builder/use-campaign-builder";

export type { CampaignBuilderProps };

export default function CampaignBuilder({
  mode,
  campaignId,
}: CampaignBuilderProps) {
  const stagedImport = useSyncExternalStore(
    emptySubscribe,
    mode === "new" ? readStagedImportSnapshot : getNullSnapshot,
    getNullSnapshot
  );

  return (
    <CampaignBuilderForm
      key={mode === "new" && stagedImport ? "import" : mode}
      mode={mode}
      campaignId={campaignId}
      initialImport={mode === "new" ? stagedImport : null}
    />
  );
}

function CampaignBuilderForm({
  mode,
  campaignId,
  initialImport,
}: CampaignBuilderProps & { initialImport: StagedImport | null }) {
  const state = useCampaignBuilder({ mode, campaignId, initialImport });
  const { t } = state;

  if (state.loading) {
    return <div className="panel h-64 rounded" />;
  }

  if (state.notFound) {
    return (
      <div className="panel rounded p-8 text-center">
        <p className="text-sm text-muted">{t("Campaign not found.")}</p>
        <button
          onClick={state.backToCampaigns}
          className="mt-4 rounded border border-border px-4 py-2 text-sm text-muted hover:text-foreground"
        >
          {t("Back to campaigns")}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <BuilderHeader
        mode={mode}
        name={state.name}
        isActive={state.isActive}
        saving={state.saving}
        importQueue={state.importQueue}
        importTotal={state.importTotal}
        onSkipRow={state.skipRow}
        onSubmit={state.handleSubmit}
      />

      {/* min-w-0 on the cells: a grid item defaults to min-width:auto, so a
          long string widens the whole page instead of wrapping. */}
      <div className="grid gap-6 lg:grid-cols-[300px_1fr] lg:gap-8">
        {/* Left: controls */}
        <div className="space-y-8 min-w-0">
          <TriggerScopeSection
            error={state.error}
            name={state.name}
            onNameChange={state.setName}
            accounts={state.accounts}
            selectedAccountId={state.selectedAccountId}
            onAccountChange={state.handleAccountChange}
            triggerScope={state.triggerScope}
            onTriggerScopeChange={state.setTriggerScope}
            postId={state.postId}
            usedPosts={state.usedPosts}
            onPostSelect={state.handlePostSelect}
          />

          <KeywordReplySection
            matchMode={state.matchMode}
            onMatchModeChange={state.setMatchMode}
            keywordText={state.keywordText}
            onKeywordTextChange={state.setKeywordText}
            wholeWordMatch={state.wholeWordMatch}
            onToggleWholeWordMatch={() =>
              state.setWholeWordMatch(!state.wholeWordMatch)
            }
            dmTriggerEnabled={state.dmTriggerEnabled}
            onToggleDmTrigger={() =>
              state.setDmTriggerEnabled(!state.dmTriggerEnabled)
            }
            publicReplyEnabled={state.publicReplyEnabled}
            onTogglePublicReply={() =>
              state.setPublicReplyEnabled(!state.publicReplyEnabled)
            }
            publicReplyMessages={state.publicReplyMessages}
            onPublicReplyMessageChange={(index, value) =>
              state.setPublicReplyMessages((prev) =>
                prev.map((m, idx) => (idx === index ? value : m))
              )
            }
            onRemovePublicReplyMessage={(index) =>
              state.setPublicReplyMessages((prev) =>
                prev.filter((_, idx) => idx !== index)
              )
            }
            onAddPublicReplyMessage={() =>
              state.setPublicReplyMessages((prev) => [...prev, ""])
            }
          />

          <OpeningGateSection
            openingDmEnabled={state.openingDmEnabled}
            onToggleOpeningDm={() =>
              state.setOpeningDmEnabled(!state.openingDmEnabled)
            }
            openingDmMessage={state.openingDmMessage}
            onOpeningDmMessageChange={state.setOpeningDmMessage}
            openingDmButtonLabel={state.openingDmButtonLabel}
            onOpeningDmButtonLabelChange={state.setOpeningDmButtonLabel}
            requireFollow={state.requireFollow}
            onToggleRequireFollow={() =>
              state.setRequireFollow(!state.requireFollow)
            }
            followPromptMessage={state.followPromptMessage}
            onFollowPromptMessageChange={state.setFollowPromptMessage}
            followPromptButtonLabel={state.followPromptButtonLabel}
            onFollowPromptButtonLabelChange={state.setFollowPromptButtonLabel}
          />

          <RevealFollowupSection
            dmMessage={state.dmMessage}
            onDmMessageChange={state.setDmMessage}
            linkOpen={state.linkOpen}
            onOpenLink={() => state.setLinkOpen(true)}
            trackedDestinationUrl={state.trackedDestinationUrl}
            onTrackedDestinationUrlChange={state.setTrackedDestinationUrl}
            onEnsureLinkToken={state.ensureLinkToken}
            linkButtonLabel={state.linkButtonLabel}
            onLinkButtonLabelChange={state.setLinkButtonLabel}
            secondLinkOpen={state.secondLinkOpen}
            onOpenSecondLink={() => state.setSecondLinkOpen(true)}
            secondaryDestinationUrl={state.secondaryDestinationUrl}
            onSecondaryDestinationUrlChange={state.setSecondaryDestinationUrl}
            secondaryButtonLabel={state.secondaryButtonLabel}
            onSecondaryButtonLabelChange={state.setSecondaryButtonLabel}
            followUpEnabled={state.followUpEnabled}
            onToggleFollowUp={() =>
              state.setFollowUpEnabled(!state.followUpEnabled)
            }
            followUpMessage={state.followUpMessage}
            onFollowUpMessageChange={state.setFollowUpMessage}
            followUpDelayMinutes={state.followUpDelayMinutes}
            onFollowUpDelayMinutesChange={state.setFollowUpDelayMinutes}
          />
        </div>

        {/* Right: preview */}
        <div>
          <p className="mb-4 text-sm text-muted">{t("Preview")}</p>
          <div className="flex min-w-0 justify-center lg:sticky lg:top-6 lg:block">
            <CampaignPreview
              tab={state.previewTab}
              onTabChange={state.setPreviewTab}
              username={state.username}
              avatarUrl={state.avatarUrl}
              postThumb={state.postThumb}
              caption={state.postCaption}
              sampleComment={state.keywords[0] ?? ""}
              dmTriggerEnabled={state.dmTriggerEnabled}
              publicReplyEnabled={state.publicReplyEnabled}
              publicReplyMessage={
                state.publicReplyMessages.find((m) => m.trim()) ?? ""
              }
              openingDmEnabled={state.openingDmEnabled}
              openingDmMessage={state.openingDmMessage}
              openingDmButtonLabel={state.openingDmButtonLabel}
              revealMessage={state.dmMessage}
              hasLink={Boolean(state.trackedDestinationUrl.trim())}
              linkButtonLabel={state.linkButtonLabel || "Open link"}
              linkUrl={state.trackedDestinationUrl.trim() || undefined}
              hasSecondLink={
                state.secondLinkOpen &&
                Boolean(state.secondaryDestinationUrl.trim())
              }
              secondLinkButtonLabel={state.secondaryButtonLabel || "Open link"}
              requireFollow={state.requireFollow}
              followPromptMessage={state.followPromptMessage}
              followPromptButtonLabel={
                state.followPromptButtonLabel || "i'm following"
              }
              followUpEnabled={state.followUpEnabled}
              followUpMessage={state.followUpMessage}
              followUpDelayMinutes={state.followUpDelayMinutes}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
