import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockPrisma, mockSyncCampaignLinks } = vi.hoisted(() => ({
  mockPrisma: {
    workspace: { findUnique: vi.fn() },
    instagramAccount: { findFirst: vi.fn() },
    automation: {
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    trackedLink: { findUnique: vi.fn() },
    linkClick: { create: vi.fn() },
    $transaction: vi.fn(),
  },
  mockSyncCampaignLinks: vi.fn(),
}));

vi.mock("@/lib/db/client", () => ({
  prisma: mockPrisma,
}));

vi.mock("@/lib/auth", () => ({
  getCurrentWorkspaceId: vi.fn(async () => "workspace_123"),
}));

vi.mock("@/lib/workspace-access", () => ({
  canManageWorkspace: () => true,
  getCurrentWorkspaceContext: vi.fn(async () => ({
    workspaceId: "workspace_123",
    role: "OWNER",
  })),
}));

vi.mock("@/lib/campaigns/links", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/campaigns/links")>()),
  syncCampaignLinks: mockSyncCampaignLinks,
}));

import { POST, PATCH } from "../app/api/automations/route";
import { GET as redirectGET } from "../app/r/[slug]/route";
import { safeHttpHref } from "../lib/validation/url";

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.workspace.findUnique.mockResolvedValue({ id: "workspace_123" });
  mockPrisma.instagramAccount.findFirst.mockResolvedValue({ id: "ig_acc_1" });
  mockPrisma.automation.findFirst.mockResolvedValue({
    id: "auto_1",
    workspaceId: "workspace_123",
    instagramAccountId: "ig_acc_1",
  });
  mockPrisma.automation.create.mockResolvedValue({ id: "auto_created", trackedLinks: [] });
  mockPrisma.automation.update.mockResolvedValue({ id: "auto_1" });
  mockPrisma.$transaction.mockImplementation(async (fn) => fn(mockPrisma));
});

const basePayload = {
  name: "Test Campaign",
  postId: "post_123",
  keywords: ["LINK"],
  dmMessage: "Here is your link {link}",
};

describe("P0 Fix #3: Block javascript: and data: URLs in automations and redirects", () => {
  const maliciousUrls = [
    "javascript:alert(1)",
    "JAVASCRIPT:alert(document.cookie)",
    "data:text/html,<script>alert(1)</script>",
  ];

  for (const badUrl of maliciousUrls) {
    it(`POST /api/automations rejects malicious trackedDestinationUrl: ${badUrl}`, async () => {
      const req = new NextRequest("https://example.com/api/automations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...basePayload, trackedDestinationUrl: badUrl }),
      });

      const res = await POST(req);
      expect(res.status).toBe(400);
      expect(mockPrisma.automation.create).not.toHaveBeenCalled();
    });

    it(`POST /api/automations rejects malicious secondaryDestinationUrl: ${badUrl}`, async () => {
      const req = new NextRequest("https://example.com/api/automations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...basePayload, secondaryDestinationUrl: badUrl }),
      });

      const res = await POST(req);
      expect(res.status).toBe(400);
      expect(mockPrisma.automation.create).not.toHaveBeenCalled();
    });

    it(`POST /api/automations rejects malicious postUrl: ${badUrl}`, async () => {
      const req = new NextRequest("https://example.com/api/automations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...basePayload, postUrl: badUrl }),
      });

      const res = await POST(req);
      expect(res.status).toBe(400);
      expect(mockPrisma.automation.create).not.toHaveBeenCalled();
    });

    it(`PATCH /api/automations rejects malicious trackedDestinationUrl: ${badUrl}`, async () => {
      const req = new NextRequest("https://example.com/api/automations?id=auto_1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trackedDestinationUrl: badUrl }),
      });

      const res = await PATCH(req);
      expect(res.status).toBe(400);
      expect(mockPrisma.automation.update).not.toHaveBeenCalled();
    });

    it(`GET /r/[slug] returns 400 and does not redirect or log click for: ${badUrl}`, async () => {
      mockPrisma.trackedLink.findUnique.mockResolvedValue({
        id: "link_bad",
        workspaceId: "workspace_123",
        automationId: "auto_1",
        destinationUrl: badUrl,
        automation: { instagramAccountId: "ig_acc_1" },
      });

      const res = await redirectGET(
        new NextRequest("https://example.com/r/badslug"),
        { params: Promise.resolve({ slug: "badslug" }) }
      );

      expect(res.status).toBe(400);
      expect(res.headers.get("location")).toBeNull();
      expect(mockPrisma.linkClick.create).not.toHaveBeenCalled();
    });
  }

  it("POST /api/automations allows valid https URLs", async () => {
    const req = new NextRequest("https://example.com/api/automations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...basePayload,
        postUrl: "https://instagram.com/p/abc123",
        trackedDestinationUrl: "https://example.com/offer",
        secondaryDestinationUrl: "http://example.com/bonus",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(201);
  });

  it("safeHttpHref permits http(s) URLs and rejects javascript:/data:/invalid values", () => {
    expect(safeHttpHref("https://instagram.com/p/abc")).toBe("https://instagram.com/p/abc");
    expect(safeHttpHref("http://example.com/a")).toBe("http://example.com/a");
    expect(safeHttpHref("javascript:alert(1)")).toBeNull();
    expect(safeHttpHref("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeHttpHref("not-a-url")).toBeNull();
    expect(safeHttpHref(null)).toBeNull();
    expect(safeHttpHref(undefined)).toBeNull();
  });
});
