"use client";

import { useI18n } from "@/lib/i18n/provider";
import { Section, Toggle } from "./primitives";

interface RevealFollowupSectionProps {
  dmMessage: string;
  onDmMessageChange: (value: string) => void;
  linkOpen: boolean;
  onOpenLink: () => void;
  trackedDestinationUrl: string;
  onTrackedDestinationUrlChange: (value: string) => void;
  onEnsureLinkToken: () => void;
  linkButtonLabel: string;
  onLinkButtonLabelChange: (value: string) => void;
  secondLinkOpen: boolean;
  onOpenSecondLink: () => void;
  secondaryDestinationUrl: string;
  onSecondaryDestinationUrlChange: (value: string) => void;
  secondaryButtonLabel: string;
  onSecondaryButtonLabelChange: (value: string) => void;
  followUpEnabled: boolean;
  onToggleFollowUp: () => void;
  followUpMessage: string;
  onFollowUpMessageChange: (value: string) => void;
  followUpDelayMinutes: number;
  onFollowUpDelayMinutesChange: (value: number) => void;
}

export function RevealFollowupSection({
  dmMessage,
  onDmMessageChange,
  linkOpen,
  onOpenLink,
  trackedDestinationUrl,
  onTrackedDestinationUrlChange,
  onEnsureLinkToken,
  linkButtonLabel,
  onLinkButtonLabelChange,
  secondLinkOpen,
  onOpenSecondLink,
  secondaryDestinationUrl,
  onSecondaryDestinationUrlChange,
  secondaryButtonLabel,
  onSecondaryButtonLabelChange,
  followUpEnabled,
  onToggleFollowUp,
  followUpMessage,
  onFollowUpMessageChange,
  followUpDelayMinutes,
  onFollowUpDelayMinutesChange,
}: RevealFollowupSectionProps) {
  const { t } = useI18n();

  return (
    <Section title={t("And then, they will get")}>
      <div className="rounded-lg border border-border p-3 space-y-2">
        <span className="text-sm text-foreground">{t("a DM with a link")}</span>
        <textarea
          value={dmMessage}
          onChange={(e) => onDmMessageChange(e.target.value)}
          placeholder={t("Write a message")}
          rows={3}
          className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none resize-none"
          maxLength={1000}
        />
        {linkOpen ? (
          <div className="space-y-2">
            <input
              value={trackedDestinationUrl}
              onChange={(e) => onTrackedDestinationUrlChange(e.target.value)}
              onBlur={onEnsureLinkToken}
              placeholder="https://yourlink.com/offer"
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none"
            />
            <input
              value={linkButtonLabel}
              onChange={(e) => onLinkButtonLabelChange(e.target.value)}
              placeholder={t("Button label (e.g. Open link)")}
              maxLength={20}
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none"
            />
            {secondLinkOpen ? (
              <div className="space-y-2 border-t border-border pt-2">
                <input
                  value={secondaryDestinationUrl}
                  onChange={(e) =>
                    onSecondaryDestinationUrlChange(e.target.value)
                  }
                  placeholder="https://yourlink.com/second"
                  className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none"
                />
                <input
                  value={secondaryButtonLabel}
                  onChange={(e) =>
                    onSecondaryButtonLabelChange(e.target.value)
                  }
                  placeholder={t("Second button label")}
                  maxLength={20}
                  className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none"
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={onOpenSecondLink}
                className="w-full rounded-lg border border-border py-2 text-sm text-muted hover:text-foreground"
              >
                {t("+ Add A Second Link")}
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenLink}
            className="w-full rounded-lg border border-border py-2 text-sm text-muted hover:text-foreground"
          >
            {t("+ Add A Link")}
          </button>
        )}
        <p className="text-xs text-muted">
          {"{link}"} {t("inserts the tracked link;")} {"{username}"}{" "}
          {t("personalizes.")}
        </p>
      </div>
      <div className="mt-3 rounded-lg border border-border p-3">
        <div className="flex items-center justify-between">
          <span className="text-sm text-foreground">
            {t("a follow-up thank-you message")}
          </span>
          <Toggle on={followUpEnabled} onToggle={onToggleFollowUp} />
        </div>
        {followUpEnabled && (
          <div className="mt-3 space-y-2">
            <textarea
              value={followUpMessage}
              onChange={(e) => onFollowUpMessageChange(e.target.value)}
              placeholder={t(
                "Btw just wanted to say thanks for following me, I appreciate the support 🙌"
              )}
              rows={3}
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none resize-none"
              maxLength={1000}
            />
            <div className="flex flex-wrap items-center gap-2 text-sm text-foreground">
              <span className="text-xs text-muted">{t("Send it")}</span>
              <input
                type="number"
                min={0}
                max={1440}
                value={followUpDelayMinutes}
                onChange={(e) =>
                  onFollowUpDelayMinutesChange(
                    Math.max(
                      0,
                      Math.min(1440, Math.floor(Number(e.target.value) || 0))
                    )
                  )
                }
                className="w-20 rounded-lg border border-border bg-surface px-2 py-1 text-sm text-foreground focus:border-accent/40 focus:outline-none"
              />
              <span className="text-xs text-muted">
                {t("minutes after the link")}
              </span>
            </div>
            <p className="text-xs text-muted">
              {followUpDelayMinutes > 0
                ? t("Sent {minutes} min after they tap through.", {
                    minutes: followUpDelayMinutes,
                  })
                : t("Sent right after they tap through.")}
              {" {username}"}{" "}
              {t(
                "personalizes it. Max 24 hours, to stay inside Instagram's messaging window."
              )}
            </p>
          </div>
        )}
      </div>
    </Section>
  );
}
