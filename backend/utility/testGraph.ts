import { env } from '../config/env.js';
import type { GraphEdge } from '../models/graph.types.js';
import { type MathNode, runPersonalizedPageRank } from './graphMath.js';

const BASE = `http://localhost:${env.port}`;

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
  console.log(`  ok: ${message}`);
}

const now = new Date('2026-01-01T00:00:00Z');

function node(id: string, title: string, extra: Partial<MathNode> = {}): MathNode {
  return {
    id,
    user_id: 'u',
    node_type: 'outcome',
    title,
    summary: title,
    stated_weight: 0.7,
    revealed_weight: 0.7,
    is_pinned: false,
    is_active: true,
    trigger_condition: null,
    source_event_id: null,
    source_quote: null,
    valid_from: now,
    valid_until: null,
    expired_at: null,
    last_reinforced_at: now,
    created_at: now,
    updated_at: now,
    ...extra,
  };
}

function edge(from: string, to: string): GraphEdge {
  return {
    id: `${from}-${to}`,
    user_id: 'u',
    source_node_id: from,
    target_node_id: to,
    relation: 'caused',
    weight: 1,
    valid_from: now,
    valid_until: null,
    expired_at: null,
    created_at: now,
  };
}

function unitChecks(): void {
  console.log('1. Graph math');
  const chain = runPersonalizedPageRank(
    [
      node('A', 'Portfolio redesign'),
      node('B', 'Late nights'),
      node('C', 'Missed DBMS deadline'),
    ],
    [edge('A', 'B'), edge('B', 'C')],
    'Thinking about another portfolio redesign',
    now,
  );
  const c = chain.top.find((s) => s.node.id === 'C');
  check(c, 'C is activated with no shared keywords');
  check(c.hops_from_seed === 2, 'C is 2 hops from the seed');
  check(c.activation_score > 0, 'C has a positive score');

  const old = new Date(now.getTime() - 60 * 86_400_000);
  const aged = runPersonalizedPageRank(
    [
      node('pinned', 'x', { is_pinned: true, last_reinforced_at: old }),
      node('loose', 'x', { last_reinforced_at: old }),
    ],
    [],
    'x',
    now,
  );
  const weightOf = (id: string) => aged.top.find((s) => s.node.id === id)!.effective_weight;
  check(weightOf('pinned') === 0.7, 'pinned node does not decay');
  check(weightOf('loose') < weightOf('pinned') / 2, 'old unpinned node decays a lot');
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

interface Brain {
  nodes: { rule: { id: string; title: string }[] };
}

interface Override {
  revealed_weight: number;
  stated_weight: number;
  contradiction_gap: number;
  has_contradiction: boolean;
}

interface Thread {
  priority_order: string[];
  pushback_question: string;
  receipts: {
    signal_summary: string;
    activation_score: number | null;
    hops_from_seed: number | null;
  }[];
}

async function liveChecks(): Promise<void> {
  console.log('2. Live API');
  // This changes weights, so only run it against the local test user.
  if (env.nodeEnv !== 'development' || !env.devBypassUserId?.startsWith('user_local')) {
    throw new Error('Set NODE_ENV=development and DEV_BYPASS_USER_ID=user_local_test');
  }

  let rule = (await call<Brain>('/api/brain')).nodes.rule[0];
  if (!rule) {
    await call('/api/thread', {
      content: 'Strict rule from now on: I take no calls before 9am.',
    });
    rule = (await call<Brain>('/api/brain')).nodes.rule[0];
  }
  check(rule, 'an active rule exists');

  let result: Override | undefined;
  for (let i = 1; i <= 6 && (i <= 2 || !result?.has_contradiction); i++) {
    result = await call<Override>('/api/brain/feedback', {
      nodeId: rule.id,
      action: 'override',
      reason: 'Took an early call anyway',
    });
    console.log(
      `  override ${i}: stated ${result.stated_weight}, revealed ${result.revealed_weight.toFixed(2)}, gap ${result.contradiction_gap}`,
    );
  }
  check(result?.has_contradiction, 'has_contradiction is true');

  const reply = await call<Thread>('/api/thread', {
    content: `Planning tomorrow. I will probably break "${rule.title}" again.`,
  });
  console.log('Priorities:', reply.priority_order);
  console.log('Pushback:', reply.pushback_question);
  for (const r of reply.receipts) {
    console.log(`  ${r.signal_summary} | score ${r.activation_score} | hops ${r.hops_from_seed}`);
  }
  check(
    reply.receipts.some((r) => r.activation_score !== null),
    'a receipt carries an activation_score',
  );
}

async function main(): Promise<void> {
  unitChecks();
  await liveChecks();
  console.log('PASS: Level 2.2');
}

main().catch((err) => {
  console.error('FAIL:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});