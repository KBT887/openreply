import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockPrisma, mockGetCurrentWorkspaceId, mockGetCurrentUserId } =
  vi.hoisted(() => ({
    mockGetCurrentWorkspaceId: vi.fn(),
    mockGetCurrentUserId: vi.fn(),
    mockPrisma: {
      workspace: { findUnique: vi.fn() },
      instagramAccount: { findFirst: vi.fn(), findMany: vi.fn() },
      automation: { count: vi.fn() },
      dmLog: { count: vi.fn(), groupBy: vi.fn(), findMany: vi.fn() },
      linkClick: { findMany: vi.fn() },
      user: { findUnique: vi.fn() },
    },
  }));

vi.mock("@/lib/auth", () => ({
  getCurrentWorkspaceId: mockGetCurrentWorkspaceId,
  getCurrentUserId: mockGetCurrentUserId,
}));

vi.mock("@/lib/db/client", () => ({
  prisma: mockPrisma,
}));

import { GET as getDashboardStats } from "@/app/api/dashboard/stats/route";
import {
  getAllUserMedia,
  getAssignedInstagramAccounts,
  getConversationMessages,
  getFollowerCountSeries,
  getMediaInsights,
  getRecentMediaComments,
  getUserInfo,
  getUserMedia,
  sendCommentReply,
  sendDirectMessage,
  sendDirectMessageWithButton,
  sendDirectMessageWithLinkButton,
  sendPrivateReply,
  sendPrivateReplyWithButton,
  sendPrivateReplyWithLinkButton,
  subscribeInstagramAccountToWebhooks,
} from "@/lib/meta/client";

describe("Phase 2 & 3 — /api/dashboard/stats parallelization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCurrentWorkspaceId.mockResolvedValue("ws_1");
    mockGetCurrentUserId.mockResolvedValue("user_1");
    mockPrisma.workspace.findUnique.mockResolvedValue({
      name: "Test Workspace",
      dmsSentThisPeriod: 12,
    });
    mockPrisma.instagramAccount.findMany.mockResolvedValue([
      {
        id: "acct_1",
        username: "creator",
        instagramId: "ig_1",
        name: "Creator",
        provider: "META",
        tokenExpiresAt: null,
        webhookSubscribed: true,
      },
    ]);
    mockPrisma.automation.count.mockResolvedValue(2);
    mockPrisma.dmLog.groupBy.mockResolvedValue([]);
    mockPrisma.dmLog.findMany.mockResolvedValue([]);
    mockPrisma.linkClick.findMany.mockResolvedValue([]);
    mockPrisma.user.findUnique.mockResolvedValue({
      name: "Ada Lovelace",
      email: "ada@example.com",
    });
  });

  it("dispatches all 7 daily dmLog.count queries concurrently via Promise.all and derives instagramAccount without findFirst", async () => {
    let inFlightDailyCounts = 0;
    let maxConcurrentDailyCounts = 0;

    mockPrisma.dmLog.count.mockImplementation(
      (args: { where?: { createdAt?: { gte?: Date; lt?: Date } } }) => {
        const isDailyWindow = Boolean(
          args?.where?.createdAt?.gte && args?.where?.createdAt?.lt
        );
        if (!isDailyWindow) {
          return Promise.resolve(10);
        }
        inFlightDailyCounts += 1;
        maxConcurrentDailyCounts = Math.max(
          maxConcurrentDailyCounts,
          inFlightDailyCounts
        );
        return new Promise<number>((resolve) => {
          setTimeout(() => {
            inFlightDailyCounts -= 1;
            resolve(3);
          }, 10);
        });
      }
    );

    const response = await getDashboardStats(
      new NextRequest("https://app.test/api/dashboard/stats")
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.dailyDMs).toHaveLength(7);
    expect(body.data.dailyDMs.every((d: { count: number }) => d.count === 3)).toBe(
      true
    );
    expect(maxConcurrentDailyCounts).toBe(7);
    expect(mockPrisma.instagramAccount.findFirst).not.toHaveBeenCalled();
    expect(body.data.instagramAccount).toEqual({
      id: "acct_1",
      username: "creator",
      instagramId: "ig_1",
      provider: "META",
      tokenExpiresAt: null,
      webhookSubscribed: true,
    });
  });
});

