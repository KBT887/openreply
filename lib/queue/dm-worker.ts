/**
 * BullMQ DM Worker public entrypoint.
 *
 * Domain modules live under `./dm-worker/`:
 * - `types.ts`: shared types, backoff/follow-recheck constants, error classifiers
 * - `triggers.ts`: active campaign queries and keyword/any-word trigger matching
 * - `follow-gate.ts`: follow-gate verification, delayed re-checks, pacing/block holds
 * - `delivery.ts`: private reply, direct message, link-button fallback, public comment reply
 * - `process-comment.ts`: comment trigger job processor
 * - `process-postback.ts`: opening-DM / follow-gate postback & delayed follow-up processors
 * - `process-message.ts`: inbound DM keyword trigger job processor
 * - `worker.ts`: BullMQ worker factory, job dispatcher, and failure recording
 */

export { createDMWorker } from "./dm-worker/worker";
