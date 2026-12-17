import { useEffect, useRef, useState } from 'react';
import { type NodePayload, sendNodeFeedback } from '../api/brain.api';
import { safeHref } from '../utility/browser';
import { errorMessage } from '../utility/errors';
import {
  effectiveGap,
  isContradiction,
  type NodeStore,
  turnHasContradiction,
} from '../utility/nodeStore';
import type { TurnReceipt } from '../utility/threadTurns';

const BTN =
  'rounded-md border border-line px-2.5 py-1 text-xs font-medium hover:bg-loki-tint disabled:opacity-50';
const BADGE = 'rounded-full border px-2 py-0.5 text-xs';
const INPUT =
  'w-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm outline-none focus:border-loki';

function weight(value: number | string): string {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(2) : '?';
}

function ReceiptCard({ receipt, store }: { receipt: TurnReceipt; store: NodeStore }) {
  const nodeId = receipt.nodeId;
  const node = nodeId ? store.nodes[nodeId] : undefined;
  const isNuked = nodeId ? store.nuked[nodeId] === true : false;
  const gap = effectiveGap(receipt, store);
  const pinned = node ? node.is_pinned : (receipt.pinned ?? false);
  const href = safeHref(receipt.source_url);

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [confirming, setConfirming] = useState(false);
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(confirmTimer.current), []);

  async function run(label: string, work: () => Promise<void>) {
    setBusy(label);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function togglePin() {
    if (!node) return;
    void run('pin', async () => {
      const updated = await sendNodeFeedback({
        nodeId: node.id,
        action: node.is_pinned ? 'unpin' : 'pin',
      });
      store.patchNode(updated);
    });
  }

  function override() {
    if (!node) return;
    void run('override', async () => {
      const result = await sendNodeFeedback({ nodeId: node.id, action: 'override' });
      store.patchNode(result);
      const next = Number(result.contradiction_gap);
      store.setGap(node.id, result.has_contradiction && Number.isFinite(next) ? next : null);
    });
  }

  function startEdit() {
    if (!node) return;
    setTitle(node.title);
    setSummary(node.summary);
    setError(null);
    setEditing(true);
  }

  function saveEdit() {
    if (!node) return;
    const nextTitle = title.trim();
    const nextSummary = summary.trim();
    if (!nextTitle || !nextSummary) {
      setError('Title and summary cannot be empty.');
      return;
    }
    const payload: NodePayload = { nodeId: node.id, action: 'edit' };
    if (nextTitle !== node.title) payload.title = nextTitle;
    if (nextSummary !== node.summary) payload.summary = nextSummary;
    if (payload.title === undefined && payload.summary === undefined) {
      setEditing(false);
      return;
    }
    void run('edit', async () => {
      const updated = await sendNodeFeedback(payload);
      store.patchNode(updated);
      setEditing(false);
    });
  }

  function nuke() {
    if (!node) return;
    if (!confirming) {
      setConfirming(true);
      clearTimeout(confirmTimer.current);
      confirmTimer.current = setTimeout(() => setConfirming(false), 3000);
      return;
    }
    clearTimeout(confirmTimer.current);
    setConfirming(false);
    void run('nuke', async () => {
      await sendNodeFeedback({ nodeId: node.id, action: 'nuke' });
      store.markNuked(node.id);
    });
  }

  return (
    <li className="space-y-2 rounded-lg border border-line bg-bg p-3 text-sm">
      <p className={isNuked ? 'text-muted line-through' : ''}>{receipt.signal_summary}</p>

      <div className="flex flex-wrap gap-1.5">
        {isNuked && <span className={`${BADGE} border-line text-muted`}>Nuked</span>}
        {pinned && !isNuked && <span className={`${BADGE} border-loki text-fg`}>Pinned</span>}
        {gap !== null && !isNuked && (
          <span className={`${BADGE} border-danger text-danger`}>
            Contradiction (gap {gap.toFixed(2)})
          </span>
        )}
        {receipt.hops_from_seed !== null && receipt.hops_from_seed >= 1 && (
          <span className={`${BADGE} border-line text-muted`}>{receipt.hops_from_seed}-hop</span>
        )}
      </div>

      {receipt.verbatim_quote && (
        <blockquote className="border-l-2 border-line pl-3 text-xs italic text-muted">
          “{receipt.verbatim_quote}”
        </blockquote>
      )}
      {receipt.source_url &&
        (href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="block break-all text-xs text-loki underline"
          >
            {receipt.source_url}
          </a>
        ) : (
          <span className="block break-all text-xs text-muted">{receipt.source_url}</span>
        ))}

      {node && !isNuked && (
        <div className="rounded-md bg-surface px-3 py-2 text-xs">
          <p className="font-semibold">{node.title}</p>
          <p className="mt-0.5 text-muted">{node.summary}</p>
          <p className="mt-1 text-muted">
            Said {weight(node.stated_weight)} · Did {weight(node.revealed_weight)}
          </p>
        </div>
      )}

      {nodeId && !node && !isNuked && (
        <p className="text-xs text-muted">No longer active (replaced or removed).</p>
      )}

      {node && !isNuked && !editing && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          <button type="button" className={BTN} disabled={busy !== null} onClick={togglePin}>
            {busy === 'pin' ? '…' : node.is_pinned ? 'Unpin' : 'Pin'}
          </button>
          <button type="button" className={BTN} disabled={busy !== null} onClick={startEdit}>
            Edit
          </button>
          <button type="button" className={BTN} disabled={busy !== null} onClick={override}>
            {busy === 'override' ? '…' : 'Override'}
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={nuke}
            className={`${BTN} ${confirming ? 'border-danger text-danger' : ''}`}
          >
            {busy === 'nuke' ? '…' : confirming ? 'Confirm?' : 'Nuke'}
          </button>
        </div>
      )}

      {node && !isNuked && editing && (
        <div className="space-y-2 pt-1">
          <input
            className={INPUT}
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            aria-label="Title"
          />
          <textarea
            className={`${INPUT} min-h-20 resize-y`}
            value={summary}
            maxLength={2000}
            onChange={(e) => setSummary(e.target.value)}
            aria-label="Summary"
          />
          <div className="flex gap-1.5">
            <button
              type="button"
              className={`${BTN} border-loki`}
              disabled={busy !== null}
              onClick={saveEdit}
            >
              {busy === 'edit' ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              className={BTN}
              disabled={busy !== null}
              onClick={() => {
                setEditing(false);
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </li>
  );
}

export default function ReceiptDrawer({
  receipts,
  store,
}: {
  receipts: TurnReceipt[];
  store: NodeStore;
}) {
  const [open, setOpen] = useState(false);
  if (receipts.length === 0) return null;

  const contradiction = turnHasContradiction(receipts, store);
  const count = receipts.length;

  return (
    <div className="space-y-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1 text-xs hover:bg-loki-tint"
      >
        <span>
          {count} Receipt{count === 1 ? '' : 's'}
        </span>
        {contradiction && (
          <span className="rounded-full border border-danger px-1.5 text-danger">Contradiction</span>
        )}
        <span aria-hidden className="text-muted">
          {open ? '▴' : '▾'}
        </span>
      </button>

      {open && (
        <ul className="space-y-2">
          {receipts.map((r) => (
            <ReceiptCard key={r.id} receipt={r} store={store} />
          ))}
        </ul>
      )}
    </div>
  );
}

// Kept so a contradiction check outside this file can reuse the same rule.
export { isContradiction };