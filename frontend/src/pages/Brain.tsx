import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { type BrainEdge, type BrainNode, fetchBrain, type NodeType } from '../api/brain.api';
import BrainInspectorSheet from '../components/BrainInspectorSheet';
import BrainNodeCard from '../components/BrainNodeCard';
import BrainStarCanvas from '../components/BrainStarCanvas';
import { errorMessage } from '../utility/errors';
import { nodeHasContradiction } from '../utility/nodeGap';
import type { MeState } from '../utility/useMe';

type NodeMap = Record<NodeType, BrainNode[]>;
type Filter = 'all' | 'tensions' | 'pinned' | 'threads' | 'people' | 'rules' | 'orders';
type View = 'graph' | 'list';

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

const FILTERS: { id: Filter; label: string; test: (n: BrainNode) => boolean }[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'tensions', label: 'Tensions', test: nodeHasContradiction },
  { id: 'pinned', label: 'Pinned', test: (n) => n.is_pinned },
  { id: 'threads', label: 'Threads', test: (n) => n.node_type === 'active_thread' },
  { id: 'people', label: 'People', test: (n) => n.node_type === 'person' },
  { id: 'rules', label: 'Rules', test: (n) => n.node_type === 'rule' },
  { id: 'orders', label: 'Orders', test: (n) => n.node_type === 'standing_order' },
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

