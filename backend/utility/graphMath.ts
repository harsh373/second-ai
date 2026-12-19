// Pure graph math: no database, no network, same input gives the same output.
import type { GraphEdge, GraphNode } from '../models/graph.types.js';

export type MathNode = Omit<GraphNode, 'embedding'>;

export const GAP_THRESHOLD = 0.35;
const BASE_LAMBDA = 0.03;
const BASELINE_BOOST = 0.05;
const DAY_MS = 86_400_000;

// Level 6.2 hybrid seed scoring.
export const SEMANTIC_MIN = 0.45; // cosine below this is noise and counts as 0
const W_SEMANTIC = 0.65;
const W_LEXICAL = 0.25;
const W_RECENCY = 0.1;
const RECENCY_TAU_DAYS = 30;

export interface NodeReality {
  effective_weight: number;
  contradiction_gap: number;
  has_contradiction: boolean;
}

export interface ScoredNode extends NodeReality {
  node: MathNode;
}

export interface RankedNode extends ScoredNode {
  activation_score: number;
  is_seed: boolean;
  hops_from_seed: number | null;
  /** Raw cosine similarity to the message. Missing or null when there is no embedding. */
  semantic_sim?: number | null;
  /** Seed relevance (semantic + lexical). 0 means this node is not a seed. */
  seed_score?: number;
}

export interface PageRankResult {
  top: RankedNode[];
  edges: GraphEdge[];
  contradictions: ScoredNode[];
  standing_orders: ScoredNode[];
}

export function scoreNodeReality(node: MathNode, degree: number, now = new Date()): NodeReality {
  const days = Math.max(0, (now.getTime() - new Date(node.last_reinforced_at).getTime()) / DAY_MS);
  const lambda = node.is_pinned ? 0 : BASE_LAMBDA / (1 + 0.5 * degree);
  // Actions count, not words. Pinned nodes are the exception: the user declared them law.
  const base = node.is_pinned ? node.stated_weight : node.revealed_weight;
  // Rounded so that 0.7 - 0.35 style float noise cannot flip the flag.
  const gap = Math.round(Math.abs(node.stated_weight - node.revealed_weight) * 100) / 100;

  return {
    effective_weight: base * Math.exp(-lambda * days),
    contradiction_gap: gap,
    has_contradiction: gap >= GAP_THRESHOLD,
  };
}

const STOPWORDS = new Set(
  `a an and are as at be but by can do for from had has have he her his i im in is it its
   just me my no not now of on or our she so that the their them then there they this to
   today tomorrow up was we were will with would you your again also am about ok`.split(/\s+/),
);

function tokenize(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return new Set(
    words
      .filter((w) => !STOPWORDS.has(w))
      // Crude plural handling, so "calls" matches "call".
      .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)),
  );
}

