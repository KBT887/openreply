"use client";

import { useI18n } from "@/lib/i18n/provider";
import type { ImportRow } from "@/lib/import-queue";

interface BuilderHeaderProps {
  mode: "new" | "edit";
  name: string;
  isActive: boolean;
  saving: boolean;
  importQueue: ImportRow[] | null;
  importTotal: number;
  onSkipRow: () => void;
  onSubmit: (activeValue: boolean) => void;
}

export function BuilderHeader({
  mode,
  name,
  isActive,
  saving,
  importQueue,
  importTotal,
  onSkipRow,
  onSubmit,
}: BuilderHeaderProps) {
  const { t } = useI18n();

  return (
    <>
      {importQueue && (
        <div className="rounded border border-accent/30 bg-accent/5 px-4 py-3 text-sm">
          <span className="font-medium text-foreground">
            {t("Importing {current} of {total}.", {
              current: importTotal - importQueue.length + 1,
              total: importTotal,
            })}
          </span>{" "}
          <span className="text-muted">
            {t(
              "Fields are prefilled from your CSV. Pick the reel, edit anything, and save to load the next one — or Skip if you don’t want this one."
            )}
          </span>
        </div>
      )}

      {/* Top bar */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 items-center gap-3">
          {mode === "edit" ? (
            <>
              <span className="truncate text-sm font-semibold text-foreground">
                {name || t("Untitled campaign")}
              </span>
              <span
                className={`rounded px-2 py-0.5 text-xs font-semibold ${
                  isActive
                    ? "bg-success/15 text-success"
                    : "bg-zinc-500/15 text-muted"
                }`}
              >
                {isActive ? t("LIVE") : t("PAUSED")}
              </span>
            </>
          ) : (
            <span className="text-sm text-muted">{t("New campaign")}</span>
          )}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {importQueue && (
            <button
              type="button"
              onClick={onSkipRow}
              disabled={saving}
              className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-muted hover:text-foreground disabled:opacity-50"
            >
              {importQueue.length > 1 ? t("Skip") : t("Skip & finish")}
            </button>
          )}
          {mode === "edit" &&
            (isActive ? (
              <button
                type="button"
                onClick={() => onSubmit(false)}
                disabled={saving}
                className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-muted hover:text-foreground disabled:opacity-50"
              >
                {t("Stop")}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onSubmit(true)}
                disabled={saving}
                className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-muted hover:text-foreground disabled:opacity-50"
              >
                {t("Go Live")}
              </button>
            ))}
          <button
            type="button"
            onClick={() => onSubmit(mode === "new" ? true : isActive)}
            disabled={saving}
            className="rounded-lg bg-accent px-5 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {saving
              ? t("Saving…")
              : mode === "new"
                ? t("Go Live")
                : t("Save changes")}
          </button>
        </div>
      </div>
    </>
  );
}
