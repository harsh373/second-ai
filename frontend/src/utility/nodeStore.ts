import type { BrainNode } from '../api/brain.api';
import type { TurnReceipt } from './threadTurns';

export const CONTRADICTION_GAP = 0.35;

export interface NodeStore {
  nodes: Record<string, BrainNode>;
  /** Gaps returned by Override. A null value means "no contradiction any more". */
  gaps: Record<string, number | null>;
  nuked: Record<string, true>;
  patchNode: (node: BrainNode) => void;
  setGap: (nodeId: string, gap: number | null) => void;
  markNuked: (nodeId: string) => void;
}

export function effectiveGap(receipt: TurnReceipt, store: NodeStore): number | null {
  if (receipt.nodeId && receipt.nodeId in store.gaps) return store.gaps[receipt.nodeId] ?? null;
  return receipt.contradiction_gap;
}

export function isContradiction(gap: number | null): gap is number {
  return gap !== null && gap >= CONTRADICTION_GAP;
}

export function turnHasContradiction(receipts: TurnReceipt[], store: NodeStore): boolean {
  return receipts.some(
    (r) => !(r.nodeId && store.nuked[r.nodeId]) && isContradiction(effectiveGap(r, store)),
  );
}