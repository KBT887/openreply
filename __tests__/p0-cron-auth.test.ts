import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const {
  mockAttachPendingNextReels,
  mockPrisma,
  mockRedis,
  mockRecordWorkerHeartbeat,
  mockReconcileComments,
  mockPollFollowTaps,
  mockRefreshFollowGateTargets,
} = vi.hoisted(() => ({
  mockAttachPendingNextReels: vi.fn(),
  mockPrisma: {
    workspace: { updateMany: vi.fn() },
    instagramAccount: { findMany: vi.fn() },
  },
  mockRedis: {
    set: vi.fn(),
    del: vi.fn(),
    zrangebyscore: vi.fn(),
  },
  mockRecordWorkerHeartbeat: vi.fn(),
  mockReconcileComments: vi.fn(),
  mockPollFollowTaps: vi.fn(),
  mockRefreshFollowGateTargets: vi.fn(),
}));

vi.mock("@/lib/automation/attach-next-reel", () => ({
  attachPendingNextReels: mockAttachPendingNextReels,
}));

vi.mock("@/lib/db/client", () => ({
  prisma: mockPrisma,
}));

vi.mock("@/lib/meta/oauth", () => ({
  decryptToken: vi.fn(),
  encryptToken: vi.fn(),
}));

vi.mock("@/lib/meta/client", () => ({
  refreshLongLivedToken: vi.fn(),
}));

vi.mock("@/lib/queue/dm-worker", () => ({
  createDMWorker: vi.fn(),
}));

vi.mock("@/lib/queue/client", () => ({
  getRedisConnection: () => mockRedis,
}));

vi.mock("@/lib/ops/worker-health", () => ({
  recordWorkerHeartbeat: mockRecordWorkerHeartbeat,
}));

vi.mock("@/lib/polling/comment-reconciler", () => ({
  reconcileComments: mockReconcileComments,
}));

vi.mock("@/lib/automation/poll-follow-taps", () => ({
  pollFollowTaps: mockPollFollowTaps,
  refreshFollowGateTargets: mockRefreshFollowGateTargets,
}));

vi.mock("@/lib/instagram/provider", () => ({
  createInstagramContext: vi.fn(),
  getUserInfo: vi.fn(),
}));

vi.mock("@/lib/reports/follower-history", () => ({
  backfillFollowerHistory: vi.fn(),
  recordFollowerSnapshot: vi.fn(),
}));

vi.mock("bullmq", () => ({
  Queue: class MockQueue {
    getJobCounts = vi.fn().mockResolvedValue({ wait: 0, active: 0, prioritized: 0 });
    close = vi.fn().mockResolvedValue(undefined);
  },
}));

import { GET as attachNextReelGET } from "../app/api/cron/attach-next-reel/route";
import { GET as refreshTokensGET } from "../app/api/cron/refresh-tokens/route";
import { GET as runWorkerGET } from "../app/api/cron/run-worker/route";
import { GET as snapshotFollowersGET } from "../app/api/cron/snapshot-followers/route";

const CRON_ROUTES = [
  { name: "attach-next-reel", url: "https://example.com/api/cron/attach-next-reel", handler: attachNextReelGET },
  { name: "refresh-tokens", url: "https://example.com/api/cron/refresh-tokens", handler: refreshTokensGET },
  { name: "run-worker", url: "https://example.com/api/cron/run-worker", handler: runWorkerGET },
  { name: "snapshot-followers", url: "https://example.com/api/cron/snapshot-followers", handler: snapshotFollowersGET },
];

const originalCronSecret = process.env.CRON_SECRET;
const originalNextAuthSecret = process.env.NEXTAUTH_SECRET;
const originalRedisUrl = process.env.REDIS_URL;

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.CRON_SECRET;
  delete process.env.NEXTAUTH_SECRET;
  process.env.REDIS_URL = "redis://localhost:6379";

  mockAttachPendingNextReels.mockResolvedValue({ checked: 0, bound: 0, failedAccounts: 0 });
  mockPrisma.workspace.updateMany.mockResolvedValue({ count: 0 });
  mockPrisma.instagramAccount.findMany.mockResolvedValue([]);
  mockRedis.set.mockResolvedValue("OK");
  mockRedis.del.mockResolvedValue(1);
  mockRedis.zrangebyscore.mockResolvedValue([]);
  mockRecordWorkerHeartbeat.mockResolvedValue(undefined);
  mockPollFollowTaps.mockResolvedValue({ queued: 0 });
});

afterEach(() => {
  if (originalCronSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = originalCronSecret;

  if (originalNextAuthSecret === undefined) delete process.env.NEXTAUTH_SECRET;
  else process.env.NEXTAUTH_SECRET = originalNextAuthSecret;

  if (originalRedisUrl === undefined) delete process.env.REDIS_URL;
  else process.env.REDIS_URL = originalRedisUrl;
});

describe("P0 Fix #1: Cron route authentication", () => {
  for (const route of CRON_ROUTES) {
    it(`${route.name} fails closed and rejects 'Bearer undefined' when secrets are unset`, async () => {
      const req = new NextRequest(route.url, {
        headers: { authorization: "Bearer undefined" },
      });

      const res = await route.handler(req);
      expect([401, 500]).toContain(res.status);
      expect(mockAttachPendingNextReels).not.toHaveBeenCalled();
      expect(mockPrisma.workspace.updateMany).not.toHaveBeenCalled();
      expect(mockPrisma.instagramAccount.findMany).not.toHaveBeenCalled();
      expect(mockRecordWorkerHeartbeat).not.toHaveBeenCalled();
    });

    it(`${route.name} fails closed when CRON_SECRET and NEXTAUTH_SECRET are empty strings`, async () => {
      process.env.CRON_SECRET = "";
      process.env.NEXTAUTH_SECRET = "";
      const req = new NextRequest(route.url, {
        headers: { authorization: "Bearer " },
      });

      const res = await route.handler(req);
      expect([401, 500]).toContain(res.status);
    });

    it(`${route.name} rejects wrong bearer token with 401 when CRON_SECRET is configured`, async () => {
      process.env.CRON_SECRET = "super-secret-cron-token";
      const req = new NextRequest(route.url, {
        headers: { authorization: "Bearer wrong-token" },
      });

      const res = await route.handler(req);
      expect(res.status).toBe(401);
    });

    it(`${route.name} authorizes valid bearer token when CRON_SECRET is configured`, async () => {
      process.env.CRON_SECRET = "super-secret-cron-token";
      const req = new NextRequest(route.url, {
        headers: { authorization: "Bearer super-secret-cron-token" },
      });

      const res = await route.handler(req);
      expect(res.status).toBe(200);
    });
  }
});
