import type { Request, Response } from 'express';
import { Receiver } from '@upstash/qstash';
import { z } from 'zod';
import { pool } from '../config/db.js';
import { env } from '../config/env.js';
import { executeScheduledJob } from '../utility/proactiveRunner.js';
import { cancelJob, executeUrl } from '../utility/scheduler.js';
import { ensureNightlySleepJob, runSleepConsolidationForUser } from '../utility/sleepConsolidation.js';

const receiver =
  env.qstashCurrentSigningKey && env.qstashNextSigningKey
    ? new Receiver({
        currentSigningKey: env.qstashCurrentSigningKey,
        nextSigningKey: env.qstashNextSigningKey,
      })
    : null;

const webhookBody = z.object({ jobId: z.uuid() });
const idParam = z.uuid();

// Called by QStash only. No Clerk: the signature is the proof.
export async function executeWebhook(req: Request, res: Response): Promise<void> {
  const url = executeUrl();
  if (!receiver || !url) {
    res.status(503).json({ error: 'QStash signing keys or BACKEND_PUBLIC_URL are not configured' });
    return;
  }

  // This route is mounted with express.text, so the body is the exact raw string QStash signed.
  const rawBody = typeof req.body === 'string' ? req.body : '';
  const signature = req.get('upstash-signature');
  if (!signature || !rawBody) {
    res.status(401).json({ error: 'Missing signature' });
    return;
  }

  let valid = false;
  try {
    valid = await receiver.verify({ signature, body: rawBody, url });
  } catch {
    valid = false;
  }
  if (!valid) {
    res.status(401).json({ error: 'Invalid signature' });
    return;
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    res.status(400).json({ error: 'Body is not valid JSON' });
    return;
  }
  const body = webhookBody.safeParse(payload);
  if (!body.success) {
    res.status(400).json({ error: z.prettifyError(body.error) });
    return;
  }

  // The whole job must finish before we answer: Vercel freezes the function after the response.
  const result = await executeScheduledJob(body.data.jobId);
  // 503 makes QStash retry a temporary failure.
  res.status(result.status === 'retry' ? 503 : 200).json(result);
}

export async function listJobs(req: Request, res: Response): Promise<void> {
  const { rows } = await pool.query(
    `SELECT id, node_id, kind, title, instruction, run_at, recurrence, timezone, status,
            last_run_at, created_at
       FROM scheduled_jobs
      WHERE user_id = $1
        AND (status IN ('pending', 'running') OR updated_at > NOW() - INTERVAL '7 days')
      ORDER BY (status IN ('pending', 'running')) DESC, run_at DESC
      LIMIT 50`,
    [req.userId!],
  );
  res.json({ jobs: rows });
}

export async function deleteJob(req: Request, res: Response): Promise<void> {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: 'Invalid job id' });
    return;
  }
  const cancelled = await cancelJob(req.userId!, id.data);
  if (!cancelled) {
    res.status(404).json({ error: 'No pending job with that id' });
    return;
  }
  res.json({ cancelled: true, jobId: id.data });
}

// Runs a job right now, ignoring its schedule. For testing and "do it now".
export async function runJobNow(req: Request, res: Response): Promise<void> {
  const id = idParam.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: 'Invalid job id' });
    return;
  }

  const owned = await pool.query(`SELECT 1 FROM scheduled_jobs WHERE id = $1 AND user_id = $2`, [
    id.data,
    req.userId!,
  ]);
  if (owned.rowCount === 0) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }

  const result = await executeScheduledJob(id.data, { force: true });
  if (result.status === 'retry' || result.status === 'failed') {
    res.status(502).json({ error: 'The AI request failed. Check the backend log.', ...result });
    return;
  }
  res.json(result);
}

// Level 6.3: runs one overnight consolidation pass right now (force: true skips the idle gate).
// Writes the quiet log card if something changed. Never sends a push notification.
export async function runSleepNow(req: Request, res: Response): Promise<void> {
  const userId = req.userId!;
  try {
    const result = await runSleepConsolidationForUser(userId, { force: true });
    await ensureNightlySleepJob(userId).catch((err: unknown) => {
      const reason = err instanceof Error ? err.message : String(err);
      console.warn(`sleep: could not enroll the nightly job: ${reason}`);
    });
    res.json(result);
  } catch (err) {
    console.error('sleep: manual run failed', err);
    res.status(502).json({ error: 'The consolidation run failed. Check the backend log.' });
  }
}