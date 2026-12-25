import { Client } from '@upstash/qstash';
import { pool } from '../config/db.js';
import { env } from '../config/env.js';

export type JobKind = 'standing_order' | 'deadline_nudge' | 'one_off' | 'sleep_consolidation';
export type Recurrence = 'none' | 'daily' | 'weekly';
export type JobStatus = 'pending' | 'running' | 'completed' | 'cancelled' | 'failed';

export interface ScheduledJobRow {
  id: string;
  user_id: string;
  node_id: string | null;
  kind: JobKind;
  title: string;
  instruction: string;
  run_at: Date;
  recurrence: Recurrence;
  timezone: string;
  status: JobStatus;
  qstash_message_id: string | null;
  last_run_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface ScheduleJobInput {
  userId: string;
  nodeId?: string | null;
  kind: JobKind;
  title: string;
  instruction: string;
  runAt: Date;
  recurrence?: Recurrence;
  timezone?: string;
}

// The free QStash plan allows a 7 day delay, so one hop never goes past 6 days.
const MAX_HOP_SECONDS = 6 * 86_400;
const MAX_PENDING_PER_USER = 50;

let client: Client | null = null;

// A token from the EU region only works against the EU endpoint, so baseUrl must be passed.
function getClient(): Client | null {
  if (!env.qstashToken) return null;
  client ??= new Client({
    token: env.qstashToken,
    ...(env.qstashUrl ? { baseUrl: env.qstashUrl } : {}),
  });
  return client;
}

export function executeUrl(): string | null {
  return env.backendPublicUrl ? `${env.backendPublicUrl}/api/proactive/execute` : null;
}

// Wakes the backend at run_at (or after 6 days, then it re-queues itself). Never throws.
export async function enqueueJobInQStash(job: {
  id: string;
  run_at: Date;
}): Promise<string | null> {
  const qstash = getClient();
  const url = executeUrl();

  if (!qstash || !url || !url.startsWith('https://')) {
    console.info(
      'scheduler: QStash is not configured (needs QSTASH_TOKEN and an https BACKEND_PUBLIC_URL). ' +
        `Job ${job.id} stays pending in Postgres; run it with POST /api/proactive/jobs/${job.id}/run.`,
    );
    return null;
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const targetSeconds = Math.floor(job.run_at.getTime() / 1000);
  const notBefore = Math.min(targetSeconds, nowSeconds + MAX_HOP_SECONDS);

  try {
    const res = await qstash.publishJSON({
      url,
      body: { jobId: job.id },
      // A target in the past means "deliver now", so no delay is sent.
      ...(notBefore > nowSeconds ? { notBefore } : {}),
      retries: 2,
    });
    return res.messageId;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.warn(
      `scheduler: QStash publish FAILED for job ${job.id} (endpoint ${env.qstashUrl ?? 'default US'}, target ${url}): ${reason}`,
    );
    return null;
  }
}

// Best effort. A stale message is harmless anyway: the runner skips jobs that are not pending.
export async function cancelQStashMessage(messageId: string | null): Promise<void> {
  const qstash = getClient();
  if (!qstash || !messageId) return;
  try {
    await qstash.messages.delete(messageId);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.info(`scheduler: could not cancel QStash message ${messageId}: ${reason}`);
  }
}

export async function setQstashMessageId(jobId: string, messageId: string | null): Promise<void> {
  await pool.query(
    `UPDATE scheduled_jobs SET qstash_message_id = $2, updated_at = NOW() WHERE id = $1`,
    [jobId, messageId],
  );
}

const DUP_WINDOW_MS = 5 * 60_000;
const normLabel = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Same slot: time of day for daily jobs, weekday and time for weekly, the exact moment otherwise.
function sameSlot(a: Date, b: Date, recurrence: Recurrence): boolean {
  const diff = Math.abs(a.getTime() - b.getTime());
  if (recurrence === 'none') return diff <= DUP_WINDOW_MS;
  const period = (recurrence === 'daily' ? 1 : 7) * 86_400_000;
  const offset = diff % period;
  return Math.min(offset, period - offset) <= DUP_WINDOW_MS;
}

// A duplicate needs the same kind, recurrence and time slot, AND the same node or the same title.
// Two different reminders that merely share a time are both kept.
function isDuplicate(existing: ScheduledJobRow, input: ScheduleJobInput): boolean {
  const recurrence = input.recurrence ?? 'none';
  if (existing.recurrence !== recurrence) return false;
  if (!sameSlot(existing.run_at, input.runAt, recurrence)) return false;
  const sameNode = Boolean(input.nodeId) && existing.node_id === input.nodeId;
  return sameNode || normLabel(existing.title) === normLabel(input.title);
}

export async function scheduleJob(input: ScheduleJobInput): Promise<ScheduledJobRow> {
  const client = await pool.connect();
  const replaced: (string | null)[] = [];
  let job: ScheduledJobRow;

  try {
    await client.query('BEGIN');
    // One insert at a time per user, so two requests cannot both pass the duplicate check.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`jobs:${input.userId}`]);

    // The nightly job is protected by a unique index and is never replaced here.
    if (input.kind !== 'sleep_consolidation') {
      const same = await client.query<ScheduledJobRow>(
        `SELECT * FROM scheduled_jobs
          WHERE user_id = $1 AND kind = $2 AND status = 'pending'
          FOR UPDATE`,
        [input.userId, input.kind],
      );
      for (const old of same.rows.filter((row) => isDuplicate(row, input))) {
        await client.query(
          `UPDATE scheduled_jobs SET status = 'cancelled', updated_at = NOW() WHERE id = $1`,
          [old.id],
        );
        replaced.push(old.qstash_message_id);
        console.info(`scheduler: replacing duplicate job ${old.id} "${old.title}"`);
      }
    }

    const pending = await client.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM scheduled_jobs WHERE user_id = $1 AND status = 'pending'`,
      [input.userId],
    );
    if ((pending.rows[0]?.n ?? 0) >= MAX_PENDING_PER_USER) {
      throw new Error(`Too many pending scheduled jobs (limit ${MAX_PENDING_PER_USER})`);
    }

    const { rows } = await client.query<ScheduledJobRow>(
      `INSERT INTO scheduled_jobs
          (user_id, node_id, kind, title, instruction, run_at, recurrence, timezone)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        input.userId,
        input.nodeId ?? null,
        input.kind,
        input.title,
        input.instruction,
        input.runAt,
        input.recurrence ?? 'none',
        input.timezone ?? 'Asia/Kolkata',
      ],
    );
    job = rows[0]!;
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  // Network calls happen after the commit, so no lock waits on QStash.
  for (const messageId of replaced) await cancelQStashMessage(messageId);

  const messageId = await enqueueJobInQStash(job);
  if (messageId) {
    await setQstashMessageId(job.id, messageId);
    job.qstash_message_id = messageId;
  }
  return job;
}

// Returns false when there is no such pending or running job for this user.
export async function cancelScheduledJob(userId: string, jobId: string): Promise<boolean> {
  const { rows } = await pool.query<{ qstash_message_id: string | null }>(
    `UPDATE scheduled_jobs SET status = 'cancelled', updated_at = NOW()
      WHERE id = $1 AND user_id = $2 AND status IN ('pending', 'running')
      RETURNING qstash_message_id`,
    [jobId, userId],
  );
  const row = rows[0];
  if (!row) return false;
  await cancelQStashMessage(row.qstash_message_id);
  return true;
}

// The name the proactive controller already imports.
export const cancelJob = cancelScheduledJob;

// Cancels every live job linked to a graph node. Returns how many were cancelled.
export async function cancelJobsForNode(userId: string, nodeId: string): Promise<number> {
  const { rows } = await pool.query<{ qstash_message_id: string | null }>(
    `UPDATE scheduled_jobs SET status = 'cancelled', updated_at = NOW()
      WHERE user_id = $1 AND node_id = $2 AND status IN ('pending', 'running')
        AND kind <> 'sleep_consolidation'
      RETURNING qstash_message_id`,
    [userId, nodeId],
  );
  for (const row of rows) await cancelQStashMessage(row.qstash_message_id);
  return rows.length;
}

// The next occurrence strictly in the future. Fixed 24h / 7d steps are exact for India (no DST).
export function computeNextRunAt(currentRunAt: Date, recurrence: 'daily' | 'weekly'): Date {
  const step = (recurrence === 'daily' ? 1 : 7) * 86_400_000;
  const now = Date.now();
  let next = currentRunAt.getTime() + step;
  if (next <= now) {
    next += (Math.floor((now - next) / step) + 1) * step;
  }
  return new Date(next);
}