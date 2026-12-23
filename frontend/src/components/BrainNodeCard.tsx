import type { BrainEdge, BrainNode } from '../api/brain.api';
import { linksFor } from '../utility/brainGraph';
import { weightsDiffer } from '../utility/nodeGap';
import { NodeBadges, NodeControls, WeightMeter } from './BrainNodeParts';

interface Props {
  node: BrainNode;
  nodesById: Record<string, BrainNode>;
  edges: BrainEdge[];
  onPatch: (node: BrainNode) => void;
  onRemove: (nodeId: string) => void;
}

export default function BrainNodeCard({ node, nodesById, edges, onPatch, onRemove }: Props) {
  const faded = node.is_active ? '' : 'opacity-60';
  const links = linksFor(node, edges, nodesById);

  return (
    <li className="space-y-2 py-4 text-sm">
      <p className={`break-words text-[15px] font-semibold ${faded}`}>{node.title}</p>
      <NodeBadges node={node} />

      <div className={`space-y-2 ${faded}`}>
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
          <ul className="text-xs text-muted">
            {links.map((link) => (
              <li key={link.key} className="break-words">
                {link.text}
              </li>
            ))}
          </ul>
        )}
      </div>

      <NodeControls node={node} onPatch={onPatch} onRemove={onRemove} />
    </li>
  );
}