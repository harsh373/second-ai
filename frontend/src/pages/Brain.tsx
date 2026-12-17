import { useEffect, useMemo, useState } from 'react';
import { type BrainEdge, type BrainNode, fetchBrain, type NodeType } from '../api/brain.api';
import BrainNodeCard from '../components/BrainNodeCard';
import { errorMessage } from '../utility/errors';
import { nodeHasContradiction } from '../utility/nodeGap';
import type { MeState } from '../utility/useMe';

type NodeMap = Record<NodeType, BrainNode[]>;
type Filter = 'all' | 'pinned' | 'contradictions';

interface BrainState {
  nodes: NodeMap;
  edges: BrainEdge[];
}

const SECTIONS: { type: NodeType; label: string; empty: string }[] = [
  { type: 'rule', label: 'Rules', empty: 'No rules yet.' },
  { type: 'active_thread', label: 'Active Threads', empty: 'No active threads yet.' },
  { type: 'standing_order', label: 'Standing Orders', empty: 'No standing orders yet.' },
  { type: 'person', label: 'People', empty: 'No people yet.' },
  { type: 'preference', label: 'Preferences', empty: 'No preferences yet.' },
  { type: 'outcome', label: 'Outcomes', empty: 'No outcomes yet.' },
];

const PILL = 'rounded-full border px-3 py-1 text-xs font-medium';

function nodesOf(nodes: NodeMap, type: NodeType): BrainNode[] {
  return nodes[type] ?? [];
}

function matchesQuery(node: BrainNode, q: string): boolean {
  if (!q) return true;
  return [node.title, node.summary, node.source_quote ?? '', node.trigger_condition ?? '']
    .join('\n')
    .toLowerCase()
    .includes(q);
}

function matchesFilter(node: BrainNode, filter: Filter): boolean {
  if (filter === 'pinned') return node.is_pinned;
  if (filter === 'contradictions') return nodeHasContradiction(node);
  return true;
}

export default function Brain(_props: { me?: MeState }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [brain, setBrain] = useState<BrainState | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  useEffect(() => {
    let cancelled = false;
    fetchBrain()
      .then((data) => {
        if (cancelled) return;
        setBrain({ nodes: data.nodes, edges: data.edges });
        setStatus('ready');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(errorMessage(err));
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  function retry() {
    setStatus('loading');
    setLoadError(null);
    setAttempt((n) => n + 1);
  }

  function patchNode(updated: BrainNode) {
    setBrain((prev) => {
      if (!prev) return prev;
      const type = updated.node_type;
      return {
        ...prev,
        nodes: {
          ...prev.nodes,
          [type]: nodesOf(prev.nodes, type).map((n) =>
            n.id === updated.id ? { ...n, ...updated } : n,
          ),
        },
      };
    });
  }

  function removeNode(nodeId: string) {
    setBrain((prev) => {
      if (!prev) return prev;
      const nodes = { ...prev.nodes };
      for (const section of SECTIONS) {
        nodes[section.type] = nodesOf(prev.nodes, section.type).filter((n) => n.id !== nodeId);
      }
      return {
        nodes,
        edges: prev.edges.filter((e) => e.source_node_id !== nodeId && e.target_node_id !== nodeId),
      };
    });
  }

  const allNodes = useMemo(
    () => (brain ? SECTIONS.flatMap((s) => nodesOf(brain.nodes, s.type)) : []),
    [brain],
  );
  const nodesById = useMemo(() => {
    const map: Record<string, BrainNode> = {};
    for (const n of allNodes) map[n.id] = n;
    return map;
  }, [allNodes]);

  if (status === 'loading') {
    return <p className="text-sm text-muted">Loading your Brain…</p>;
  }

  if (status === 'error' || !brain) {
    return (
      <section className="space-y-3">
        <p role="alert" className="text-sm text-danger">
          Could not load your Brain: {loadError ?? 'Unknown error'}
        </p>
        <button
          type="button"
          onClick={retry}
          className="rounded-md border border-line px-3 py-1.5 text-sm font-medium hover:bg-loki-tint"
        >
          Retry
        </button>
      </section>
    );
  }

  if (allNodes.length === 0) {
    return (
      <section className="space-y-2">
        <h1 className="text-lg font-semibold">The Brain</h1>
        <p className="text-sm text-muted">
          Your Brain is empty — dump a thought in The Thread to populate it
        </p>
      </section>
    );
  }

  const total = allNodes.length;
  const pinnedCount = allNodes.filter((n) => n.is_pinned).length;
  const contradictionCount = allNodes.filter(nodeHasContradiction).length;
  const q = query.trim().toLowerCase();

  return (
    <section className="space-y-5 pb-4">
      <h1 className="text-lg font-semibold">The Brain</h1>

      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg border border-line bg-surface px-2 py-2">
          <p className="text-lg font-semibold">{total}</p>
          <p className="text-xs text-muted">Memories</p>
        </div>
        <div className="rounded-lg border border-line bg-surface px-2 py-2">
          <p className="text-lg font-semibold">{pinnedCount}</p>
          <p className="text-xs text-muted">Pinned</p>
        </div>
        <div className="rounded-lg border border-line bg-surface px-2 py-2">
          <p className={`text-lg font-semibold ${contradictionCount > 0 ? 'text-danger' : ''}`}>
            {contradictionCount}
          </p>
          <p className={`text-xs ${contradictionCount > 0 ? 'text-danger' : 'text-muted'}`}>
            Contradictions
          </p>
        </div>
      </div>

      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search your Brain"
        aria-label="Search your Brain"
        className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-loki"
      />

      <div className="flex flex-wrap gap-2">
        {(['all', 'pinned', 'contradictions'] as const).map((f) => {
          const active = filter === f;
          const alert = f === 'contradictions' && contradictionCount > 0;
          const label = f === 'all' ? 'All' : f === 'pinned' ? 'Pinned' : 'Contradictions';
          let tone = 'border-line text-muted hover:text-fg';
          if (alert) tone = 'border-danger text-danger';
          if (active) tone = alert ? 'border-danger bg-loki-tint text-danger' : 'border-loki bg-loki-tint text-fg';
          return (
            <button
              key={f}
              type="button"
              aria-pressed={active}
              onClick={() => setFilter(f)}
              className={`${PILL} ${tone}`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {SECTIONS.map((section) => {
        const all = nodesOf(brain.nodes, section.type);
        const shown = all.filter((n) => matchesFilter(n, filter) && matchesQuery(n, q));
        const filtering = filter !== 'all' || q !== '';
        return (
          <div key={section.type} className="space-y-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              {section.label}
              <span className="rounded-full border border-line px-2 py-0.5 text-xs font-normal text-muted">
                {shown.length}
              </span>
            </h2>
            {shown.length === 0 ? (
              <p className="text-xs text-muted">
                {all.length > 0 && filtering ? 'No matches.' : section.empty}
              </p>
            ) : (
              <ul className="space-y-2">
                {shown.map((node) => (
                  <BrainNodeCard
                    key={node.id}
                    node={node}
                    nodesById={nodesById}
                    edges={brain.edges}
                    onPatch={patchNode}
                    onRemove={removeNode}
                  />
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}