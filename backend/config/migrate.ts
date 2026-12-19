import { pool } from './db.js';

// Postgres has no "ADD CONSTRAINT IF NOT EXISTS", so check the catalog first.
// Only pass hardcoded values: they are inserted directly into the SQL.
function addConstraint(table: string, name: string, definition: string): string {
  return `DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = '${name}' AND conrelid = '${table}'::regclass
    ) THEN
      ALTER TABLE ${table} ADD CONSTRAINT ${name} ${definition};
    END IF;
  END $$`;
}

const statements = [
  `CREATE EXTENSION IF NOT EXISTS vector`,
  `CREATE EXTENSION IF NOT EXISTS pgcrypto`,

  `CREATE TABLE IF NOT EXISTS raw_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL,
    source TEXT NOT NULL,
    content TEXT NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS raw_events_user_created_idx
    ON raw_events (user_id, created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS graph_nodes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL,
    node_type TEXT NOT NULL CHECK (node_type IN
      ('person', 'active_thread', 'rule', 'preference', 'outcome', 'standing_order')),
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    stated_weight REAL NOT NULL DEFAULT 0.7,
    revealed_weight REAL NOT NULL DEFAULT 0.7,
    is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    trigger_condition TEXT,
    source_event_id UUID,
    source_quote TEXT,
    embedding vector(1536),
    valid_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    valid_until TIMESTAMPTZ,
    last_reinforced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS graph_nodes_user_type_valid_idx
    ON graph_nodes (user_id, node_type, valid_until)`,
  `CREATE INDEX IF NOT EXISTS graph_nodes_embedding_hnsw_idx
    ON graph_nodes USING hnsw (embedding vector_cosine_ops)`,

  `CREATE TABLE IF NOT EXISTS graph_edges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL,
    source_node_id UUID NOT NULL,
    target_node_id UUID NOT NULL,
    relation TEXT NOT NULL,
    weight REAL NOT NULL DEFAULT 1.0,
    valid_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    valid_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS graph_edges_user_source_target_idx
    ON graph_edges (user_id, source_node_id, target_node_id)`,

  `CREATE TABLE IF NOT EXISTS receipts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL,
    response_event_id UUID,
    node_id UUID,
    signal_summary TEXT NOT NULL,
    verbatim_quote TEXT,
    source_url TEXT,
    contradiction_gap REAL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS receipts_user_created_idx
    ON receipts (user_id, created_at DESC)`,

  // ---- Level 1.2 patches: safe on both new and existing databases ----

  // Bi-temporal: when Second stopped believing a row (NULL = still believed).
  `ALTER TABLE graph_nodes ADD COLUMN IF NOT EXISTS expired_at TIMESTAMPTZ`,
  `ALTER TABLE graph_edges ADD COLUMN IF NOT EXISTS expired_at TIMESTAMPTZ`,

  // Allow Second's own replies as events.
  `ALTER TABLE raw_events DROP CONSTRAINT IF EXISTS raw_events_source_check`,
  `ALTER TABLE raw_events ADD CONSTRAINT raw_events_source_check
    CHECK (source IN ('thread', 'voice', 'playwright', 'import', 'assistant'))`,

  // Targets for the composite foreign keys.
  addConstraint('raw_events', 'raw_events_id_user_key', 'UNIQUE (id, user_id)'),
  addConstraint('graph_nodes', 'graph_nodes_id_user_key', 'UNIQUE (id, user_id)'),

  // Remove the Level 1.1 single-column foreign keys.
  `ALTER TABLE graph_nodes DROP CONSTRAINT IF EXISTS graph_nodes_source_event_id_fkey`,
  `ALTER TABLE graph_edges DROP CONSTRAINT IF EXISTS graph_edges_source_node_id_fkey`,
  `ALTER TABLE graph_edges DROP CONSTRAINT IF EXISTS graph_edges_target_node_id_fkey`,
  `ALTER TABLE receipts DROP CONSTRAINT IF EXISTS receipts_response_event_id_fkey`,
  `ALTER TABLE receipts DROP CONSTRAINT IF EXISTS receipts_node_id_fkey`,

  // Tenant-safe foreign keys: a row can only point at the same user's rows.
  addConstraint(
    'graph_nodes',
    'graph_nodes_source_event_user_fkey',
    `FOREIGN KEY (source_event_id, user_id) REFERENCES raw_events (id, user_id)
      ON DELETE SET NULL (source_event_id)`,
  ),
  addConstraint(
    'graph_edges',
    'graph_edges_source_user_fkey',
    `FOREIGN KEY (source_node_id, user_id) REFERENCES graph_nodes (id, user_id)
      ON DELETE CASCADE`,
  ),
  addConstraint(
    'graph_edges',
    'graph_edges_target_user_fkey',
    `FOREIGN KEY (target_node_id, user_id) REFERENCES graph_nodes (id, user_id)
      ON DELETE CASCADE`,
  ),
  addConstraint(
    'receipts',
    'receipts_response_event_user_fkey',
    `FOREIGN KEY (response_event_id, user_id) REFERENCES raw_events (id, user_id)
      ON DELETE CASCADE`,
  ),
  addConstraint(
    'receipts',
    'receipts_node_user_fkey',
    `FOREIGN KEY (node_id, user_id) REFERENCES graph_nodes (id, user_id)
      ON DELETE SET NULL (node_id)`,
  ),

  // ---- Level 6.1: proactive scheduler ----

  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, endpoint)
  )`,
  `CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx
    ON push_subscriptions (user_id)`,

  `CREATE TABLE IF NOT EXISTS scheduled_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL,
    node_id UUID NULL,
    kind TEXT NOT NULL
      CHECK (kind IN ('standing_order', 'deadline_nudge', 'one_off', 'sleep_consolidation')),
    title TEXT NOT NULL,
    instruction TEXT NOT NULL,
    run_at TIMESTAMPTZ NOT NULL,
    recurrence TEXT NOT NULL DEFAULT 'none' CHECK (recurrence IN ('none', 'daily', 'weekly')),
    timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'running', 'completed', 'cancelled', 'failed')),
    qstash_message_id TEXT NULL,
    last_run_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  // Same tenant-safe pattern as receipts: only user_id stays, node_id is cleared.
  addConstraint(
    'scheduled_jobs',
    'scheduled_jobs_node_user_fkey',
    `FOREIGN KEY (node_id, user_id) REFERENCES graph_nodes (id, user_id)
      ON DELETE SET NULL (node_id)`,
  ),
  `CREATE INDEX IF NOT EXISTS scheduled_jobs_user_status_run_idx
    ON scheduled_jobs (user_id, status, run_at)`,

  // ---- Level 6.3: sleep consolidation ----

  // Old databases only allow three kinds. Drop whatever CHECK lists the kinds, then re-add it.
  // Existing rows all use the old kinds, so nothing is lost and the new check always passes.
  `DO $$
  DECLARE c record;
  BEGIN
    FOR c IN
      SELECT conname FROM pg_constraint
       WHERE conrelid = 'scheduled_jobs'::regclass
         AND contype = 'c'
         AND pg_get_constraintdef(oid) LIKE '%standing_order%'
    LOOP
      EXECUTE format('ALTER TABLE scheduled_jobs DROP CONSTRAINT %I', c.conname);
    END LOOP;
  END $$`,
  `ALTER TABLE scheduled_jobs ADD CONSTRAINT scheduled_jobs_kind_check
    CHECK (kind IN ('standing_order', 'deadline_nudge', 'one_off', 'sleep_consolidation'))`,

  // One live nightly job per user, even if two requests race to create it.
  `CREATE UNIQUE INDEX IF NOT EXISTS scheduled_jobs_one_sleep_per_user_idx
    ON scheduled_jobs (user_id)
    WHERE kind = 'sleep_consolidation' AND status IN ('pending', 'running')`,
];

async function migrate(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const sql of statements) {
      await client.query(sql);
    }
    await client.query('COMMIT');
    console.log(
      'Migration complete: raw_events, graph_nodes, graph_edges, receipts, push_subscriptions, scheduled_jobs',
    );
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

migrate()
  .catch((err) => {
    console.error('Migration failed:', err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());