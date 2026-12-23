import type { BrainEdge, BrainNode, NodeType } from '../api/brain.api';

export const TYPE_LABEL: Record<NodeType, string> = {
  rule: 'Rule',
  active_thread: 'Active Thread',
  standing_order: 'Standing Order',
  person: 'Person',
  preference: 'Preference',
  outcome: 'Outcome',
};

export interface NodeLink {
  key: string;
  otherId: string;
  text: string;
}

export function linksFor(
  node: BrainNode,
  edges: BrainEdge[],
  nodesById: Record<string, BrainNode>,
): NodeLink[] {
  const links: NodeLink[] = [];
  for (const edge of edges) {
    const out = edge.source_node_id === node.id;
    if (!out && edge.target_node_id !== node.id) continue;
    const other = nodesById[out ? edge.target_node_id : edge.source_node_id];
    if (!other) continue;
    const relation = edge.relation.replace(/_/g, ' ');
    links.push({
      key: edge.id,
      otherId: other.id,
      text: out ? `${relation} → ${other.title}` : `← ${other.title} ${relation} this`,
    });
  }
  return links;
}

export interface Point {
  x: number;
  y: number;
}

// Survives tab and view switches, so stars stay where you last saw them.
const cache = new Map<string, Point>();

// Same ids and edges in, same picture out: no randomness anywhere.
export function layoutGraph(ids: string[], edges: BrainEdge[]): Map<string, Point> {
  if (ids.every((id) => cache.has(id))) return cache;

  const sorted = [...ids].sort();
  const index = new Map(sorted.map((id, i) => [id, i]));
  const pts = sorted.map((_, i) => {
    const r = 40 * Math.sqrt(i + 0.5);
    const a = i * 2.39996;
    return { x: r * Math.cos(a), y: r * Math.sin(a), vx: 0, vy: 0 };
  });
  const springs: [number, number][] = [];
  for (const e of edges) {
    const a = index.get(e.source_node_id);
    const b = index.get(e.target_node_id);
    if (a !== undefined && b !== undefined && a !== b) springs.push([a, b]);
  }

  const steps = pts.length > 300 ? 120 : 300;
  for (let step = 0; step < steps; step++) {
    const heat = 1 - step / steps;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!;
      for (let j = i + 1; j < pts.length; j++) {
        const q = pts[j]!;
        const dx = p.x - q.x;
        const dy = p.y - q.y;
        const d2 = Math.max(dx * dx + dy * dy, 100);
        const f = 2600 / d2;
        const d = Math.sqrt(d2);
        p.vx += (dx / d) * f;
        p.vy += (dy / d) * f;
        q.vx -= (dx / d) * f;
        q.vy -= (dy / d) * f;
      }
      // Phones are tall, so pull harder sideways than vertically.
      p.vx -= p.x * 0.012;
      p.vy -= p.y * 0.008;
    }
    for (const [a, b] of springs) {
      const p = pts[a]!;
      const q = pts[b]!;
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      const f = (d - 90) * 0.03;
      p.vx += (dx / d) * f;
      p.vy += (dy / d) * f;
      q.vx -= (dx / d) * f;
      q.vy -= (dy / d) * f;
    }
    for (const p of pts) {
      const speed = Math.hypot(p.vx, p.vy);
      const max = 30 * heat + 1;
      const scale = speed > max ? max / speed : 1;
      p.x += p.vx * scale;
      p.y += p.vy * scale;
      p.vx *= 0.6;
      p.vy *= 0.6;
    }
  }

  // Final pass: push apart any stars that still touch.
  for (let pass = 0; pass < 40; pass++) {
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const p = pts[i]!;
        const q = pts[j]!;
        const dx = q.x - p.x || 0.1;
        const dy = q.y - p.y;
        const d = Math.hypot(dx, dy);
        if (d >= 44) continue;
        const push = (44 - d) / 2;
        p.x -= (dx / d) * push;
        p.y -= (dy / d) * push;
        q.x += (dx / d) * push;
        q.y += (dy / d) * push;
      }
    }
  }

  cache.clear();
  sorted.forEach((id, i) => cache.set(id, { x: pts[i]!.x, y: pts[i]!.y }));
  return cache;
}