import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type BrainNode, fetchBrain } from '../api/brain.api';
import type { ThreadResponse } from '../api/thread.api';
import ThreadComposer, { type ComposerHandle } from '../components/ThreadComposer';
import ThreadReplyCard from '../components/ThreadReplyCard';
import { errorMessage } from '../utility/errors';
import type { NodeStore } from '../utility/nodeStore';
import { buildTurns, indexNodes, type Turn, turnFromResponse } from '../utility/threadTurns';
import type { MeState } from '../utility/useMe';

const STARTERS = ['Untangle my week', 'Find backend internships', 'Check my priorities'];

export default function Thread(_props: { me: MeState }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [nodes, setNodes] = useState<Record<string, BrainNode>>({});
  const [gaps, setGaps] = useState<Record<string, number | null>>({});
  const [nuked, setNuked] = useState<Record<string, true>>({});

  const scrolled = useRef(false);
  const composer = useRef<ComposerHandle>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const brain = await fetchBrain();
      setNodes(indexNodes(brain));
      setTurns(buildTurns(brain));
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep the newest turn right above the composer.
  useEffect(() => {
    if (loading || turns.length === 0) return;
    const frame = requestAnimationFrame(() => {
      window.scrollTo({
        top: document.documentElement.scrollHeight,
        behavior: scrolled.current ? 'smooth' : 'auto',
      });
      scrolled.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [turns.length, loading]);

  const store: NodeStore = useMemo(
    () => ({
      nodes,
      gaps,
      nuked,
      patchNode: (node) => setNodes((prev) => ({ ...prev, [node.id]: node })),
      setGap: (nodeId, gap) => setGaps((prev) => ({ ...prev, [nodeId]: gap })),
      markNuked: (nodeId) => setNuked((prev) => ({ ...prev, [nodeId]: true })),
    }),
    [nodes, gaps, nuked],
  );

  async function handleSent(response: ThreadResponse, content: string) {
    setTurns((prev) => [...prev, turnFromResponse(response, content)]);
    setSyncError(null);
    try {
      // New receipts may point at new nodes. Refresh so their controls work.
      setNodes(indexNodes(await fetchBrain()));
    } catch (err) {
      setSyncError(`Could not refresh your brain: ${errorMessage(err)}`);
    }
  }

  return (
    <section className="flex flex-1 flex-col">
      <div className="flex-1 space-y-10 pb-6">
        {loading && <p className="animate-pulse text-center text-muted">Loading your thread…</p>}

        {loadError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-2xl border border-danger px-4 py-2 text-[13px] text-danger"
          >
            <span>Could not load your thread: {loadError}</span>
            <button
              type="button"
              onClick={() => void load()}
              className="min-h-11 shrink-0 rounded-full border border-danger px-4"
            >
              Retry
            </button>
          </div>
        )}

        {syncError && (
          <p role="alert" className="rounded-2xl border border-danger px-4 py-2 text-[13px] text-danger">
            {syncError}
          </p>
        )}

        {!loading && !loadError && turns.length === 0 && (
          <div className="flex flex-col items-center py-12 text-center">
            <div className="relative">
              <div aria-hidden className="absolute -inset-4 rounded-full bg-loki opacity-25 blur-2xl" />
              <img src="/icon-192.png" alt="" className="relative size-14 rounded-2xl" />
            </div>
            <h1 className="mt-6 text-2xl font-semibold leading-tight">What's on your mind this week?</h1>
            <p className="mt-2 max-w-sm text-muted">
              Dump projects, people and decisions. Add a URL to check a page against your rules.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              {STARTERS.map((starter) => (
                <button
                  key={starter}
                  type="button"
                  onClick={() => composer.current?.prefill(starter)}
                  className="min-h-11 rounded-full border border-line bg-surface px-4 text-[13px] font-medium hover:bg-surface-2"
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((turn) => (
          <ThreadReplyCard key={turn.key} turn={turn} store={store} />
        ))}
      </div>

      <ThreadComposer
        ref={composer}
        onSent={(response, content) => void handleSent(response, content)}
      />
    </section>
  );
}