export function runPersonalizedPageRank(
  nodes: MathNode[],
  edges: GraphEdge[],
  queryText: string,
  now = new Date(),
  options: {
    alpha?: number;
    iterations?: number;
    topK?: number;
    /** node id -> cosine similarity to the message. Only nodes that have an embedding. */
    semantic?: ReadonlyMap<string, number>;
  } = {},
): PageRankResult {
  const { alpha = 0.85, iterations = 10, topK = 10 } = options;
  const semantic = options.semantic && options.semantic.size > 0 ? options.semantic : undefined;

  const active = nodes.filter((n) => n.is_active && !n.valid_until && !n.expired_at);
  const index = new Map(active.map((n, i) => [n.id, i]));

  const liveEdges = edges.filter(
    (e) =>
      !e.valid_until &&
      !e.expired_at &&
      index.has(e.source_node_id) &&
      index.has(e.target_node_id) &&
      e.source_node_id !== e.target_node_id,
  );

  // Undirected weighted adjacency list.
  const adjacency = active.map(() => new Map<number, number>());
  for (const edge of liveEdges) {
    const a = index.get(edge.source_node_id)!;
    const b = index.get(edge.target_node_id)!;
    const w = Math.max(0, edge.weight);
    if (w === 0) continue;
    adjacency[a]!.set(b, (adjacency[a]!.get(b) ?? 0) + w);
    adjacency[b]!.set(a, (adjacency[b]!.get(a) ?? 0) + w);
  }

  const scored: ScoredNode[] = active.map((node, i) => ({
    node,
    ...scoreNodeReality(node, adjacency[i]!.size, now),
  }));

  // Step 1: seed vector.
  const query = tokenize(queryText);
  const lexical = active.map((n) => {
    const words = tokenize(`${n.title} ${n.summary} ${n.trigger_condition ?? ''}`);
    const hits = [...query].filter((w) => words.has(w)).length;
    return hits === 0 ? 0 : hits / Math.sqrt(words.size);
  });

  // relevance > 0 means "this node matches the message" (a seed).
  let relevance: number[];
  let raw: number[];

  if (!semantic) {
    // Old behaviour, unchanged: keyword overlap plus the baseline boost.
    relevance = lexical;
    raw = scored.map(({ node, effective_weight }, i) => {
      const boosted =
        node.is_pinned || node.node_type === 'active_thread' || node.node_type === 'standing_order';
      return effective_weight * (lexical[i]! + (boosted ? BASELINE_BOOST : 0));
    });
  } else {
    relevance = active.map((n, i) => {
      const lex = Math.min(1, lexical[i]!);
      const sim = semantic.get(n.id);
      // No embedding yet for this node: keywords carry the semantic share too.
      if (sim === undefined) return (W_SEMANTIC + W_LEXICAL) * lex;
      // Below the threshold counts as 0; above it, rescale to 0..1 so there is no cliff.
      const sem = sim >= SEMANTIC_MIN ? (sim - SEMANTIC_MIN) / (1 - SEMANTIC_MIN) : 0;
      return W_SEMANTIC * sem + W_LEXICAL * lex;
    });
    const anyMatch = relevance.some((v) => v > 0);

    raw = scored.map(({ node, effective_weight }, i) => {
      const boosted =
        node.is_pinned || node.node_type === 'active_thread' || node.node_type === 'standing_order';
      const days = Math.max(
        0,
        (now.getTime() - new Date(node.last_reinforced_at).getTime()) / DAY_MS,
      );
      // Recency only helps nodes that already match, so it cannot flood the seed vector.
      // If nothing matches at all, it decides on its own.
      const recency =
        relevance[i]! > 0 || !anyMatch ? W_RECENCY * Math.exp(-days / RECENCY_TAU_DAYS) : 0;
      return effective_weight * (relevance[i]! + recency + (boosted ? BASELINE_BOOST : 0));
    });
  }

  const total = raw.reduce((sum, v) => sum + v, 0);
  const p = raw.map((v) => (total > 0 ? v / total : 1 / active.length));

  // Step 2: power iterations.
  const outWeight = adjacency.map((links) => [...links.values()].reduce((s, w) => s + w, 0));
  let r = [...p];

  for (let k = 0; k < iterations; k++) {
    // Isolated nodes hand their energy back to the seed vector.
    const dangling = r.reduce((sum, v, i) => (outWeight[i] === 0 ? sum + v : sum), 0);
    const next = p.map((pi) => (1 - alpha) * pi + alpha * dangling * pi);

    adjacency.forEach((links, from) => {
      for (const [to, w] of links) {
        next[to] = next[to]! + alpha * r[from]! * (w / outWeight[from]!);
      }
    });
    r = next;
  }

  // Step 3: hops from the nearest seed (keyword or meaning match). BFS, up to 3.
  const hops: (number | null)[] = relevance.map((score) => (score > 0 ? 0 : null));
  let frontier = hops.flatMap((h, i) => (h === 0 ? [i] : []));

  for (let depth = 1; depth <= 3; depth++) {
    const next: number[] = [];
    for (const from of frontier) {
      for (const to of adjacency[from]!.keys()) {
        if (hops[to] === null) {
          hops[to] = depth;
          next.push(to);
        }
      }
    }
    frontier = next;
  }

  const top = scored
    .map((s, i) => ({
      ...s,
      activation_score: r[i]!,
      is_seed: relevance[i]! > 0,
      hops_from_seed: hops[i] ?? null,
      semantic_sim: semantic?.get(s.node.id) ?? null,
      seed_score: relevance[i]!,
    }))
    .filter((s) => s.activation_score > 0)
    .sort((a, b) => b.activation_score - a.activation_score || a.node.id.localeCompare(b.node.id))
    .slice(0, topK);

  const topIds = new Set(top.map((s) => s.node.id));

  return {
    top,
    edges: liveEdges.filter((e) => topIds.has(e.source_node_id) && topIds.has(e.target_node_id)),
    contradictions: scored
      .filter((s) => s.has_contradiction)
      .sort((a, b) => b.contradiction_gap - a.contradiction_gap),
    standing_orders: scored.filter((s) => s.node.node_type === 'standing_order'),
  };
}