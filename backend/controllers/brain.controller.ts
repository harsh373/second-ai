import type { Request, Response } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool } from '../config/db.js';
import type { GraphEdge, NodeType, RawEvent, Receipt } from '../models/graph.types.js';
import { type ActiveNode, expireEdges, NODE_COLUMNS } from '../utility/graphEngine.js';
import { scoreNodeReality } from '../utility/graphMath.js';
import { cancelJobsForNode } from '../utility/scheduler.js';

export async function getBrain(req: Request, res: Response): Promise<void> {
  const userId = req.userId!;

  const [nodes, edges, events] = await Promise.all([
    pool.query<ActiveNode>(
      `SELECT ${NODE_COLUMNS} FROM graph_nodes
        WHERE user_id = $1 AND valid_until IS NULL
        ORDER BY is_pinned DESC, last_reinforced_at DESC`,
      [userId],
    ),
    pool.query<GraphEdge>(
      `SELECT * FROM graph_edges WHERE user_id = $1 AND valid_until IS NULL`,
      [userId],
    ),
    pool.query<RawEvent>(
      `SELECT * FROM raw_events WHERE user_id = $1
        AND COALESCE(metadata->>'kind', '') <> 'mcp_work_log'
        ORDER BY created_at DESC, (source = 'assistant') DESC
        LIMIT 20`,
      [userId],
    ),
  ]);

  const receipts = await pool.query<Receipt>(
    `SELECT * FROM receipts WHERE user_id = $1 AND response_event_id = ANY($2::uuid[])`,
    [userId, events.rows.map((e) => e.id)],
  );

  const grouped: Record<NodeType, ActiveNode[]> = {
    person: [],
    active_thread: [],
    rule: [],
    preference: [],
    outcome: [],
    standing_order: [],
  };
  for (const node of nodes.rows) {
    grouped[node.node_type].push(node);
  }

  res.json({
    nodes: grouped,
    edges: edges.rows,
    events: events.rows.map((event) => ({
      ...event,
      receipts: receipts.rows.filter((r) => r.response_event_id === event.id),
    })),
  });
}

const feedbackSchema = z
  .object({
    nodeId: z.uuid(),
    action: z.enum([
      'pin',
      'unpin',
      'edit',
      'nuke',
      'toggle_active',
      'override',
      'reject_rule',
    ]),
    reason: z.string().trim().min(1).max(500).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    summary: z.string().trim().min(1).max(2000).optional(),
    trigger_condition: z.string().trim().min(1).max(500).optional(),
  })
  .refine(
    (b) =>
      b.action !== 'edit' ||
      b.title !== undefined ||
      b.summary !== undefined ||
      b.trigger_condition !== undefined,
    { message: 'edit needs title, summary or trigger_condition' },
  );

// Fixed SQL only: user input is always passed as parameters.
const updates = {
  pin: 'is_pinned = TRUE, stated_weight = 1.0',
  unpin: 'is_pinned = FALSE',
  edit: `title = COALESCE($3, title), summary = COALESCE($4, summary),
    trigger_condition = COALESCE($5, trigger_condition)`,
  nuke: 'valid_until = NOW(), expired_at = NOW()',
  toggle_active: 'is_active = NOT is_active',
  // Actions speak: only revealed_weight drops, stated_weight stays.
  override: 'revealed_weight = GREATEST(0, LEAST(1, revealed_weight - 0.25))',
  reject_rule: 'revealed_weight = GREATEST(0, LEAST(1, revealed_weight - 0.25))',
};

// Keeps a record of each override, with a receipt pointing at the node.
async function logOverride(
  client: PoolClient,
  userId: string,
  node: ActiveNode,
  reason: string | undefined,
) {
  const signal = `Overrode: "${node.title}"`;
  const event = await client.query<{ id: string }>(
    `INSERT INTO raw_events (user_id, source, content, metadata)
     VALUES ($1, 'thread', $2, $3) RETURNING id`,
    [
      userId,
      reason ? `${signal}. Reason: ${reason}` : signal,
      JSON.stringify({ kind: 'override', node_id: node.id }),
    ],
  );
  const { contradiction_gap, has_contradiction } = scoreNodeReality(node, 0);
  await client.query(
    `INSERT INTO receipts (user_id, response_event_id, node_id, signal_summary,
        verbatim_quote, contradiction_gap)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      userId,
      event.rows[0]!.id,
      node.id,
      signal,
      reason ?? null,
      has_contradiction ? contradiction_gap : null,
    ],
  );
}

export async function postFeedback(req: Request, res: Response): Promise<void> {
  const body = feedbackSchema.safeParse(req.body);

  if (!body.success) {
    res.status(400).json({ error: z.prettifyError(body.error) });
    return;
  }

  const userId = req.userId!;
  const { nodeId, action, title, summary, trigger_condition, reason } = body.data;
  const isOverride = action === 'override' || action === 'reject_rule';
  const params: (string | null)[] = [nodeId, userId];
  if (action === 'edit') {
    params.push(title ?? null, summary ?? null, trigger_condition ?? null);
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const { rows } = await client.query<ActiveNode>(
      `UPDATE graph_nodes SET ${updates[action]}, updated_at = NOW()
        WHERE id = $1 AND user_id = $2 AND valid_until IS NULL
        RETURNING ${NODE_COLUMNS}`,
      params,
    );
    const node = rows[0];

    if (node && action === 'nuke') {
      await expireEdges(client, userId, nodeId);
    }
    if (node && isOverride) {
      await logOverride(client, userId, node, reason);
    }
    await client.query('COMMIT');

    // Nuked or switched off: its reminders must stop. The runner checks again before firing.
    if (node && (action === 'nuke' || (action === 'toggle_active' && !node.is_active))) {
      await cancelJobsForNode(userId, nodeId).catch((err: unknown) => {
        const why = err instanceof Error ? err.message : String(err);
        console.warn(`brain: could not cancel jobs for node ${nodeId}: ${why}`);
      });
    }

    if (!node) {
      res.status(404).json({ error: 'Node not found' });
      return;
    }
    if (action === 'nuke') {
      res.json({ nuked: true, nodeId });
      return;
    }
    if (isOverride) {
      const { contradiction_gap, has_contradiction } = scoreNodeReality(node, 0);
      res.json({ ...node, contradiction_gap, has_contradiction });
      return;
    }
    res.json(node);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}