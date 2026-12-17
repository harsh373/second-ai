import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type BrainNode, fetchBrain } from '../api/brain.api';
import type { ThreadResponse } from '../api/thread.api';
import ThreadComposer from '../components/ThreadComposer';
import ThreadReplyCard from '../components/ThreadReplyCard';
import { errorMessage } from '../utility/errors';
import type { NodeStore } from '../utility/nodeStore';
import { buildTurns, indexNodes, type Turn, turnFromResponse } from '../utility/threadTurns';
import type { MeState } from '../utility/useMe';

export default function Thread(_props: { me: MeState }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [nodes, setNodes] = useState<Record<string, BrainNode>>({});
  const [gaps, setGaps] = useState<Record<string, number | null>>({});
  const [nuked, setNuked] = useState<Record<string, true>>({});

  const scrolled = useRef(false);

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
      <div className="flex-1 space-y-8 pb-6">
        {loading && <p className="text-sm text-muted">Loading your thread…</p>}

        {loadError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-md border border-danger px-3 py-2 text-xs text-danger"
          >
            <span>Could not load your thread: {loadError}</span>
            <button
              type="button"
              onClick={() => void load()}
              className="shrink-0 rounded-md border border-danger px-2 py-1"
            >
              Retry
            </button>
          </div>
        )}

        {syncError && (
          <p role="alert" className="rounded-md border border-danger px-3 py-2 text-xs text-danger">
            {syncError}
          </p>
        )}

        {!loading && !loadError && turns.length === 0 && (
          <div className="py-16 text-center">
            <h1 className="text-xl font-semibold leading-snug">
              Dump everything messing with your head this week—projects, people, decisions.
            </h1>
            <p className="mt-3 text-sm text-muted">
              Paste a URL too if you want Second to check a page against your rules.
            </p>
          </div>
        )}

        {turns.map((turn) => (
          <ThreadReplyCard key={turn.key} turn={turn} store={store} />
        ))}
      </div>

      <ThreadComposer onSent={(response, content) => void handleSent(response, content)} />
    </section>
  );
}