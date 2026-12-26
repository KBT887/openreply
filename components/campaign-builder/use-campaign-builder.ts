"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { AccountOption } from "@/components/account-select";
import type { PreviewTab } from "@/components/campaign-preview";
import { useCachedData, writeCache } from "@/lib/client-cache";
import { useI18n } from "@/lib/i18n/provider";
import type { ImportRow } from "@/lib/import-queue";
import {
  buildCampaignPayload,
  deriveImportRowFields,
  deriveLoadedCampaignFields,
  validateCampaignDraft,
} from "./payload";
import {
  clearStagedImportQueue,
  persistRemainingImportQueue,
} from "./staged-import";
import type {
  CampaignBuilderProps,
  LoadedCampaign,
  MatchMode,
  StagedImport,
  TriggerScope,
} from "./types";

export function useCampaignBuilder({
  mode,
  campaignId,
  initialImport,
}: CampaignBuilderProps & { initialImport: StagedImport | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const firstImport = initialImport?.queue[0] ?? null;
  const hasInitialOpening = Boolean(firstImport?.openingDmMessage);

  const [loading, setLoading] = useState(mode === "edit");
  const [notFound, setNotFound] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState(firstImport?.name ?? "");
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState(
    initialImport?.accountId ?? ""
  );

  const [fetchedAvatars, setFetchedAvatars] = useState<
    Record<string, string | null>
  >({});
  const [isActive, setIsActive] = useState(true);

  const [triggerScope, setTriggerScope] = useState<TriggerScope>("specific");
  const [postId, setPostId] = useState<string | null>(null);
  const [postUrl, setPostUrl] = useState<string | null>(null);
  const [postThumb, setPostThumb] = useState<string | null>(null);
  const [postCaption, setPostCaption] = useState("");
  const [usedPosts, setUsedPosts] = useState<Record<string, string>>({});

  const [matchMode, setMatchMode] = useState<MatchMode>("specific");
  const [keywordText, setKeywordText] = useState(
    (firstImport?.keywords ?? []).join(", ")
  );
  const [wholeWordMatch, setWholeWordMatch] = useState(true);
  const [dmTriggerEnabled, setDmTriggerEnabled] = useState(false);

  const [publicReplyEnabled, setPublicReplyEnabled] = useState(
    Boolean(firstImport?.publicReply)
  );
  const [publicReplyMessages, setPublicReplyMessages] = useState<string[]>(
    firstImport?.publicReply ? [firstImport.publicReply] : [""]
  );

  const [openingDmEnabled, setOpeningDmEnabled] = useState(hasInitialOpening);
  const [openingDmMessage, setOpeningDmMessage] = useState(
    firstImport?.openingDmMessage ?? ""
  );
  const [openingDmButtonLabel, setOpeningDmButtonLabel] = useState(
    firstImport?.openingDmButtonLabel || (hasInitialOpening ? "Send link" : "")
  );

  const [dmMessage, setDmMessage] = useState(firstImport?.dmMessage ?? "");
  const [linkOpen, setLinkOpen] = useState(Boolean(firstImport?.trackedUrl));
  const [trackedDestinationUrl, setTrackedDestinationUrl] = useState(
    firstImport?.trackedUrl ?? ""
  );
  const [linkButtonLabel, setLinkButtonLabel] = useState("Open link");
  const [secondLinkOpen, setSecondLinkOpen] = useState(false);
  const [secondaryDestinationUrl, setSecondaryDestinationUrl] = useState("");
  const [secondaryButtonLabel, setSecondaryButtonLabel] = useState("Open link");
  const [requireFollow, setRequireFollow] = useState(false);
  const [followPromptMessage, setFollowPromptMessage] = useState("");
  const [followPromptButtonLabel, setFollowPromptButtonLabel] =
    useState("i'm following");
  const [followUpEnabled, setFollowUpEnabled] = useState(false);
  const [followUpMessage, setFollowUpMessage] = useState("");
  const [followUpDelayMinutes, setFollowUpDelayMinutes] = useState(0);

  const [previewTab, setPreviewTab] = useState<PreviewTab>("dm");
  const [importQueue, setImportQueue] = useState<ImportRow[] | null>(
    initialImport?.queue ?? null
  );
  const [importTotal] = useState(initialImport?.queue.length ?? 0);

  const keywords = keywordText
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);

  const avatarCacheKey = selectedAccountId
    ? `ig-avatar:${selectedAccountId}`
    : null;
  const cachedAvatar = useCachedData<string | null>(avatarCacheKey);
  const avatarUrl = selectedAccountId
    ? selectedAccountId in fetchedAvatars
      ? fetchedAvatars[selectedAccountId]
      : cachedAvatar
    : null;

  useEffect(() => {
    if (!selectedAccountId) return;
    let cancelled = false;
    const accountId = selectedAccountId;
    const cacheKey = `ig-avatar:${accountId}`;

    const params = new URLSearchParams({ instagramAccountId: accountId });
    fetch(`/api/instagram/profile?${params}`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        const url = d.success ? d.data.profilePictureUrl ?? null : null;
        writeCache(cacheKey, url);
        setFetchedAvatars((prev) => ({ ...prev, [accountId]: url }));
      })
      .catch(() => {
        if (!cancelled) {
          setFetchedAvatars((prev) =>
            accountId in prev ? prev : { ...prev, [accountId]: cachedAvatar }
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedAccountId, cachedAvatar]);

  useEffect(() => {
    fetch("/api/instagram/accounts")
      .then((r) => r.json())
      .then((payload) => {
        if (!payload.success) return;
        const next: AccountOption[] = payload.data.instagramAccounts ?? [];
        setAccounts(next);
        setSelectedAccountId(
          (prev) =>
            prev ||
            payload.data.selectedInstagramAccountId ||
            next[0]?.id ||
            ""
        );
      })
      .catch(() => setAccounts([]));
  }, []);

  useEffect(() => {
    if (mode !== "edit" || !campaignId) return;
    fetch("/api/automations", { cache: "no-store" })
      .then((r) => r.json())
      .then((payload) => {
        if (!payload.success) return setNotFound(true);
        const c = (payload.data as LoadedCampaign[]).find(
          (x) => x.id === campaignId
        );
        if (!c) return setNotFound(true);
        const derived = deriveLoadedCampaignFields(c);
        setName(c.name);
        setSelectedAccountId(c.instagramAccountId);
        setTriggerScope(derived.triggerScope);
        setPostId(c.postId);
        setPostUrl(c.postUrl);
        setMatchMode(derived.matchMode);
        setKeywordText(derived.keywordText);
        setWholeWordMatch(derived.wholeWordMatch);
        setDmTriggerEnabled(derived.dmTriggerEnabled);
        setPublicReplyEnabled(c.publicReplyEnabled);
        setPublicReplyMessages(derived.publicReplyMessages);
        setOpeningDmEnabled(c.openingDmEnabled);
        setOpeningDmMessage(derived.openingDmMessage);
        setOpeningDmButtonLabel(derived.openingDmButtonLabel);
        setDmMessage(c.dmMessage);
        setLinkButtonLabel(derived.linkButtonLabel);
        setIsActive(c.isActive);
        setTrackedDestinationUrl(derived.primaryLink);
        setLinkOpen(derived.linkOpen);
        setSecondaryDestinationUrl(derived.secondaryDestinationUrl);
        setSecondaryButtonLabel(derived.secondaryButtonLabel);
        setSecondLinkOpen(derived.secondLinkOpen);
        setRequireFollow(derived.requireFollow);
        setFollowPromptMessage(derived.followPromptMessage);
        setFollowPromptButtonLabel(derived.followPromptButtonLabel);
        setFollowUpEnabled(derived.followUpEnabled);
        setFollowUpMessage(derived.followUpMessage);
        setFollowUpDelayMinutes(derived.followUpDelayMinutes);
      })
      .catch(() => setNotFound(true))
      .finally(() => setLoading(false));
  }, [mode, campaignId]);

  useEffect(() => {
    if (!selectedAccountId) return;
    let cancelled = false;
    fetch("/api/automations", { cache: "no-store" })
      .then((r) => r.json())
      .then((payload) => {
        if (cancelled || !payload.success) return;
        const map: Record<string, string> = {};
        for (const a of payload.data as LoadedCampaign[]) {
          if (!a.postId) continue;
          if (a.instagramAccountId !== selectedAccountId) continue;
          if (mode === "edit" && a.id === campaignId) continue;
          map[a.postId] = a.name;
        }
        setUsedPosts(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedAccountId, mode, campaignId]);

  function prefillFromRow(row: ImportRow) {
    const derived = deriveImportRowFields(row);
    setName(derived.name);
    setTriggerScope("specific");
    setPostId(null);
    setPostUrl(null);
    setPostThumb(null);
    setPostCaption("");
    setMatchMode("specific");
    setKeywordText(derived.keywordText);
    setDmMessage(derived.dmMessage);
    setPublicReplyEnabled(derived.publicReplyEnabled);
    setPublicReplyMessages(derived.publicReplyMessages);
    setOpeningDmEnabled(derived.openingDmEnabled);
    setOpeningDmMessage(derived.openingDmMessage);
    setOpeningDmButtonLabel(derived.openingDmButtonLabel);
    setTrackedDestinationUrl(derived.trackedDestinationUrl);
    setLinkOpen(derived.linkOpen);
    setError(null);
  }

  const username =
    accounts.find((a) => a.id === selectedAccountId)?.username ?? "yourbrand";

  function handleAccountChange(id: string) {
    setSelectedAccountId(id);
    setPostId(null);
    setPostUrl(null);
    setPostThumb(null);
  }

  function handlePostSelect(
    id: string,
    url?: string,
    thumb?: string,
    caption?: string
  ) {
    setPostId(id);
    setPostUrl(url ?? null);
    setPostThumb(thumb ?? null);
    setPostCaption(caption ?? "");
  }

  function ensureLinkToken() {
    setDmMessage((cur) =>
      cur.includes("{link}") ? cur : `${cur.trim()} {link}`.trim()
    );
  }

  async function handleSubmit(activeValue: boolean) {
    setError(null);
    const draft = {
      name,
      username,
      selectedAccountId,
      triggerScope,
      postId,
      postUrl,
      matchMode,
      keywords,
      wholeWordMatch,
      dmTriggerEnabled,
      dmMessage,
      openingDmEnabled,
      openingDmMessage,
      openingDmButtonLabel,
      publicReplyEnabled,
      publicReplyMessages,
      trackedDestinationUrl,
      linkButtonLabel,
      secondaryDestinationUrl,
      secondaryButtonLabel,
      requireFollow,
      followPromptMessage,
      followPromptButtonLabel,
      followUpEnabled,
      followUpMessage,
      followUpDelayMinutes,
      activeValue,
    };

    const validationError = validateCampaignDraft(draft, t);
    if (validationError) return setError(validationError);

    setSaving(true);
    const payload = buildCampaignPayload(draft);

    try {
      const url =
        mode === "new"
          ? "/api/automations"
          : `/api/automations?id=${campaignId}`;
      const res = await fetch(url, {
        method: mode === "new" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.success) {
        if (triggerScope === "specific" && postId) {
          const assignedPostId = postId;
          setUsedPosts((prev) => ({ ...prev, [assignedPostId]: payload.name }));
        }
        if (importQueue && importQueue.length > 1) {
          const remaining = importQueue.slice(1);
          persistRemainingImportQueue(remaining);
          setImportQueue(remaining);
          prefillFromRow(remaining[0]);
          setSaving(false);
          if (typeof window !== "undefined") window.scrollTo({ top: 0 });
          return;
        }
        if (importQueue) clearStagedImportQueue();
        router.push("/campaigns");
        router.refresh();
      } else {
        const fieldErrors = data.details?.fieldErrors as
          | Record<string, string[]>
          | undefined;
        const firstField = fieldErrors && Object.keys(fieldErrors)[0];
        setError(
          firstField
            ? `${firstField}: ${fieldErrors[firstField][0]}`
            : data.error ?? t("Failed to save campaign")
        );
        if (typeof window !== "undefined")
          window.scrollTo({ top: 0, behavior: "smooth" });
      }
    } catch {
      setError(t("Failed to save campaign"));
    } finally {
      setSaving(false);
    }
  }

  function skipRow() {
    if (!importQueue) return;
    setError(null);
    if (importQueue.length > 1) {
      const remaining = importQueue.slice(1);
      persistRemainingImportQueue(remaining);
      setImportQueue(remaining);
      prefillFromRow(remaining[0]);
      if (typeof window !== "undefined") window.scrollTo({ top: 0 });
      return;
    }
    clearStagedImportQueue();
    router.push("/campaigns");
    router.refresh();
  }

  function backToCampaigns() {
    router.push("/campaigns");
  }

  return {
    t,
    loading,
    notFound,
    saving,
    error,
    name,
    setName,
    accounts,
    selectedAccountId,
    handleAccountChange,
    avatarUrl,
    username,
    isActive,
    triggerScope,
    setTriggerScope,
    postId,
    postThumb,
    postCaption,
    usedPosts,
    handlePostSelect,
    matchMode,
    setMatchMode,
    keywordText,
    setKeywordText,
    keywords,
    wholeWordMatch,
    setWholeWordMatch,
    dmTriggerEnabled,
    setDmTriggerEnabled,
    publicReplyEnabled,
    setPublicReplyEnabled,
    publicReplyMessages,
    setPublicReplyMessages,
    openingDmEnabled,
    setOpeningDmEnabled,
    openingDmMessage,
    setOpeningDmMessage,
    openingDmButtonLabel,
    setOpeningDmButtonLabel,
    dmMessage,
    setDmMessage,
    linkOpen,
    setLinkOpen,
    trackedDestinationUrl,
    setTrackedDestinationUrl,
    ensureLinkToken,
    linkButtonLabel,
    setLinkButtonLabel,
    secondLinkOpen,
    setSecondLinkOpen,
    secondaryDestinationUrl,
    setSecondaryDestinationUrl,
    secondaryButtonLabel,
    setSecondaryButtonLabel,
    requireFollow,
    setRequireFollow,
    followPromptMessage,
    setFollowPromptMessage,
    followPromptButtonLabel,
    setFollowPromptButtonLabel,
    followUpEnabled,
    setFollowUpEnabled,
    followUpMessage,
    setFollowUpMessage,
    followUpDelayMinutes,
    setFollowUpDelayMinutes,
    previewTab,
    setPreviewTab,
    importQueue,
    importTotal,
    handleSubmit,
    skipRow,
    backToCampaigns,
  };
}
