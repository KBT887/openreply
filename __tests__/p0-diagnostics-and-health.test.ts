import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetCurrentWorkspaceId,
  mockGetCurrentWorkspaceContext,
  mockPrisma,
  mockQueue,
  mockRedis,
  mockGetWorkerHealth,
  mockGetWorkerAlerts,
} = vi.hoisted(() => ({
  mockGetCurrentWorkspaceId: vi.fn(),
  mockGetCurrentWorkspaceContext: vi.fn(),
  mockPrisma: {
    $queryRaw: vi.fn(),
    webhookEvent: { findMany: vi.fn() },
    dmLog: { findMany: vi.fn() },
    operationalEvent: { findMany: vi.fn() },
  },
  mockQueue: {
    getJobCounts: vi.fn(),
  },
  mockRedis: {
    ping: vi.fn(),
  },
  mockGetWorkerHealth: vi.fn(),
  mockGetWorkerAlerts: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  getCurrentWorkspaceId: mockGetCurrentWorkspaceId,
}));

vi.mock("@/lib/workspace-access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/workspace-access")>();
  return {
    ...actual,
    getCurrentWorkspaceContext: mockGetCurrentWorkspaceContext,
  };
});

vi.mock("@/lib/db/client", () => ({
  prisma: mockPrisma,
}));

vi.mock("@/lib/queue/client", () => ({
  getDMQueue: () => mockQueue,
  getRedisConnection: () => mockRedis,
}));

vi.mock("@/lib/ops/worker-health", () => ({
  getWorkerHealth: mockGetWorkerHealth,
  getWorkerAlerts: mockGetWorkerAlerts,
}));

import { GET as diagnosticsGET } from "../app/api/admin/diagnostics/route";
import { GET as healthGET } from "../app/api/health/route";

beforeEach(() => {
  vi.clearAllMocks();
  mockGetCurrentWorkspaceId.mockResolvedValue("ws_tenant_a");
  mockGetCurrentWorkspaceContext.mockResolvedValue({
    userId: "user_1",
    workspaceId: "ws_tenant_a",
    role: "OWNER",
    workspace: { id: "ws_tenant_a" },
  });
  mockQueue.getJobCounts.mockResolvedValue({ waiting: 0, active: 0, delayed: 0, failed: 0 });
  mockGetWorkerHealth.mockResolvedValue({
    healthy: true,
    ageMs: 1200,
    heartbeat: {
      status: "running",
      worker: "dm",
      pid: 43210,
      hostname: "internal-worker-host-01.prod.local",
      startedAt: "2026-12-26T00:00:00.000Z",
      checkedAt: "2026-12-26T01:00:00.000Z",
    },
  });
  mockGetWorkerAlerts.mockResolvedValue([
    {
      level: "error",
      message: "Other tenant secret failure",
      instagramAccountId: "ig_tenant_b",
      createdAt: "2026-12-26T01:00:00.000Z",
    },
  ]);
  mockPrisma.webhookEvent.findMany.mockResolvedValue([]);
  mockPrisma.dmLog.findMany.mockResolvedValue([]);
  mockPrisma.operationalEvent.findMany.mockResolvedValue([]);
  mockPrisma.$queryRaw.mockResolvedValue([{ "?column?": 1 }]);
  mockRedis.ping.mockResolvedValue("PONG");
});

describe("P0 Fix #2a: /api/admin/diagnostics role check & tenant isolation", () => {
  it("returns 401 when unauthenticated", async () => {
    mockGetCurrentWorkspaceId.mockResolvedValue(null);
    mockGetCurrentWorkspaceContext.mockResolvedValue(null);

    const res = await diagnosticsGET();
    expect(res.status).toBe(401);
  });

  it("returns 403 for a plain MEMBER role", async () => {
    mockGetCurrentWorkspaceContext.mockResolvedValue({
      userId: "user_member",
      workspaceId: "ws_tenant_a",
      role: "MEMBER",
      workspace: { id: "ws_tenant_a" },
    });

    const res = await diagnosticsGET();
    expect(res.status).toBe(403);
  });

  it("allows OWNER and strictly scopes operationalEvents to workspaceId without global Redis worker alerts", async () => {
    const res = await diagnosticsGET();
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.success).toBe(true);

    // Must not call global cross-tenant getWorkerAlerts
    expect(mockGetWorkerAlerts).not.toHaveBeenCalled();
    expect(JSON.stringify(body)).not.toContain("Other tenant secret failure");

    // Every operationalEvent query must strictly scope to workspaceId (no OR workspaceId: null)
    for (const call of mockPrisma.operationalEvent.findMany.mock.calls) {
      const where = call[0]?.where;
      expect(where).toBeDefined();
      expect(where.workspaceId).toBe("ws_tenant_a");
      expect(where.OR).toBeUndefined();
    }
  });
});

describe("P0 Fix #2b: /api/health strips internal details", () => {
  it("strips hostname and pid from healthy worker response", async () => {
    const res = await healthGET();
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body.checks.worker.healthy).toBe(true);
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("internal-worker-host-01");
    expect(serialized).not.toContain("43210");
    expect(body.checks.worker.heartbeat).toBeUndefined();
  });

  it("strips raw database, redis, queue, and worker exception messages on failure", async () => {
    mockPrisma.$queryRaw.mockRejectedValue(
      new Error("FATAL: password authentication failed for user 'dbadmin' at 10.0.4.12:5432")
    );
    mockRedis.ping.mockRejectedValue(
      new Error("NOAUTH Authentication required at redis://10.0.4.13:6379")
    );
    mockQueue.getJobCounts.mockRejectedValue(
      new Error("ECONNREFUSED 10.0.4.13:6379 bullmq internal")
    );
    mockGetWorkerHealth.mockRejectedValue(
      new Error("Redis secret socket error /var/run/redis.sock")
    );

    const res = await healthGET();
    expect(res.status).toBe(503);

    const body = await res.json();
    expect(body.status).toBe("degraded");
    expect(body.checks.database.status).toBe("error");
    expect(body.checks.redis.status).toBe("error");
    expect(body.checks.queue.status).toBe("error");
    expect(body.checks.worker.healthy).toBe(false);

    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("dbadmin");
    expect(serialized).not.toContain("10.0.4.12");
    expect(serialized).not.toContain("NOAUTH");
    expect(serialized).not.toContain("ECONNREFUSED");
    expect(serialized).not.toContain("/var/run/redis.sock");
  });
});
