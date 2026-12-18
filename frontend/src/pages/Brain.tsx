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

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'pinned', label: 'Pinned' },
  { id: 'contradictions', label: 'Contradictions' },
];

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

function Stat({ value, label, alert }: { value: number; label: string; alert?: boolean }) {
  return (
    <div className="rounded-2xl border border-line bg-surface px-2 py-3">
      <p className={`text-2xl font-semibold leading-tight tabular-nums ${alert ? 'text-danger' : ''}`}>
        {value}
      </p>
      <p className={`text-[11px] ${alert ? 'text-danger' : 'text-muted'}`}>{label}</p>
    </div>
  );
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
    return <p className="animate-pulse text-center text-muted">Loading your Brain…</p>;
  }

  if (status === 'error' || !brain) {
    return (
      <section className="space-y-3 rounded-2xl border border-danger p-4">
        <p role="alert" className="text-danger">
          Could not load your Brain: {loadError ?? 'Unknown error'}
        </p>
        <button
          type="button"
          onClick={retry}
          className="min-h-11 rounded-full border border-line bg-surface px-4 text-[13px] font-medium"
        >
          Retry
        </button>
      </section>
    );
  }

  if (allNodes.length === 0) {
    return (
      <section className="space-y-2">
        <h1 className="text-3xl font-semibold">Brain</h1>
        <p className="text-muted">Your Brain is empty — dump a thought in the Thread to populate it.</p>
      </section>
    );
  }

  const total = allNodes.length;
  const pinnedCount = allNodes.filter((n) => n.is_pinned).length;
  const contradictionCount = allNodes.filter(nodeHasContradiction).length;
  const q = query.trim().toLowerCase();

  return (
    <section className="space-y-6 pb-6">
      <h1 className="text-3xl font-semibold">Brain</h1>

      <div className="grid grid-cols-3 gap-2 text-center">
        <Stat value={total} label="Memories" />
        <Stat value={pinnedCount} label="Pinned" />
        <Stat value={contradictionCount} label="Contradictions" alert={contradictionCount > 0} />
      </div>

      <div className="space-y-3">
        <div className="relative">
          <svg
            viewBox="0 0 24 24"
            className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden
          >
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-4-4" />
          </svg>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search your Brain"
            aria-label="Search your Brain"
            className="min-h-11 w-full rounded-full border border-line bg-surface pr-4 pl-10 text-base outline-none focus:border-loki"
          />
        </div>

        <div className="flex gap-1 rounded-full bg-surface-2 p-1">
          {FILTERS.map((f) => {
            const active = filter === f.id;
            const alert = f.id === 'contradictions' && contradictionCount > 0;
            return (
              <button
                key={f.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(f.id)}
                className={`min-h-11 flex-1 rounded-full text-[13px] font-medium ${
                  active ? 'bg-surface shadow-sm' : ''
                } ${alert ? 'text-danger' : active ? 'text-fg' : 'text-muted'}`}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {SECTIONS.map((section) => {
        const all = nodesOf(brain.nodes, section.type);
        const shown = all.filter((n) => matchesFilter(n, filter) && matchesQuery(n, q));
        const filtering = filter !== 'all' || q !== '';
        return (
          <div key={section.type} className="space-y-2">
            <h2 className="flex items-center gap-2 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
              {section.label}
              <span className="font-normal tabular-nums">{shown.length}</span>
            </h2>
            {shown.length === 0 ? (
              <p className="px-1 text-[13px] text-muted">
                {all.length > 0 && filtering ? 'No matches.' : section.empty}
              </p>
            ) : (
              <ul className="space-y-3">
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