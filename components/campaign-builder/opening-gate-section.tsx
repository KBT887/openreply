"use client";

import { DEFAULT_FOLLOW_PROMPT_MESSAGE } from "@/lib/campaigns/defaults";
import { useI18n } from "@/lib/i18n/provider";
import { Section, Toggle } from "./primitives";

interface OpeningGateSectionProps {
  openingDmEnabled: boolean;
  onToggleOpeningDm: () => void;
  openingDmMessage: string;
  onOpeningDmMessageChange: (value: string) => void;
  openingDmButtonLabel: string;
  onOpeningDmButtonLabelChange: (value: string) => void;
  requireFollow: boolean;
  onToggleRequireFollow: () => void;
  followPromptMessage: string;
  onFollowPromptMessageChange: (value: string) => void;
  followPromptButtonLabel: string;
  onFollowPromptButtonLabelChange: (value: string) => void;
}

export function OpeningGateSection({
  openingDmEnabled,
  onToggleOpeningDm,
  openingDmMessage,
  onOpeningDmMessageChange,
  openingDmButtonLabel,
  onOpeningDmButtonLabelChange,
  requireFollow,
  onToggleRequireFollow,
  followPromptMessage,
  onFollowPromptMessageChange,
  followPromptButtonLabel,
  onFollowPromptButtonLabelChange,
}: OpeningGateSectionProps) {
  const { t } = useI18n();

  return (
    <Section title={t("They will get")}>
      <div className="rounded-lg border border-border p-3">
        <div className="flex items-center justify-between">
          <span className="text-sm text-foreground">{t("an opening DM")}</span>
          <Toggle on={openingDmEnabled} onToggle={onToggleOpeningDm} />
        </div>
        {openingDmEnabled && (
          <div className="mt-3 space-y-2">
            <textarea
              value={openingDmMessage}
              onChange={(e) => onOpeningDmMessageChange(e.target.value)}
              placeholder={t("Hey there! I'm so happy you're here 😊")}
              rows={3}
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none resize-none"
              maxLength={1000}
            />
            <input
              value={openingDmButtonLabel}
              onChange={(e) => onOpeningDmButtonLabelChange(e.target.value)}
              placeholder={t("Send me the link")}
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none"
              maxLength={64}
            />
          </div>
        )}
      </div>
      <div className="mt-3 rounded-lg border border-border p-3">
        <div className="flex items-center justify-between">
          <span className="text-sm text-foreground">
            {t("a follow requirement first")}
          </span>
          <Toggle on={requireFollow} onToggle={onToggleRequireFollow} />
        </div>
        {requireFollow && (
          <div className="mt-3 space-y-2">
            <textarea
              value={followPromptMessage}
              onChange={(e) => onFollowPromptMessageChange(e.target.value)}
              placeholder={t(DEFAULT_FOLLOW_PROMPT_MESSAGE)}
              rows={3}
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none resize-none"
              maxLength={1000}
            />
            <input
              value={followPromptButtonLabel}
              onChange={(e) =>
                onFollowPromptButtonLabelChange(e.target.value)
              }
              placeholder={t("i'm following")}
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none"
              maxLength={20}
            />
            <p className="text-xs text-muted">
              {t(
                "We send the link only after they tap the button and Instagram confirms the follow. If it can't be verified, we send it anyway."
              )}
            </p>
          </div>
        )}
      </div>
    </Section>
  );
}
