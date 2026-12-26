"use client";

/**
 * Inbox
 *
 * Instagram DM conversations for the selected account, with live message
 * history and a reply composer. Messages are read from the Conversations API
 * (Meta only exposes the 20 most recent per thread) and refreshed by polling.
 * Sending is subject to Instagram's 24-hour messaging window — Meta's error is
 * surfaced verbatim when it applies.
 */

import type { Locale } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/provider";
import { useEffect, useRef, useState } from "react";
import AccountSelect, { type AccountOption } from "@/components/account-select";
import { useCachedData, writeCache } from "@/lib/client-cache";
import type { ConversationListItem } from "@/app/api/instagram/conversations/route";
import type { ThreadMessage } from "@/app/api/instagram/conversations/[id]/route";

const POLL_MS = 12_000;
const EMPTY_CONVERSATIONS: ConversationListItem[] = [];
const EMPTY_MESSAGES: ThreadMessage[] = [];
const convCacheKey = (accountId: string) => `inbox:convs:${accountId}`;
const msgCacheKey = (conversationId: string) => `inbox:msgs:${conversationId}`;

async function requestConversations(
  accountId: string,
  signal?: AbortSignal
): Promise<{ ok: true; list: ConversationListItem[] } | { ok: false; error: string }> {
  const res = await fetch(
    `/api/instagram/conversations?instagramAccountId=${accountId}`,
    { cache: "no-store", signal }
  );
  const data = await res.json();
  if (data.success) {
    return { ok: true, list: data.data.conversations as ConversationListItem[] };
  }
  return { ok: false, error: data.error ?? "Failed to load conversations" };
}

async function requestThreadMessages(
  accountId: string,
  conversationId: string,
  signal?: AbortSignal
): Promise<ThreadMessage[] | null> {
  const res = await fetch(
    `/api/instagram/conversations/${conversationId}?instagramAccountId=${accountId}`,
    { cache: "no-store", signal }
  );
  const data = await res.json();
  return data.success ? (data.data.messages as ThreadMessage[]) : null;
}

function formatTime(iso: string | null, locale: Locale): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString(locale, { month: "short", day: "numeric" });
}

