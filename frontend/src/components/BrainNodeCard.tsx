import { useEffect, useRef, useState } from 'react';
import {
  type BrainEdge,
  type BrainNode,
  type NodePayload,
  sendNodeFeedback,
} from '../api/brain.api';
import { errorMessage } from '../utility/errors';
import { formatWeight, nodeGap, nodeHasContradiction, weightsDiffer } from '../utility/nodeGap';

const BTN =
  'min-h-11 rounded-full px-3 text-[13px] font-medium text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-50';
const BADGE = 'rounded-full bg-surface-2 px-2.5 py-0.5 text-xs';
const INPUT =
  'w-full rounded-xl border border-line bg-surface-2 px-3 py-2 text-base outline-none focus:border-loki';

interface Props {
  node: BrainNode;
  nodesById: Record<string, BrainNode>;
  edges: BrainEdge[];
  onPatch: (node: BrainNode) => void;
  onRemove: (nodeId: string) => void;
}

function relationText(relation: string): string {
  return relation.replace(/_/g, ' ');
}

function WeightBar({ label, value, fill }: { label: string; value: number | string; fill: string }) {
  const n = Number(value);
  const percent = Number.isFinite(n) ? Math.min(Math.max(n, 0), 1) * 100 : 0;
  return (
    <div className="flex items-center gap-3 text-xs">
      <span className="w-7 text-muted">{label}</span>
      <span aria-hidden className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
        <span className={`block h-full rounded-full ${fill}`} style={{ width: `${percent}%` }} />
      </span>
      <span className="w-8 text-right tabular-nums">{formatWeight(value)}</span>
    </div>
  );
}

export default function BrainNodeCard({ node, nodesById, edges, onPatch, onRemove }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [trigger, setTrigger] = useState('');
  const [confirming, setConfirming] = useState(false);
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(confirmTimer.current), []);

  const isRule = node.node_type === 'rule';
  const isOrder = node.node_type === 'standing_order';
  const contradiction = nodeHasContradiction(node);
  const showWeights = isRule || weightsDiffer(node);
  const faded = node.is_active ? '' : 'opacity-60';

  // Links: only edges whose other end is a node we are currently showing.
  const links: { key: string; text: string }[] = [];
  for (const edge of edges) {
    if (edge.source_node_id === node.id) {
      const other = nodesById[edge.target_node_id];
      if (other) {
        links.push({ key: edge.id, text: `${relationText(edge.relation)} → ${other.title}` });
      }
    } else if (edge.target_node_id === node.id) {
      const other = nodesById[edge.source_node_id];
      if (other) {
        links.push({
          key: edge.id,
          text: `← ${other.title} ${relationText(edge.relation)} this`,
        });
      }
    }
  }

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
    void run('pin', async () => {
      const updated = await sendNodeFeedback({
        nodeId: node.id,
        action: node.is_pinned ? 'unpin' : 'pin',
      });
      onPatch(updated);
    });
  }

  function toggleActive() {
    void run('toggle', async () => {
      const updated = await sendNodeFeedback({ nodeId: node.id, action: 'toggle_active' });
      onPatch(updated);
    });
  }

  function override() {
    void run('override', async () => {
      const result = await sendNodeFeedback({ nodeId: node.id, action: 'override' });
      onPatch(result);
    });
  }

  function startEdit() {
    setTitle(node.title);
    setSummary(node.summary);
    setTrigger(node.trigger_condition ?? '');
    setError(null);
    setEditing(true);
  }

  function saveEdit() {
    const nextTitle = title.trim();
    const nextSummary = summary.trim();
    const nextTrigger = trigger.trim();
    if (!nextTitle || !nextSummary) {
      setError('Title and summary cannot be empty.');
      return;
    }
    if (isOrder && !nextTrigger) {
      setError('A standing order needs a trigger.');
      return;
    }
    const payload: NodePayload = { nodeId: node.id, action: 'edit' };
    if (nextTitle !== node.title) payload.title = nextTitle;
    if (nextSummary !== node.summary) payload.summary = nextSummary;
    if (isOrder && nextTrigger !== (node.trigger_condition ?? '')) {
      payload.trigger_condition = nextTrigger;
    }
    if (
      payload.title === undefined &&
      payload.summary === undefined &&
      payload.trigger_condition === undefined
    ) {
      setEditing(false);
      return;
    }
    void run('edit', async () => {
      const updated = await sendNodeFeedback(payload);
      onPatch(updated);
      setEditing(false);
    });
  }

  function nuke() {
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
      onRemove(node.id);
    });
  }

  return (
    <li className="space-y-3 rounded-2xl border border-line bg-surface p-4 text-sm">
      <div className="flex items-start justify-between gap-3">
        <p className={`min-w-0 break-words text-[15px] font-semibold ${faded}`}>{node.title}</p>
        {isOrder && (
          <button
            type="button"
            role="switch"
            aria-checked={node.is_active}
            aria-label="Standing order on or off"
            disabled={busy !== null}
            onClick={toggleActive}
            className="-my-2 grid h-11 shrink-0 place-items-center rounded-full disabled:opacity-50"
          >
            <span
              className={`flex h-[31px] w-[51px] rounded-full p-0.5 transition-colors ${
                node.is_active ? 'bg-loki' : 'bg-surface-2 ring-1 ring-line ring-inset'
              }`}
            >
              <span
                className={`size-[27px] rounded-full bg-white shadow transition-transform ${
                  node.is_active ? 'translate-x-5' : ''
                }`}
              />
            </span>
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5 empty:hidden">
        {node.is_pinned && <span className={`${BADGE} text-loki`}>Pinned</span>}
        {!node.is_active && <span className={`${BADGE} text-muted`}>Paused</span>}
        {contradiction && (
          <span className={`${BADGE} tabular-nums text-danger`}>
            Contradiction (gap {nodeGap(node).toFixed(2)})
          </span>
        )}
      </div>

      <div className={`space-y-3 ${faded}`}>
        <p className="break-words text-muted">{node.summary}</p>

        {isOrder && node.trigger_condition && (
          <p className="text-[13px]">
            <span className="font-semibold">Trigger:</span> {node.trigger_condition}
          </p>
        )}

        {node.source_quote && (
          <blockquote className="border-l-2 border-line pl-3 text-[13px] italic text-muted">
            “{node.source_quote}”
          </blockquote>
        )}

        {showWeights && (
          <div className="space-y-1">
            <WeightBar label="Said" value={node.stated_weight} fill="bg-muted" />
            <WeightBar
              label="Did"
              value={node.revealed_weight}
              fill={contradiction ? 'bg-danger' : 'bg-loki'}
            />
          </div>
        )}

        {links.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {links.map((l) => (
              <span key={l.key} className={`${BADGE} break-words text-muted`}>
                {l.text}
              </span>
            ))}
          </div>
        )}
      </div>

      {!editing && (
        <div className="flex flex-wrap gap-1 border-t border-line pt-2">
          <button type="button" className={BTN} disabled={busy !== null} onClick={togglePin}>
            {busy === 'pin' ? '…' : node.is_pinned ? 'Unpin' : 'Pin'}
          </button>
          <button type="button" className={BTN} disabled={busy !== null} onClick={startEdit}>
            Edit
          </button>
          {isRule && (
            <button type="button" className={BTN} disabled={busy !== null} onClick={override}>
              {busy === 'override' ? '…' : 'Override'}
            </button>
          )}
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

      {editing && (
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
          {isOrder && (
            <input
              className={INPUT}
              value={trigger}
              onChange={(e) => setTrigger(e.target.value)}
              aria-label="Trigger condition"
              placeholder="Trigger condition"
            />
          )}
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