export default function Brain(_props: { me?: MeState }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [brain, setBrain] = useState<BrainState | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<View>('graph');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [menuOpen, setMenuOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [controls, setControls] = useState<HTMLDivElement | null>(null);
  const [topInset, setTopInset] = useState(180);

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

  // The canvas needs to know how much of the top is covered.
  useLayoutEffect(() => {
    if (!controls) return;
    const measure = () => setTopInset(controls.getBoundingClientRect().bottom + 8);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(controls);
    return () => observer.disconnect();
  }, [controls]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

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
    setSelectedId((current) => (current === nodeId ? null : current));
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
  // Only links with both ends on screen.
  const edges = useMemo(
    () =>
      (brain?.edges ?? []).filter(
        (e) => nodesById[e.source_node_id] && nodesById[e.target_node_id],
      ),
    [brain, nodesById],
  );

  const q = query.trim().toLowerCase();
  const filtering = filter !== 'all' || q !== '';
  const matched = useMemo(() => {
    if (!filtering) return null;
    const test = FILTERS.find((f) => f.id === filter)!.test;
    return new Set(allNodes.filter((n) => test(n) && matchesQuery(n, q)).map((n) => n.id));
  }, [allNodes, filter, q, filtering]);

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
          className="liquid-bubble min-h-11 rounded-full px-4 text-[13px] font-medium"
        >
          Retry
        </button>
      </section>
    );
  }

  const tensions = allNodes.filter(nodeHasContradiction).length;
  const selected = selectedId ? nodesById[selectedId] : undefined;
  const graph = view === 'graph';

  const activeLabel = FILTERS.find((f) => f.id === filter)!.label;

  function chooseFilter(next: Filter) {
    setSelectedId(null);
    setFilter(next);
    setMenuOpen(false);
  }

  return (
    <section className="flex flex-1 flex-col">
      <h1 className="sr-only">Brain</h1>

      {graph && (
        <BrainStarCanvas
          nodes={allNodes}
          edges={edges}
          matched={matched}
          selectedId={selected ? selected.id : null}
          onSelect={setSelectedId}
          topInset={topInset}
        />
      )}

      {/* In graph view this floats; gaps between controls stay draggable. */}
      <div
        ref={setControls}
        className={
          graph
            ? 'pointer-events-none fixed inset-x-0 top-[calc(3.5rem+env(safe-area-inset-top)+0.5rem)] z-10 mx-auto max-w-2xl space-y-2 px-4'
            : 'space-y-2 pb-2'
        }
      >
        <div className="flex items-center gap-2">
          <div className="liquid-bar pointer-events-auto flex shrink-0 rounded-full p-0.5">
            {(['graph', 'list'] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => {
                  setSelectedId(null);
                  setView(v);
                }}
                className={`min-h-10 rounded-full px-3.5 text-[13px] font-medium capitalize ${
                  view === v ? 'bg-loki-tint text-fg' : 'text-muted'
                }`}
              >
                {v}
              </button>
            ))}
          </div>

          {searching ? (
            <div className="liquid-bar pointer-events-auto flex min-w-0 flex-1 items-center rounded-full pl-4 focus-within:border-loki">
              <input
                autoFocus
                type="text"
                value={query}
                onChange={(e) => {
                  setSelectedId(null);
                  setQuery(e.target.value);
                }}
                placeholder="Search your Brain"
                aria-label="Search your Brain"
                className="min-w-0 flex-1 bg-transparent py-2 text-base outline-none"
              />
              <button
                type="button"
                aria-label="Close search"
                onClick={() => {
                  setQuery('');
                  setSearching(false);
                }}
                className="grid size-11 shrink-0 place-items-center text-xl text-muted"
              >
                ×
              </button>
            </div>
          ) : (
            <p className="min-w-0 flex-1 truncate text-center text-[12px] tabular-nums text-muted">
              {filter !== 'all' ? (
                <button
                  type="button"
                  onClick={() => chooseFilter('all')}
                  aria-label={`Clear ${activeLabel} filter`}
                  className="pointer-events-auto min-h-11 text-fg"
                >
                  {activeLabel} ×
                </button>
              ) : (
                <>
                  {allNodes.length} star{allNodes.length === 1 ? '' : 's'} ·{' '}
                  <button
                    type="button"
                    onClick={() => chooseFilter('tensions')}
                    className={`pointer-events-auto min-h-11 ${tensions > 0 ? 'text-danger' : ''}`}
                  >
                    {tensions} tension{tensions === 1 ? '' : 's'}
                  </button>
                </>
              )}
            </p>
          )}

          <div className="pointer-events-auto relative shrink-0">
            <button
              type="button"
              aria-label={`Filter: ${activeLabel}`}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
              className={`liquid-bar relative grid size-11 place-items-center rounded-full ${
                filter !== 'all' ? '!border-loki text-loki' : ''
              }`}
            >
              <svg
                viewBox="0 0 24 24"
                className="size-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden
              >
                <path d="M4 6h16M7 12h10M10 18h4" />
              </svg>
              {tensions > 0 && (
                <span aria-hidden className="absolute top-2 right-2 size-1.5 rounded-full bg-danger" />
              )}
            </button>

            {menuOpen && (
              <>
                {/* Invisible layer: a tap anywhere else closes the menu. */}
                <div aria-hidden className="fixed inset-0" onClick={() => setMenuOpen(false)} />
                <ul className="liquid-glass absolute top-full right-0 mt-2 w-44 rounded-2xl p-1">
                  {FILTERS.map((f) => (
                    <li key={f.id}>
                      <button
                        type="button"
                        aria-pressed={filter === f.id}
                        onClick={() => chooseFilter(f.id)}
                        className={`flex min-h-10 w-full items-center gap-2 rounded-xl px-3 text-[13px] font-medium hover:bg-surface-2 ${
                          filter === f.id ? 'text-fg' : 'text-muted'
                        }`}
                      >
                        {f.label}
                        {f.id === 'tensions' && tensions > 0 && (
                          <span className="tabular-nums text-danger">{tensions}</span>
                        )}
                        {filter === f.id && (
                          <span aria-hidden className="ml-auto text-loki">
                            ✓
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>

          {!searching && (
            <button
              type="button"
              aria-label="Search"
              onClick={() => setSearching(true)}
              className="liquid-bar pointer-events-auto grid size-11 shrink-0 place-items-center rounded-full"
            >
              <svg
                viewBox="0 0 24 24"
                className="size-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden
              >
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-4-4" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {graph && allNodes.length === 0 && (
        <p className="pointer-events-none fixed inset-x-8 top-1/2 text-center text-muted">
          Your Brain is quiet — dump a thought in The Thread to light your first stars.
        </p>
      )}

      {graph && allNodes.length > 0 && matched?.size === 0 && (
        <p
          role="status"
          className="pointer-events-none fixed inset-x-8 bottom-[calc(var(--nav-h)+5rem)] text-center text-[13px] text-muted"
        >
          No matching stars.
        </p>
      )}

      {graph && selected && (
        <BrainInspectorSheet
          node={selected}
          nodesById={nodesById}
          edges={edges}
          topInset={topInset}
          onSelect={setSelectedId}
          onPatch={patchNode}
          onRemove={removeNode}
        />
      )}

      {!graph && (
        <div className="space-y-6 pb-6">
          {allNodes.length === 0 && (
            <p className="py-8 text-center text-muted">
              Your Brain is quiet — dump a thought in The Thread to light your first stars.
            </p>
          )}
          {allNodes.length > 0 && matched?.size === 0 && (
            <p className="py-8 text-center text-muted">No matches.</p>
          )}
          {allNodes.length > 0 &&
            SECTIONS.map((section) => {
              const shown = nodesOf(brain.nodes, section.type).filter(
                (n) => !matched || matched.has(n.id),
              );
              if (filtering && shown.length === 0) return null;
              return (
                <div key={section.type}>
                  <h2 className="flex items-center gap-2 pt-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    {section.label}
                    <span className="font-normal tabular-nums">{shown.length}</span>
                  </h2>
                  {shown.length === 0 ? (
                    <p className="pt-1 text-[13px] text-muted">{section.empty}</p>
                  ) : (
                    <ul className="divide-y divide-line">
                      {shown.map((node) => (
                        <BrainNodeCard
                          key={node.id}
                          node={node}
                          nodesById={nodesById}
                          edges={edges}
                          onPatch={patchNode}
                          onRemove={removeNode}
                        />
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
        </div>
      )}
    </section>
  );
}