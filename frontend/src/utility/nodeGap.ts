import type { BrainNode } from '../api/brain.api';
import { CONTRADICTION_GAP } from './nodeStore';

export function formatWeight(value: number | string): string {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(2) : '?';
}

export function nodeGap(node: BrainNode): number {
  const gap = Math.abs(Number(node.stated_weight) - Number(node.revealed_weight));
  return Number.isFinite(gap) ? gap : 0;
}

export function nodeHasContradiction(node: BrainNode): boolean {
  return nodeGap(node) >= CONTRADICTION_GAP - 1e-9;
}

export function weightsDiffer(node: BrainNode): boolean {
  return nodeGap(node) > 1e-9;
}