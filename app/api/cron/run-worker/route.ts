import { NextRequest, NextResponse } from "next/server";
import { Queue } from "bullmq";
import { createDMWorker } from "@/lib/queue/dm-worker";
import { getRedisConnection } from "@/lib/queue/client";
import { recordWorkerHeartbeat } from "@/lib/ops/worker-health";
import { reconcileComments } from "@/lib/polling/comment-reconciler";
import { attachPendingNextReels } from "@/lib/automation/attach-next-reel";
import { pollFollowTaps, refreshFollowGateTargets } from "@/lib/automation/poll-follow-taps";

/**
 * Runs the DM worker on a Vercel cron instead of an always-on process.
 *
 * Vercel calls this every minute (see vercel.json). Each run:
 * 1. Takes a short Redis lock so two runs never overlap.
 * 2. Records the worker heartbeat (Redis only), so Diagnostics shows the worker as running.
 * 3. Every COMMENT_POLL_INTERVAL_MS (default 30 minutes) runs the comment
 *    reconciler, the safety net for comments the webhook missed. It is kept
 *    infrequent because it queries Postgres, and a free Neon database only
 *    scales to zero when nothing touches it for 5 minutes.
 * 3b. Every run, reads the inbox of accounts with a follow-gated campaign and
 *    queues a follow check for each fresh "I followed" reply (see
 *    lib/automation/poll-follow-taps.ts: Unified login apps never receive
 *    button-tap webhooks). Redis and the Graph API only, unless a tap is found.
 * 4. Checks the queue with Redis calls only. If no job is ready, it returns
 *    straight away, without touching Postgres.
 * 5. Otherwise starts the BullMQ worker, lets it drain the ready jobs for up
 *    to RUN_BUDGET_MS, then closes it. Delayed jobs (pacing, retries,
 *    follow-ups) are picked up by a later run once they are due.
 *
 * A comment is answered within about a minute of its webhook.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const RUN_BUDGET_MS = 40_000;
const QUEUE_CHECK_MS = 2_000;
const LOCK_KEY = "cron:run-worker:lock";
const POLL_KEY = "cron:run-worker:last-poll";
const QUEUE_NAME = "dm-processing";
const POLL_INTERVAL_MS = Number(
  process.env.COMMENT_POLL_INTERVAL_MS ?? 30 * 60_000
);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** True when a delayed job's time has come. BullMQ scores delayed jobs as timestamp * 4096 + counter. */
async function hasDueDelayedJob(): Promise<boolean> {
  const maxScore = (Date.now() + 1) * 0x1000;
  const due = await getRedisConnection().zrangebyscore(
    `bull:${QUEUE_NAME}:delayed`,
    0,
    maxScore,
    "LIMIT",
    0,
    1
  );
  return due.length > 0;
}

async function readyCount(queue: Queue): Promise<number> {
  const counts = await queue.getJobCounts("wait", "active", "prioritized");
  return (counts.wait ?? 0) + (counts.active ?? 0) + (counts.prioritized ?? 0);
}

async function pollIfDue(): Promise<boolean> {
  const seconds = Math.max(60, Math.floor(POLL_INTERVAL_MS / 1000) - 30);
  const claimed = await getRedisConnection().set(POLL_KEY, "1", "EX", seconds, "NX");
  if (claimed !== "OK") return false;
  try {
    const attached = await attachPendingNextReels();
    if (attached.bound > 0 || attached.failedAccounts > 0) {
      console.log("[Cron Worker] Next-reel attachment:", attached);
    }
    await reconcileComments();
    await refreshFollowGateTargets();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("[Cron Worker] Comment reconciliation failed:", message);
  }
  return true;
}

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET || process.env.NEXTAUTH_SECRET;

  if (authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 }
    );
  }

  // Without Redis, ioredis would retry until the function times out. Answer fast instead.
  if (!process.env.REDIS_URL) {
    return NextResponse.json(
      { success: false, error: "REDIS_URL is not set" },
      { status: 503 }
    );
  }

  const redis = getRedisConnection();
  const locked = await redis.set(LOCK_KEY, String(Date.now()), "EX", maxDuration, "NX");
  if (locked !== "OK") {
    return NextResponse.json({ success: true, data: { skipped: "previous run still going" } });
  }

  const startedAt = Date.now();
  const queue = new Queue(QUEUE_NAME, { connection: redis });
  try {
    await recordWorkerHeartbeat({
      pid: process.pid,
      hostname: "vercel-cron",
      startedAt: new Date(startedAt).toISOString(),
    });

    const polled = await pollIfDue();

    try {
      const taps = await pollFollowTaps();
      if (taps.queued > 0) console.log("[Cron Worker] Follow taps queued:", taps.queued);
    } catch (error) {
      console.error(
        "[Cron Worker] Follow tap poll failed:",
        error instanceof Error ? error.message : "Unknown error"
      );
    }

    if ((await readyCount(queue)) === 0 && !(await hasDueDelayedJob())) {
      return NextResponse.json({ success: true, data: { polled, processed: false } });
    }

    let completed = 0;
    let failed = 0;
    const worker = createDMWorker();
    worker.on("completed", () => completed++);
    worker.on("failed", () => failed++);

    // Give the worker a moment to promote due delayed jobs, then wait until the
    // ready work is gone or the time budget is spent.
    await sleep(QUEUE_CHECK_MS);
    while (Date.now() - startedAt < RUN_BUDGET_MS) {
      if ((await readyCount(queue)) === 0 && !(await hasDueDelayedJob())) break;
      await sleep(QUEUE_CHECK_MS);
    }
    await worker.close();

    return NextResponse.json({
      success: true,
      data: { polled, processed: true, completed, failed, ms: Date.now() - startedAt },
    });
  } finally {
    await queue.close().catch(() => undefined);
    await redis.del(LOCK_KEY).catch(() => undefined);
  }
}
