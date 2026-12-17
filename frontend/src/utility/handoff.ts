import { effectiveGap, isContradiction, type NodeStore } from './nodeStore';
import type { Turn } from './threadTurns';

export function buildHandoff(turn: Turn, store: NodeStore): string {
  const lines: string[] = [
    'CONTEXT FROM SECOND (my personal AI chief of staff). Use it as background for this conversation.',
  ];

  if (turn.reply) {
    lines.push('', "SECOND'S ANSWER:", turn.reply);
  }

  if (turn.priorities.length > 0) {
    lines.push(
      '',
      'MY PRIORITIES RIGHT NOW (in order):',
      ...turn.priorities.slice(0, 5).map((p, i) => `${i + 1}. ${p}`),
    );
  }

  if (turn.pushback) {
    lines.push('', 'THE QUESTION I NEED TO ANSWER:', turn.pushback);
  }

  const receipts = turn.receipts.filter((r) => !(r.nodeId && store.nuked[r.nodeId]));
  if (receipts.length > 0) {
    lines.push('', 'ACTIVE SIGNALS (what Second saved or used, with my own words or the source):');
    for (const r of receipts) {
      const parts = [`- ${r.signal_summary}`];
      if (r.verbatim_quote) parts.push(`my words: "${r.verbatim_quote}"`);
      if (r.source_url) parts.push(`source: ${r.source_url}`);
      const gap = effectiveGap(r, store);
      if (isContradiction(gap)) parts.push(`say-vs-do gap: ${gap.toFixed(2)}`);
      lines.push(parts.join(' | '));
    }
  }

  return lines.join('\n');
}