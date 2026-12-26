import {
  IMPORT_ACCOUNT_KEY,
  IMPORT_QUEUE_KEY,
  type ImportRow,
} from "@/lib/import-queue";
import type { StagedImport } from "./types";

export const emptySubscribe = () => () => {};

let cachedImportRaw: string | null = null;
let cachedImportAcct: string | null = null;
let cachedImportValue: StagedImport | null = null;

export function readStagedImportSnapshot(): StagedImport | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(IMPORT_QUEUE_KEY);
    const acct = window.localStorage.getItem(IMPORT_ACCOUNT_KEY) ?? "";
    if (!raw) {
      cachedImportRaw = null;
      cachedImportAcct = null;
      cachedImportValue = null;
      return null;
    }
    if (raw === cachedImportRaw && acct === cachedImportAcct) {
      return cachedImportValue;
    }
    const queue = JSON.parse(raw) as ImportRow[];
    cachedImportRaw = raw;
    cachedImportAcct = acct;
    cachedImportValue =
      Array.isArray(queue) && queue.length > 0
        ? { queue, accountId: acct }
        : null;
    return cachedImportValue;
  } catch {
    return null;
  }
}

export function getNullSnapshot(): null {
  return null;
}

export function persistRemainingImportQueue(remaining: ImportRow[]): void {
  try {
    window.localStorage.setItem(IMPORT_QUEUE_KEY, JSON.stringify(remaining));
  } catch {
    // ignore storage errors
  }
}

export function clearStagedImportQueue(): void {
  try {
    window.localStorage.removeItem(IMPORT_QUEUE_KEY);
    window.localStorage.removeItem(IMPORT_ACCOUNT_KEY);
  } catch {
    // ignore storage errors
  }
}
