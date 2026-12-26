"use client";

import AccountSelect, { type AccountOption } from "@/components/account-select";
import PostPicker from "@/components/post-picker";
import { useI18n } from "@/lib/i18n/provider";
import { Radio, Section } from "./primitives";
import type { TriggerScope } from "./types";

interface TriggerScopeSectionProps {
  error: string | null;
  name: string;
  onNameChange: (value: string) => void;
  accounts: AccountOption[];
  selectedAccountId: string;
  onAccountChange: (accountId: string) => void;
  triggerScope: TriggerScope;
  onTriggerScopeChange: (scope: TriggerScope) => void;
  postId: string | null;
  usedPosts: Record<string, string>;
  onPostSelect: (
    id: string,
    url?: string,
    thumb?: string,
    caption?: string
  ) => void;
}

export function TriggerScopeSection({
  error,
  name,
  onNameChange,
  accounts,
  selectedAccountId,
  onAccountChange,
  triggerScope,
  onTriggerScopeChange,
  postId,
  usedPosts,
  onPostSelect,
}: TriggerScopeSectionProps) {
  const { t } = useI18n();

  return (
    <>
      {error && (
        <div className="rounded border border-error/20 bg-error/10 p-3 text-sm text-error">
          {error}
        </div>
      )}

      <div className="space-y-3">
        <label className="text-sm font-semibold text-foreground">
          {t("Campaign name")}{" "}
          <span className="font-normal text-muted">{t("(optional)")}</span>
        </label>
        <input
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          placeholder={t("e.g. YC referral")}
          className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none"
          maxLength={100}
        />
        {accounts.length > 1 && (
          <div className="pt-2">
            <AccountSelect
              accounts={accounts}
              value={selectedAccountId}
              onChange={onAccountChange}
              includeAll={false}
              label={t("Instagram account")}
            />
          </div>
        )}
      </div>

      <Section title={t("When someone comments on")}>
        <Radio
          checked={triggerScope === "specific"}
          onSelect={() => onTriggerScopeChange("specific")}
        >
          {t("a specific post or reel")}
        </Radio>
        {triggerScope === "specific" && (
          <div className="rounded-lg border border-border p-2">
            <PostPicker
              selectedPostId={postId}
              instagramAccountId={selectedAccountId}
              usedPostIds={usedPosts}
              onSelect={onPostSelect}
            />
          </div>
        )}
        <Radio
          checked={triggerScope === "any"}
          onSelect={() => onTriggerScopeChange("any")}
        >
          {t("any post or reel")}
        </Radio>
        <Radio
          checked={triggerScope === "next"}
          onSelect={() => onTriggerScopeChange("next")}
        >
          {t("next post or reel")}
        </Radio>
      </Section>
    </>
  );
}