export default function InboxPage() {
  const { t, locale } = useI18n();
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  // Seed from the last-used account so a revisit can paint the cached
  // conversation list immediately, before the account list even loads.
  const [selectedAccountId, setSelectedAccountId] = useState(() => {
    if (typeof window === "undefined") return "";
    return window.sessionStorage.getItem("inbox:selectedAccount") ?? "";
  });

  const [convState, setConvState] = useState<{
    accountId: string;
    conversations: ConversationListItem[];
    error: string | null;
  } | null>(null);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [threadState, setThreadState] = useState<{
    conversationId: string;
    messages: ThreadMessage[];
  } | null>(null);

  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const conversationRequests = useRef(new Set<string>());

  const cachedConversations = useCachedData<ConversationListItem[]>(
    selectedAccountId ? convCacheKey(selectedAccountId) : null
  );
  const currentConv =
    convState?.accountId === selectedAccountId ? convState : null;
  const conversations = currentConv
    ? currentConv.conversations
    : (cachedConversations ?? EMPTY_CONVERSATIONS);
  const convError = currentConv?.error ?? null;
  const convLoading =
    Boolean(selectedAccountId) && !currentConv && cachedConversations === null;

  const active = conversations.find((c) => c.id === activeId) ?? null;
  const activeThreadId =
    active && !active.detailsUnavailable ? active.id : null;
  const cachedMessages = useCachedData<ThreadMessage[]>(
    activeThreadId ? msgCacheKey(activeThreadId) : null
  );
  const currentThread =
    threadState?.conversationId === activeThreadId ? threadState : null;
  const messages = currentThread
    ? currentThread.messages
    : (cachedMessages ?? EMPTY_MESSAGES);
  const threadLoading =
    Boolean(activeThreadId) && !currentThread && cachedMessages === null;

  // Accounts for the selector; default to the first connected account. Uses the
  // lightweight accounts endpoint (one query) rather than the heavy dashboard
  // stats aggregation, so the inbox isn't gated on analytics before it can load.
  useEffect(() => {
    fetch("/api/instagram/accounts")
      .then((r) => r.json())
      .then((payload) => {
        if (!payload.success) return;
        const next: AccountOption[] = payload.data.instagramAccounts ?? [];
        setAccounts(next);
        setSelectedAccountId((prev) => {
          // Keep the seeded account only if it's still connected; otherwise
          // fall back to the default so a removed account can't wedge the inbox.
          const stillValid = prev && next.some((a) => a.id === prev);
          return stillValid
            ? prev
            : payload.data.selectedInstagramAccountId || next[0]?.id || "";
        });
      })
      .catch(() => setAccounts([]));
  }, []);

  // Remember the chosen account for the next visit.
  useEffect(() => {
    if (typeof window === "undefined" || !selectedAccountId) return;
    window.sessionStorage.setItem("inbox:selectedAccount", selectedAccountId);
  }, [selectedAccountId]);

  // Load + poll conversations for the selected account. A cached list is shown
  // immediately (so revisits are instant) while a fresh copy loads silently.
  useEffect(() => {
    if (!selectedAccountId) return;
    const accountId = selectedAccountId;
    const controller = new AbortController();
    const inFlight = conversationRequests.current;
    const hasCached =
      typeof window !== "undefined" &&
      Boolean(window.sessionStorage.getItem(convCacheKey(accountId)));

    function syncConversations(silent: boolean) {
      if (inFlight.has(accountId)) return;
      inFlight.add(accountId);
      requestConversations(accountId, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          if (result.ok) {
            writeCache(convCacheKey(accountId), result.list);
            setConvState({
              accountId,
              conversations: result.list,
              error: null,
            });
          } else if (!silent) {
            setConvState((prev) => ({
              accountId,
              conversations:
                prev?.accountId === accountId ? prev.conversations : [],
              error: result.error,
            }));
          }
        })
        .catch(() => {
          if (!controller.signal.aborted && !silent) {
            setConvState((prev) => ({
              accountId,
              conversations:
                prev?.accountId === accountId ? prev.conversations : [],
              error: "Failed to load conversations",
            }));
          }
        })
        .finally(() => {
          inFlight.delete(accountId);
        });
    }

    syncConversations(hasCached);
    const timer = window.setInterval(() => syncConversations(true), POLL_MS);
    return () => {
      controller.abort();
      inFlight.delete(accountId);
      window.clearInterval(timer);
    };
  }, [selectedAccountId]);

  // Load + poll the open thread. Cached messages render instantly while a fresh
  // copy loads silently; opening a thread never shows a blank pane on revisit.
  useEffect(() => {
    if (!selectedAccountId || !activeThreadId) return;
    const accountId = selectedAccountId;
    const conversationId = activeThreadId;
    const controller = new AbortController();

    function syncMessages() {
      requestThreadMessages(accountId, conversationId, controller.signal)
        .then((next) => {
          if (!controller.signal.aborted && next) {
            writeCache(msgCacheKey(conversationId), next);
            setThreadState({ conversationId, messages: next });
          }
        })
        .catch(() => {
          // keep whatever is shown
        });
    }

    syncMessages();
    const timer = window.setInterval(syncMessages, POLL_MS);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [selectedAccountId, activeThreadId]);

  // Keep the thread pinned to the latest message.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  function handleAccountChange(nextAccountId: string) {
    setSelectedAccountId(nextAccountId);
    setActiveId(null);
    setSendError(null);
  }

  function openConversation(id: string) {
    setActiveId(id);
    setSendError(null);
  }

  async function handleSend() {
    const text = draft.trim();
    if (!text || !active?.contact.id || sending) return;
    setSending(true);
    setSendError(null);

    // Optimistically show the reply immediately, then confirm with the server.
    const optimistic: ThreadMessage = {
      id: `optimistic-${Date.now()}`,
      text,
      fromMe: true,
      fromUsername: null,
      createdTime: new Date().toISOString(),
    };
    const threadId = active.id;
    const baseMessages = messages;
    setThreadState({
      conversationId: threadId,
      messages: [...baseMessages, optimistic],
    });
    setDraft("");

    try {
      const res = await fetch("/api/instagram/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instagramAccountId: selectedAccountId,
          recipientId: active.contact.id,
          text,
        }),
      });
      const data = await res.json();
      if (data.success) {
        const refreshed = await requestThreadMessages(
          selectedAccountId,
          threadId
        );
        if (refreshed) {
          writeCache(msgCacheKey(threadId), refreshed);
          setThreadState({ conversationId: threadId, messages: refreshed });
        }
        void requestConversations(selectedAccountId).then((convRes) => {
          if (convRes.ok) {
            writeCache(convCacheKey(selectedAccountId), convRes.list);
            setConvState({
              accountId: selectedAccountId,
              conversations: convRes.list,
              error: null,
            });
          }
        });
      } else {
        // Roll the optimistic message back and restore the draft so it's not lost.
        setThreadState((prev) =>
          prev?.conversationId === threadId
            ? {
                conversationId: threadId,
                messages: prev.messages.filter((m) => m.id !== optimistic.id),
              }
            : prev
        );
        setDraft(text);
        setSendError(data.error ?? t("Failed to send message"));
      }
    } catch {
      setThreadState((prev) =>
        prev?.conversationId === threadId
          ? {
              conversationId: threadId,
              messages: prev.messages.filter((m) => m.id !== optimistic.id),
            }
          : prev
      );
      setDraft(text);
      setSendError(t("Failed to send message"));
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between gap-4">
        <h1 className="text-lg font-semibold text-foreground">{t("Inbox")}</h1>
        {accounts.length > 1 && (
          <AccountSelect
            accounts={accounts}
            value={selectedAccountId}
            onChange={handleAccountChange}
            includeAll={false}
          />
        )}
      </div>

      <div className="grid h-[calc(100dvh-11rem)] grid-cols-1 overflow-hidden rounded border border-border sm:grid-cols-[300px_1fr]">
        {/* Conversation list. On mobile it takes the full pane and is hidden
            once a thread is open (ManyChat-style); on sm+ it is always shown. */}
        <div
          className={`min-h-0 flex-col border-b border-border sm:flex sm:border-b-0 sm:border-r ${
            active ? "hidden" : "flex"
          }`}
        >
          <div className="shrink-0 border-b border-border px-4 py-3 text-sm font-semibold text-foreground">
            {t("Conversations")}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {convLoading ? (
              <p className="px-4 py-6 text-sm text-muted">{t("Loading…")}</p>
            ) : convError ? (
              <p className="px-4 py-6 text-sm text-error">{convError === "Failed to load conversations" ? t("Failed to load conversations") : convError}</p>
            ) : conversations.length === 0 ? (
              <p className="px-4 py-6 text-sm text-muted">{t("No conversations yet.")}</p>
            ) : (
              conversations.map((c) => {
                const isActive = c.id === activeId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => openConversation(c.id)}
                    className={`block w-full border-b border-border px-4 py-3 text-left ${
                      isActive ? "bg-surface-hover" : "hover:bg-surface-hover"
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-sm font-medium text-foreground">
                        {c.detailsUnavailable ? t("Details unavailable") : `@${c.contact.username ?? "unknown"}`}
                      </span>
                      <span className="shrink-0 text-[11px] text-zinc-500">
                        {formatTime(c.updatedTime, locale)}
                      </span>
                    </div>
                    {c.detailsUnavailable && (
                      <p className="mt-0.5 text-xs text-muted">{t("Instagram could not load this conversation.")}</p>
                    )}
                    {c.lastMessage && (
                      <p className="mt-0.5 truncate text-xs text-muted">
                        {c.lastMessage.fromMe ? t("You: ") : ""}
                        {c.lastMessage.text || t("(no text)")}
                      </p>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Thread. On mobile it is only shown once a conversation is open and
            fills the pane; on sm+ it always sits beside the list. */}
        <div
          className={`min-h-0 flex-col ${active ? "flex" : "hidden sm:flex"}`}
        >
          {!active ? (
            <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted">
              {t("Select a conversation to read and reply.")}
            </div>
          ) : (
            <>
              <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-3 text-sm font-semibold text-foreground">
                <button
                  type="button"
                  onClick={() => setActiveId(null)}
                  className="-ml-1 rounded px-2 py-1 text-muted hover:text-foreground sm:hidden"
                  aria-label={t("Back to conversations")}
                >
                  {t("Back")}
                </button>
                <span className="truncate">
                  {active.detailsUnavailable ? t("Details unavailable") : `@${active.contact.username ?? "unknown"}`}
                </span>
              </div>

              <div ref={scrollRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
                {active.detailsUnavailable ? (
                  <p role="status" className="text-sm text-muted">
                    {t("Instagram could not load the details of this conversation. Other conversations are still available. You can check this chat in Instagram.")}
                  </p>
                ) : threadLoading && messages.length === 0 ? (
                  <p className="text-sm text-muted">{t("Loading…")}</p>
                ) : messages.length === 0 ? (
                  <p className="text-sm text-muted">{t("No messages.")}</p>
                ) : (
                  messages.map((m) => (
                    <div
                      key={m.id}
                      className={`flex ${m.fromMe ? "justify-end" : "justify-start"}`}
                    >
                      <div
                        className={`max-w-[75%] rounded-lg px-3 py-2 text-sm ${
                          m.fromMe
                            ? "bg-accent text-white"
                            : "bg-surface text-foreground border border-border"
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words">{m.text}</p>
                        <p
                          className={`mt-1 text-[10px] ${
                            m.fromMe ? "text-white/70" : "text-zinc-500"
                          }`}
                        >
                          {formatTime(m.createdTime, locale)}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="shrink-0 border-t border-border p-3">
                {sendError && (
                  <p className="mb-2 text-xs text-error">{sendError}</p>
                )}
                <div className="flex items-end gap-2">
                  <textarea
                    disabled={active.detailsUnavailable || !active.contact.id}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={handleKeyDown}
                    rows={1}
                    placeholder={t("Write a reply…  (Enter to send, Shift+Enter for a new line)")}
                    className="max-h-32 min-h-[40px] flex-1 resize-none rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSend()}
                    disabled={sending || !draft.trim() || !active.contact.id || active.detailsUnavailable}
                    className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
                  >
                    {sending ? t("Sending…") : t("Send")}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
