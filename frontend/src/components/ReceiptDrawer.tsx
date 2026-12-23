import { type ReactNode, useEffect, useRef, useState } from 'react';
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
  'min-h-11 rounded-full px-3 text-[13px] font-medium text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-50';
const BADGE = 'rounded-full bg-surface-2 px-2.5 py-0.5 text-xs';
const INPUT =
  'w-full rounded-xl border border-line bg-surface-2 px-3 py-2 text-base outline-none focus:border-loki';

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
    <li className="space-y-3 p-4 text-sm">
      <p className={isNuked ? 'text-muted line-through' : ''}>{receipt.signal_summary}</p>

      <div className="flex flex-wrap gap-1.5 empty:hidden">
        {isNuked && <span className={`${BADGE} text-muted`}>Nuked</span>}
        {pinned && !isNuked && <span className={`${BADGE} text-loki`}>Pinned</span>}
        {gap !== null && !isNuked && (
          <span className={`${BADGE} tabular-nums text-danger`}>
            Contradiction (gap {gap.toFixed(2)})
          </span>
        )}
        {receipt.hops_from_seed !== null && receipt.hops_from_seed >= 1 && (
          <span className={`${BADGE} text-muted`}>{receipt.hops_from_seed}-hop</span>
        )}
      </div>

      {receipt.verbatim_quote && (
        <blockquote className="border-l-2 border-line pl-3 text-[13px] italic text-muted">
          “{receipt.verbatim_quote}”
        </blockquote>
      )}
      {receipt.source_url &&
        (href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="block break-all text-[13px] text-loki underline"
          >
            {receipt.source_url}
          </a>
        ) : (
          <span className="block break-all text-[13px] text-muted">{receipt.source_url}</span>
        ))}

      {node && !isNuked && (
        <div className="text-[13px]">
          <p className="font-semibold">{node.title}</p>
          <p className="mt-0.5 text-muted">{node.summary}</p>
          <p className="mt-1 tabular-nums text-muted">
            Said {weight(node.stated_weight)} · Did {weight(node.revealed_weight)}
          </p>
        </div>
      )}

      {nodeId && !node && !isNuked && (
        <p className="text-xs text-muted">No longer active (replaced or removed).</p>
      )}

      {node && !isNuked && !editing && (
        <div className="-ml-3 flex flex-wrap gap-1">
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
            className={`${BTN} ${confirming ? '!text-danger' : ''}`}
          >
            {busy === 'nuke' ? '…' : confirming ? 'Confirm?' : 'Nuke'}
          </button>
        </div>
      )}

      {node && !isNuked && editing && (
        <div className="space-y-2">
          <input
            className={INPUT}
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            aria-label="Title"
          />
          <textarea
            className={`${INPUT} min-h-24 resize-y`}
            value={summary}
            maxLength={2000}
            onChange={(e) => setSummary(e.target.value)}
            aria-label="Summary"
          />
          <div className="flex gap-1">
            <button
              type="button"
              className="min-h-11 rounded-full bg-loki px-4 text-[13px] font-semibold text-black disabled:opacity-50"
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
  actions,
}: {
  receipts: TurnReceipt[];
  store: NodeStore;
  /** Extra buttons shown at the right end of the footer row. */
  actions?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const contradiction = turnHasContradiction(receipts, store);
  const count = receipts.length;

  return (
    <div className="space-y-2">
      <div className="flex min-h-11 items-center gap-2">
        {count > 0 && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="inline-flex min-h-11 items-center gap-2 text-[12px] text-muted hover:text-fg"
          >
            <span className="tabular-nums">
              {count} source{count === 1 ? '' : 's'} <span aria-hidden>{open ? '▴' : '▾'}</span>
            </span>
            {contradiction && (
              <span className="inline-flex items-center gap-1 text-danger">
                <span aria-hidden className="size-1.5 rounded-full bg-danger" />
                tension
              </span>
            )}
          </button>
        )}
        <div className="-mr-3 ml-auto">{actions}</div>
      </div>

      {open && count > 0 && (
        <ul className="liquid-glass divide-y divide-line overflow-hidden rounded-2xl">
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