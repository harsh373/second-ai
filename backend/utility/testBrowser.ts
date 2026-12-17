import { pool } from '../config/db.js';
import { env } from '../config/env.js';
import { BrowserWorkerError, fetchPageContext } from './browserWorker.js';

const BASE = `http://localhost:${env.port}`;

interface Node {
  id: string;
  title: string;
  summary: string;
  is_pinned: boolean;
}

interface Brain {
  nodes: Record<string, Node[]>;
}

interface Thread {
  priority_order: string[];
  pushback_question: string;
  receipts: {
    action: string;
    nodeId: string | null;
    signal_summary: string;
    source_url: string | null;
  }[];
  changes: { added: number; updated: number; superseded: number };
  web_context?: { url: string; finalUrl: string; title: string };
}

interface NodeRow {
  id: string;
  title: string;
  summary: string;
  stated_weight: string | number;
  is_pinned: boolean;
  valid_until: Date | null;
}

// Returns the status too, so we can assert on 400 responses.
async function send(path: string, body?: unknown): Promise<{ status: number; text: string }> {
  const res = await fetch(`${BASE}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(90_000),
  });
  return { status: res.status, text: await res.text() };
}

// Same as send, but throws on any non-2xx status.
async function call<T>(path: string, body?: unknown): Promise<T> {
  const { status, text } = await send(path, body);
  if (status < 200 || status >= 300) throw new Error(`${path} returned ${status}: ${text}`);
  return JSON.parse(text) as T;
}

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
  console.log(`  ok: ${message}`);
}

const allNodes = (brain: Brain) => Object.values(brain.nodes).flat();
const rules = (brain: Brain) =>
  [...(brain.nodes.rule ?? []), ...(brain.nodes.standing_order ?? [])];

async function readNode(userId: string, id: string): Promise<NodeRow | undefined> {
  const { rows } = await pool.query<NodeRow>(
    `SELECT id, title, summary, stated_weight, is_pinned, valid_until
       FROM graph_nodes WHERE id = $1 AND user_id = $2`,
    [id, userId],
  );
  return rows[0];
}

async function main(): Promise<void> {
  const user = env.devBypassUserId;
  // This script wipes the test user's graph, so refuse anything that looks real.
  if (env.nodeEnv !== 'development' || !user?.startsWith('user_local')) {
    throw new Error('Set NODE_ENV=development and DEV_BYPASS_USER_ID=user_local_test');
  }

  try {
    await send('/health');
  } catch {
    throw new Error(`Server is not reachable at ${BASE}. Start it first with: npm run dev`);
  }

  for (const node of allNodes(await call<Brain>('/api/brain'))) {
    await call('/api/brain/feedback', { nodeId: node.id, action: 'nuke' });
  }

  // ---------- Check 1: pinned-rule guard ----------
  console.log('1. Pinned-rule guard');
  await call<Thread>('/api/thread', {
    content: 'New strict rule from now on: I take no calls before 11am.',
  });
  const brain = await call<Brain>('/api/brain');
  check(rules(brain).length >= 1, 'a rule was saved');
  const rule = rules(brain)[0]!;

  await call('/api/brain/feedback', { nodeId: rule.id, action: 'pin' });
  const before = await readNode(user, rule.id);
  check(before?.is_pinned === true, 'rule is pinned in Neon');

  const breakIt = await call<Thread>('/api/thread', {
    content: "I'm probably going to break that rule today.",
  });
  console.log('  Pushback:', breakIt.pushback_question);

  const after = await readNode(user, rule.id);
  check(after, 'pinned rule row still exists');
  check(after.valid_until === null, 'pinned rule was not superseded or expired');
  check(after.title === before.title, 'pinned rule title unchanged');
  check(after.summary === before.summary, 'pinned rule summary unchanged');
  check(
    Number(after.stated_weight) === Number(before.stated_weight),
    'pinned rule stated_weight unchanged',
  );
  check(after.is_pinned === true, 'rule is still pinned');

  // ---------- Check 2: standalone Playwright + SSRF ----------
  console.log('2. Standalone Playwright and SSRF');
  const page = await fetchPageContext({ url: 'https://example.com' });
  console.log(`  title: "${page.title}", ${page.cleanText.length} chars, final: ${page.finalUrl}`);
  check(page.title.trim().length > 0, 'page title exists');
  check(page.cleanText.length > 50, 'cleanText is longer than 50 characters');

  let blocked: unknown;
  try {
    await fetchPageContext({ url: 'http://127.0.0.1:4000/health' });
  } catch (err) {
    blocked = err;
  }
  check(blocked instanceof BrowserWorkerError, 'localhost fetch was rejected');
  check(blocked.kind === 'blocked', 'rejection kind is "blocked"');

  const ssrf = await send('/api/thread', {
    content: 'Check this page.',
    url: 'http://127.0.0.1:4000/health',
  });
  check(ssrf.status === 400, 'POST /api/thread with a localhost URL returns 400');

  // ---------- Check 3: aligned web staging ----------
  console.log('3. Aligned web staging');
  const staged = await call<Thread>('/api/thread', {
    content: 'Judge this page against my rules and tell me whether it is worth my time.',
    url: 'https://example.com',
  });
  console.log('  Priorities:', staged.priority_order);
  check(staged.web_context, 'response contains web_context');
  check(staged.web_context.finalUrl.includes('example.com'), 'web_context.finalUrl is example.com');
  const webReceipt = staged.receipts.find((r) => r.source_url);
  check(webReceipt, 'a receipt has a non-null source_url');
  console.log(`  receipt: ${webReceipt.signal_summary} -> ${webReceipt.source_url}`);

  const events = await pool.query<{ n: string }>(
    `SELECT COUNT(*) AS n FROM raw_events WHERE user_id = $1 AND source = 'playwright'`,
    [user],
  );
  check(Number(events.rows[0]?.n ?? 0) >= 1, 'a playwright raw_event was saved');

  console.log('\nALL CHECKS PASSED');
}

main()
  .catch((err) => {
    console.error('\nFAILED:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());