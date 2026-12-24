import type { Request, Response } from 'express';
import { z } from 'zod';
import { pool } from '../config/db.js';
import type { RawEvent, Receipt } from '../models/graph.types.js';
import { BrowserWorkerError, fetchPageContext, type PageContext } from '../utility/browserWorker.js';
import { DeepSeekError } from '../utility/deepseekClient.js';
import { runSaveLoop } from '../utility/graphEngine.js';
import { ensureNightlySleepJob } from '../utility/sleepConsolidation.js';

const bodySchema = z.object({
  content: z.string().trim().min(1).max(10_000),
  source: z.enum(['thread', 'voice', 'import']).default('thread'),
  url: z.url().max(2048).optional(),
});

export async function postThread(req: Request, res: Response): Promise<void> {
  const body = bodySchema.safeParse(req.body);

  if (!body.success) {
    res.status(400).json({ error: z.prettifyError(body.error) });
    return;
  }

  let web: PageContext | undefined;
  if (body.data.url) {
    try {
      web = await fetchPageContext({ url: body.data.url });
    } catch (err) {
      if (err instanceof BrowserWorkerError) {
        console.error(`web fetch ${err.kind}: ${err.message}`);
        res.status(err.kind === 'fetch' ? 502 : 400).json({ error: err.message });
        return;
      }
      throw err;
    }
  }

  try {
    const result = await runSaveLoop(req.userId!, body.data.content, body.data.source, web);

    // Level 6.3: make sure this user has a nightly job. Awaited, because Vercel can freeze the
    // function right after the response. Normally this costs nothing (per-process cache).
    // A failure here is logged and never touches the reply.
    await ensureNightlySleepJob(req.userId!).catch((err: unknown) => {
      const reason = err instanceof Error ? err.message : String(err);
      console.warn(`sleep: could not enroll the nightly job: ${reason}`);
    });

    res.json(result);
  } catch (err) {
    if (err instanceof DeepSeekError) {
      console.error(err.message);
      res.status(502).json({ error: 'The AI request failed. Nothing was saved.' });
      return;
    }
    throw err;
  }
}

const historyQuery = z.object({
  before: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});

// Older Thread events, newest-first in SQL, then reversed so the client gets oldest-to-newest.
// A user event and its reply share the same created_at (one transaction), so the cursor is
// inclusive by 1 ms: a page boundary can never split a pair. The client drops the duplicates.
export async function getThreadHistory(req: Request, res: Response): Promise<void> {
  const query = historyQuery.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: z.prettifyError(query.error) });
    return;
  }

  const userId = req.userId!;
  const { before, limit } = query.data;

  const { rows } = await pool.query<RawEvent>(
    `SELECT id, user_id, source,
            CASE WHEN source = 'playwright' THEN '' ELSE content END AS content,
            metadata, created_at
       FROM raw_events
      WHERE user_id = $1
        AND COALESCE(metadata->>'kind', '') <> 'mcp_work_log'
        AND ($2::timestamptz IS NULL OR created_at <= $2::timestamptz + INTERVAL '1 millisecond')
      ORDER BY created_at DESC, (source = 'assistant') DESC, id DESC
      LIMIT $3`,
    [userId, before ?? null, limit + 1],
  );

  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const oldest = page[page.length - 1];
  const nextCursor = hasMore && oldest ? new Date(oldest.created_at).toISOString() : null;

  const receipts = await pool.query<Receipt>(
    `SELECT * FROM receipts WHERE user_id = $1 AND response_event_id = ANY($2::uuid[])`,
    [userId, page.map((e) => e.id)],
  );

  res.json({ events: [...page].reverse(), receipts: receipts.rows, nextCursor });
}