/**
 * Tiny stale-while-revalidate cache backed by sessionStorage.
 *
 * Instagram API calls (profile picture, the post library) are slow, so we show
 * the last cached copy instantly and refresh in the background. Cache lives for
 * the browser tab session; entries older than the caller's max age are treated
 * as stale (still shown, but the caller should revalidate).
 */

import { useSyncExternalStore } from "react";

interface Entry<T> {
  data: T;
  ts: number;
}

const snapshotCache = new Map<string, { raw: string; data: unknown }>();
const listeners = new Set<() => void>();

function subscribeCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function readSnapshot<T>(key: string | null): T | null {
  if (!key || typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) {
      snapshotCache.delete(key);
      return null;
    }
    const memo = snapshotCache.get(key);
    if (memo && memo.raw === raw) {
      return memo.data as T;
    }
    const entry = JSON.parse(raw) as Entry<T>;
    const data = entry.data ?? null;
    snapshotCache.set(key, { raw, data });
    return data;
  } catch {
    return null;
  }
}

function getServerSnapshot(): null {
  return null;
}

export function useCachedData<T>(key: string | null): T | null {
  return useSyncExternalStore(
    subscribeCache,
    () => readSnapshot<T>(key),
    getServerSnapshot
  );
}

export function writeCache<T>(key: string, data: T): void {
  if (typeof window === "undefined") return;
  try {
    const raw = JSON.stringify({ data, ts: Date.now() });
    window.sessionStorage.setItem(key, raw);
    snapshotCache.set(key, { raw, data });
    for (const listener of listeners) listener();
  } catch {
    // Storage full or unavailable — caching is best-effort.
  }
}
