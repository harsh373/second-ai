import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type Brain, type BrainNode, fetchBrain } from '../api/brain.api';
import { fetchThreadHistory, type ThreadResponse } from '../api/thread.api';
import ThreadComposer, { type ComposerHandle, type PendingSend } from '../components/ThreadComposer';
import ThreadReplyCard from '../components/ThreadReplyCard';
import { errorMessage } from '../utility/errors';
import type { NodeStore } from '../utility/nodeStore';
import {
  buildTurnsFromEvents,
  eventsWithReceipts,
  indexNodes,
  type Turn,
  turnFromResponse,
} from '../utility/threadTurns';
import type { MeState } from '../utility/useMe';

const STARTERS = ['Untangle my week', 'Find backend internships', 'Check my priorities'];

// GET /api/brain returns at most this many events. Exactly this many means older ones may exist.
const BRAIN_EVENT_CAP = 20;

type Events = Brain['events'];

// Older pages overlap the newer ones by a few events (same-millisecond ties): drop the repeats.
function mergeEvents(existing: Events, incoming: Events): Events {
  const seen = new Set(existing.map((e) => e.id));
  const fresh = incoming.filter((e) => !seen.has(e.id));
  return [...fresh, ...existing];
}

function oldestCreatedAt(events: Events): string | null {
  let oldest: string | null = null;
  for (const e of events) {
    if (oldest === null || Date.parse(e.created_at) < Date.parse(oldest)) oldest = e.created_at;
  }
  return oldest;
}

export default function Thread(_props: { me: MeState }) {
  const [history, setHistory] = useState<Events>([]);
  const [liveTurns, setLiveTurns] = useState<Turn[]>([]);
  // The message you just sent, shown instantly while the server is still working.
  const [pending, setPending] = useState<PendingSend | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [nodes, setNodes] = useState<Record<string, BrainNode>>({});
  const [gaps, setGaps] = useState<Record<string, number | null>>({});
  const [nuked, setNuked] = useState<Record<string, true>>({});

  const scrolled = useRef(false);
  const composer = useRef<ComposerHandle>(null);
  // Scroll position taken just before older turns are added, so the page does not jump.
  const anchor = useRef<{ height: number; top: number } | null>(null);

  const turns = useMemo(
    () => [...buildTurnsFromEvents(history), ...liveTurns],
    [history, liveTurns],
  );
  const hasContent = turns.length > 0 || pending !== null;

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const brain = await fetchBrain();
      setNodes(indexNodes(brain));
      setHistory(brain.events);
      setLiveTurns([]);
      setCursor(brain.events.length >= BRAIN_EVENT_CAP ? oldestCreatedAt(brain.events) : null);
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep the newest turn right above the composer. Not when older turns are prepended.
  // Also runs when a pending turn appears or is swapped for the real one.
  useEffect(() => {
    if (loading || !hasContent) return;
    const frame = requestAnimationFrame(() => {
      window.scrollTo({
        top: document.documentElement.scrollHeight,
        behavior: scrolled.current ? 'smooth' : 'auto',
      });
      scrolled.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [loading, hasContent, liveTurns.length, pending]);

  // After older turns are rendered, keep the user looking at the same turn.
  useLayoutEffect(() => {
    const a = anchor.current;
    if (!a) return;
    anchor.current = null;
    window.scrollTo({ top: a.top + (document.documentElement.scrollHeight - a.height) });
  }, [history]);

  async function loadOlder() {
    if (!cursor || loadingOlder) return;
    setLoadingOlder(true);
    setOlderError(null);
    try {
      const page = await fetchThreadHistory(cursor);
      anchor.current = {
        height: document.documentElement.scrollHeight,
        top: window.scrollY,
      };
      setHistory((prev) =>
        mergeEvents(prev, eventsWithReceipts(page.events, page.receipts)),
      );
      setCursor(page.nextCursor);
    } catch (err) {
      setOlderError(errorMessage(err));
    } finally {
      setLoadingOlder(false);
    }
  }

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
    // Same batch: the pending turn goes away and the real one appears, so no duplicate bubble.
    setPending(null);
    setLiveTurns((prev) => [...prev, turnFromResponse(response, content)]);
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

        {!loading && !loadError && cursor && (
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={() => void loadOlder()}
              disabled={loadingOlder}
              className="min-h-11 rounded-full px-4 text-[13px] font-medium text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-60"
            >
              {loadingOlder ? 'Loading…' : 'Load older'}
            </button>
            {olderError && (
              <p role="alert" className="text-[13px] text-danger">
                Could not load older turns: {olderError}
              </p>
            )}
          </div>
        )}

        {!loading && !loadError && !hasContent && (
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

        {pending && (
          <article className="space-y-5" aria-live="polite">
            <div className="flex justify-end">
              <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-surface-2 px-4 py-2.5">
                {pending.content}
              </div>
            </div>
            <div className="flex items-center gap-2 text-xs text-muted">
              <img src="/icon-192.png" alt="" className="size-4 rounded" />
              <span className="font-semibold text-fg">Second</span>
              <span className="animate-pulse text-[13px]">
                {pending.hasUrl ? 'Reading page & checking rules…' : 'Thinking…'}
              </span>
            </div>
          </article>
        )}
      </div>

      <ThreadComposer
        ref={composer}
        onPending={setPending}
        onFailed={() => setPending(null)}
        onSent={(response, content) => void handleSent(response, content)}
      />
    </section>
  );
}