describe("Phase 2 & 3 — Meta Graph API client consolidation & Bearer header auth", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function respondJson(payload: unknown, status = 200) {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(payload), {
        status,
        headers: { "Content-Type": "application/json" },
      })
    );
  }

  it("sends Authorization: Bearer header instead of query-string access_token across Graph API GET endpoints", async () => {
    const token = "secret-access-token";

    respondJson({ id: "app_1", user_id: "ig_1", username: "handle" });
    await getUserInfo(token);

    respondJson({ data: [{ id: "m1", media_type: "IMAGE", timestamp: "2026-09-01T00:00:00Z" }] });
    await getUserMedia(token, 5);

    respondJson({
      data: [{ id: "m1", media_type: "IMAGE", timestamp: "2026-09-01T00:00:00Z" }],
      paging: { next: "https://graph.instagram.com/v25.0/me/media?after=c1" },
    });
    respondJson({ data: [{ id: "m2", media_type: "VIDEO", timestamp: "2026-09-02T00:00:00Z" }] });
    const allMedia = await getAllUserMedia(token, 10);
    expect(allMedia).toHaveLength(2);

    const nowIso = new Date().toISOString();
    respondJson({
      data: [{ id: "c1", text: "LINK", timestamp: nowIso }],
      paging: { next: "https://graph.instagram.com/v25.0/m1/comments?after=c1" },
    });
    respondJson({ data: [] });
    const recentComments = await getRecentMediaComments(
      token,
      "m1",
      Date.now() - 60_000
    );
    expect(recentComments).toHaveLength(1);

    respondJson({ messages: { data: [{ id: "msg_1", message: "hi" }] } });
    await getConversationMessages(token, "conv_1");

    respondJson({ data: [{ id: "ig_assigned", username: "brand" }] });
    await getAssignedInstagramAccounts(token);

    respondJson({ data: [{ name: "views", values: [{ value: 42 }] }] });
    const insights = await getMediaInsights(token, "m1", ["views"]);
    expect(insights.views).toBe(42);

    respondJson({
      data: [
        {
          name: "follower_count",
          values: [{ value: 5, end_time: "2026-09-10T00:00:00+0000" }],
        },
      ],
    });
    const series = await getFollowerCountSeries(token, "ig_1", 7);
    expect(series).toEqual([{ date: "2026-09-10", delta: 5 }]);

    expect(fetchMock).toHaveBeenCalledTimes(10);
    for (const [input, init] of fetchMock.mock.calls) {
      const parsed = new URL(String(input));
      expect(parsed.searchParams.has("access_token")).toBe(false);
      expect(new Headers(init?.headers).get("Authorization")).toBe(
        `Bearer ${token}`
      );
    }
  });

  it("preserves exact POST payloads across all consolidated Meta message & subscription helpers", async () => {
    const token = "post-secret-token";
    for (let i = 0; i < 8; i++) {
      respondJson({ recipient_id: "u1", message_id: `mid_${i}`, id: "r1", success: true });
    }

    await sendPrivateReply(token, "ig_1", "c_1", "hello");
    await sendPrivateReplyWithButton(token, "ig_1", "c_1", "tap", "Send", "p1");
    await sendDirectMessageWithButton(token, "ig_1", "u_1", "follow", "Done", "p2");
    await sendPrivateReplyWithLinkButton(token, "ig_1", "c_1", "here", [
      { title: "Open", url: "https://example.com" },
    ]);
    await sendDirectMessage(token, "ig_1", "u_1", "plain");
    await sendDirectMessageWithLinkButton(token, "ig_1", "u_1", "links", [
      { title: "Read", url: "https://example.com/a" },
    ]);
    await sendCommentReply(token, "c_1", "check dms");
    await subscribeInstagramAccountToWebhooks("ig_1", token);

    expect(fetchMock).toHaveBeenCalledTimes(8);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init.method).toBe("POST");
      expect(new Headers(init.headers).get("Authorization")).toBe(
        `Bearer ${token}`
      );
      expect(new Headers(init.headers).get("Content-Type")).toBe(
        "application/json"
      );
    }

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      recipient: { comment_id: "c_1" },
      message: { text: "hello" },
    });
    expect(JSON.parse(fetchMock.mock.calls[3][1].body)).toEqual({
      recipient: { comment_id: "c_1" },
      message: {
        attachment: {
          type: "template",
          payload: {
            template_type: "button",
            text: "here",
            buttons: [
              { type: "web_url", title: "Open", url: "https://example.com" },
            ],
          },
        },
      },
    });
    expect(JSON.parse(fetchMock.mock.calls[7][1].body)).toEqual({
      subscribed_fields: ["comments", "messages"],
    });
  });

  it("classifies non-JSON 502 HTML gateway errors as MetaApiError instead of throwing SyntaxError", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response("<html>502 Bad Gateway</html>", {
        status: 502,
        headers: { "Content-Type": "text/html" },
      })
    );

    await expect(
      sendPrivateReply("token", "ig_1", "c_1", "hi")
    ).rejects.toMatchObject({
      name: "MetaApiError",
      code: 502,
    });
  });
});
