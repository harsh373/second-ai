import { env } from '../config/env.js';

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
  receipts: { action: string; nodeId: string; signal_summary: string; replaced?: { nodeId: string } }[];
  changes: { added: number; updated: number; superseded: number };
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(90_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path} returned ${res.status}: ${text}`);
  return JSON.parse(text) as T;
}

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
  console.log(`  ok: ${message}`);
}

const allNodes = (brain: Brain) => Object.values(brain.nodes).flat();
const rules = (brain: Brain) =>
  [...(brain.nodes.rule ?? []), ...(brain.nodes.standing_order ?? [])];

async function main(): Promise<void> {
  const user = env.devBypassUserId;
  // This script wipes the test user's graph, so refuse anything that looks real.
  if (env.nodeEnv !== 'development' || !user?.startsWith('user_local')) {
    throw new Error('Set NODE_ENV=development and DEV_BYPASS_USER_ID=user_local_test');
  }

  for (const node of allNodes(await call<Brain>('/api/brain'))) {
    await call('/api/brain/feedback', { nodeId: node.id, action: 'nuke' });
  }

  console.log('1. First brain dump');
  const first = await call<Thread>('/api/thread', {
    content:
      "New strict rule from now on: I take no calls before 11am. My active project is building Second's save loop, due this Sunday.",
  });
  console.log(first.receipts.map((r) => r.signal_summary));
  const before = await call<Brain>('/api/brain');
  check(rules(before).length === 1, 'one rule saved');
  check(allNodes(before).length >= 2, 'rule and project saved');
  const oldRule = rules(before)[0]!;

  console.log('2. Contradicting brain dump');
  const second = await call<Thread>('/api/thread', {
    content:
      'Scrap my no calls before 11am rule. From now on I take calls starting at 9am.',
  });
  console.log(second.receipts.map((r) => r.signal_summary));
  console.log('Pushback:', second.pushback_question);
  const after = await call<Brain>('/api/brain');
  check(second.changes.superseded >= 1, 'a node was superseded');
  check(
    second.receipts.some((r) => r.replaced?.nodeId === oldRule.id),
    'the old rule is the one replaced',
  );
  check(!allNodes(after).some((n) => n.id === oldRule.id), 'old rule is no longer active');
  check(rules(after).length === 1, 'exactly one active rule (not duplicated)');

  console.log('3. Pin and nuke');
  const pinned = rules(after)[0]!;
  const victim = allNodes(after).find((n) => n.id !== pinned.id);
  check(victim, 'a second node exists to nuke');
  await call('/api/brain/feedback', { nodeId: pinned.id, action: 'pin' });
  await call('/api/brain/feedback', { nodeId: victim.id, action: 'nuke' });
  const final = allNodes(await call<Brain>('/api/brain'));
  check(final.find((n) => n.id === pinned.id)?.is_pinned === true, 'rule is pinned');
  check(!final.some((n) => n.id === victim.id), 'nuked node is gone');

  console.log('PASS: Level 2.1');
}

main().catch((err) => {
  console.error('FAIL:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});