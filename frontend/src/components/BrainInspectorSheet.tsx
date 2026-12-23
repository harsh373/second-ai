import { type CSSProperties, useEffect } from 'react';
import type { BrainEdge, BrainNode } from '../api/brain.api';
import { linksFor, TYPE_LABEL } from '../utility/brainGraph';
import { weightsDiffer } from '../utility/nodeGap';
import { NodeBadges, NodeControls, WeightMeter } from './BrainNodeParts';

interface Props {
  node: BrainNode;
  nodesById: Record<string, BrainNode>;
  edges: BrainEdge[];
  topInset: number;
  onSelect: (id: string | null) => void;
  onPatch: (node: BrainNode) => void;
  onRemove: (nodeId: string) => void;
}

export default function BrainInspectorSheet({
  node,
  nodesById,
  edges,
  topInset,
  onSelect,
  onPatch,
  onRemove,
}: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onSelect(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSelect]);

  const links = linksFor(node, edges, nodesById);

  return (
    <aside
      aria-label="Star details"
      style={{ '--sheet-top': `${topInset}px` } as CSSProperties}
      className="liquid-glass fixed inset-x-2 bottom-[calc(var(--nav-h)+0.5rem)] z-30 max-h-[50dvh] overflow-y-auto overscroll-contain rounded-3xl p-4 text-sm transition-all duration-200 ease-out starting:translate-y-6 starting:opacity-0 md:top-[var(--sheet-top)] md:right-4 md:bottom-4 md:left-auto md:max-h-none md:w-[360px]"
    >
      {/* Keyed by node, so a half-typed edit never carries over to another star. */}
      <div key={node.id} className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              {TYPE_LABEL[node.node_type]}
            </p>
            <h2 className="break-words text-lg font-semibold leading-snug">{node.title}</h2>
          </div>
          <button
            type="button"
            onClick={() => onSelect(null)}
            aria-label="Close"
            className="-mt-2 -mr-2 grid size-11 shrink-0 place-items-center rounded-full text-xl text-muted hover:text-fg"
          >
            ×
          </button>
        </div>

        <NodeBadges node={node} />

        <p className="break-words text-muted">{node.summary}</p>

        {node.node_type === 'standing_order' && node.trigger_condition && (
          <p className="break-words text-[13px]">
            <span className="font-semibold">Trigger:</span> {node.trigger_condition}
          </p>
        )}

        {node.source_quote && (
          <blockquote className="border-l-2 border-line pl-3 text-[13px] italic text-muted">
            “{node.source_quote}”
          </blockquote>
        )}

        {(node.node_type === 'rule' || weightsDiffer(node)) && <WeightMeter node={node} />}

        {links.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {links.map((link) => (
              <button
                key={link.key}
                type="button"
                onClick={() => onSelect(link.otherId)}
                className="liquid-bubble min-h-11 max-w-full rounded-full px-3 text-left text-[13px] break-words"
              >
                {link.text}
              </button>
            ))}
          </div>
        )}

        <NodeControls node={node} onPatch={onPatch} onRemove={onRemove} />
      </div>
    </aside>
  );
}