"use client";

import { useI18n } from "@/lib/i18n/provider";
import { Radio, Section, Toggle } from "./primitives";
import type { MatchMode } from "./types";

interface KeywordReplySectionProps {
  matchMode: MatchMode;
  onMatchModeChange: (mode: MatchMode) => void;
  keywordText: string;
  onKeywordTextChange: (value: string) => void;
  wholeWordMatch: boolean;
  onToggleWholeWordMatch: () => void;
  dmTriggerEnabled: boolean;
  onToggleDmTrigger: () => void;
  publicReplyEnabled: boolean;
  onTogglePublicReply: () => void;
  publicReplyMessages: string[];
  onPublicReplyMessageChange: (index: number, value: string) => void;
  onRemovePublicReplyMessage: (index: number) => void;
  onAddPublicReplyMessage: () => void;
}

export function KeywordReplySection({
  matchMode,
  onMatchModeChange,
  keywordText,
  onKeywordTextChange,
  wholeWordMatch,
  onToggleWholeWordMatch,
  dmTriggerEnabled,
  onToggleDmTrigger,
  publicReplyEnabled,
  onTogglePublicReply,
  publicReplyMessages,
  onPublicReplyMessageChange,
  onRemovePublicReplyMessage,
  onAddPublicReplyMessage,
}: KeywordReplySectionProps) {
  const { t } = useI18n();

  return (
    <Section title={t("And this comment has")}>
      <Radio
        checked={matchMode === "specific"}
        onSelect={() => onMatchModeChange("specific")}
      >
        {t("a specific word or words")}
      </Radio>
      {matchMode === "specific" && (
        <div className="space-y-1">
          <input
            value={keywordText}
            onChange={(e) => onKeywordTextChange(e.target.value)}
            placeholder={t("Enter a word or multiple")}
            className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none"
          />
          <p className="text-xs text-muted">
            {t("Use commas to separate words")}
          </p>
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
            <span className="text-sm text-foreground">
              {t("Match part of a word")}
            </span>
            <Toggle
              on={!wholeWordMatch}
              onToggle={onToggleWholeWordMatch}
            />
          </div>
          {!wholeWordMatch && (
            <p className="text-xs text-muted">
              {t(
                "Also fires when a keyword is part of a longer word, e.g. “link” in “links”."
              )}
            </p>
          )}
        </div>
      )}
      <Radio
        checked={matchMode === "any"}
        onSelect={() => onMatchModeChange("any")}
      >
        {t("any word")}
      </Radio>
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
        <span className="text-sm text-foreground">
          {t("also reply when someone DMs")}{" "}
          {matchMode === "any" ? t("anything") : t("these words")}
        </span>
        <Toggle on={dmTriggerEnabled} onToggle={onToggleDmTrigger} />
      </div>
      {dmTriggerEnabled && (
        <p className="text-xs text-muted">
          {matchMode === "any"
            ? t("Every DM to this account gets the reply below — use with care.")
            : t(
                "A DM containing any of these words gets the same reply, no comment needed."
              )}
        </p>
      )}
      <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
        <span className="text-sm text-foreground">
          {t("reply to their comments under the post")}
        </span>
        <Toggle on={publicReplyEnabled} onToggle={onTogglePublicReply} />
      </div>
      {publicReplyEnabled && (
        <div className="space-y-2">
          {publicReplyMessages.map((msg, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                value={msg}
                onChange={(e) =>
                  onPublicReplyMessageChange(i, e.target.value)
                }
                placeholder={t("Sent you a DM! 📩")}
                maxLength={1000}
                className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none"
              />
              {publicReplyMessages.length > 1 && (
                <button
                  type="button"
                  onClick={() => onRemovePublicReplyMessage(i)}
                  className="shrink-0 px-2 text-muted hover:text-error"
                  aria-label={t("Remove reply")}
                >
                  ✕
                </button>
              )}
            </div>
          ))}
          {publicReplyMessages.length < 10 && (
            <button
              type="button"
              onClick={onAddPublicReplyMessage}
              className="text-xs font-medium text-accent hover:underline"
            >
              {t("+ Add another reply")}
            </button>
          )}
          <p className="text-xs text-muted">
            {t(
              "One is picked at random each time, so replies don't look identical."
            )}
          </p>
        </div>
      )}
    </Section>
  );
}
