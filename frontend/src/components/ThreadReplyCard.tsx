import { useEffect, useRef, useState } from 'react';
import { copyText, safeHref } from '../utility/browser';
import { buildHandoff } from '../utility/handoff';
import { type NodeStore, turnHasContradiction } from '../utility/nodeStore';
import type { Turn } from '../utility/threadTurns';
import ReceiptDrawer from './ReceiptDrawer';

const EYEBROW = 'text-[11px] font-semibold uppercase tracking-wider text-muted';

function researchLabel(research: NonNullable<Turn['research']>): string {
  const pages = research.pages_read.length;
  if (pages > 0) return `read ${pages} ${pages === 1 ? 'page' : 'pages'}`;
  const searches = research.queries.length;
  return `${searches} ${searches === 1 ? 'search' : 'searches'}`;
}

export default function ThreadReplyCard({ turn, store }: { turn: Turn; store: NodeStore }) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  async function handoff() {
    const ok = await copyText(buildHandoff(turn, store));
    setCopy(ok ? 'copied' : 'failed');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopy('idle'), 1500);
  }

  const contradiction = turnHasContradiction(turn.receipts, store);
  const webHref = turn.web ? safeHref(turn.web.url) : null;
  const when = new Date(turn.createdAt).toLocaleString([], {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const copyButton = (
    <div className="flex items-center">
      <span role="status" className={copy === 'idle' ? 'sr-only' : 'text-[12px] text-muted'}>
        {copy === 'copied' ? 'Copied' : copy === 'failed' ? 'Copy failed' : ''}
      </span>
      <button
        type="button"
        onClick={() => void handoff()}
        aria-label="Copy handoff"
        title="Copy handoff"
        className="grid size-11 place-items-center rounded-full text-muted hover:text-fg"
      >
        <svg
          viewBox="0 0 24 24"
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          {copy === 'copied' ? (
            <path d="M20 6 9 17l-5-5" />
          ) : (
            <>
              <rect x="9" y="9" width="12" height="12" rx="2.5" />
              <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
            </>
          )}
        </svg>
      </button>
    </div>
  );

  // Level 6.3 / 7.1: the quiet overnight log. Compact, no priorities, no question.
  if (turn.sleep) {
    const sleep = turn.sleep;
    const chips = (['merged', 'linked', 'pruned', 'synthesized'] as const)
      .filter((key) => sleep[key] > 0)
      .map((key) => `${sleep[key]} ${key}`);
    if (sleep.work_synced > 0) chips.unshift(`${sleep.work_synced} work logged`);
    const title = sleep.digest
      ? ['Overnight Sync', ...sleep.sources].join(' · ')
      : 'Overnight Sleep Log';

    return (
      <article className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span className={EYEBROW}>{title}</span>
          <span className="tabular-nums">{when}</span>
        </div>

        {sleep.digest && (
          <p className="whitespace-pre-wrap break-words leading-relaxed">{sleep.digest}</p>
        )}

        {turn.reply && (
          <p
            className={`whitespace-pre-wrap break-words text-[14px] leading-relaxed ${sleep.digest ? 'text-muted' : ''}`}
          >
            {turn.reply}
          </p>
        )}

        {chips.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {chips.map((chip) => (
              <li
                key={chip}
                className="liquid-bubble rounded-full px-2.5 py-1 text-[12px] font-medium tabular-nums text-muted"
              >
                {chip}
              </li>
            ))}
          </ul>
        )}

        <ReceiptDrawer receipts={turn.receipts} store={store} actions={copyButton} />
      </article>
    );
  }

  return (
    <article className="space-y-5">
      {turn.userText && (
        <div className="flex justify-end">
          <div className="liquid-bubble max-w-[85%] whitespace-pre-wrap break-words rounded-3xl rounded-br-lg px-4 py-2.5">
            {turn.userText}
          </div>
        </div>
      )}

      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <img src="/icon-192.png" alt="" className="size-4 rounded" />
          <span className="font-semibold text-fg">Second</span>
          {turn.proactive && <span className={EYEBROW}>Scheduled</span>}
          <span className="tabular-nums">{when}</span>
          {turn.proactive?.title && (
            <span className="min-w-0 break-words">· {turn.proactive.title}</span>
          )}
        </div>

        {turn.research && (
          <div className="liquid-bubble flex w-fit max-w-full items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px]">
            <span className="text-muted">Researched ·</span>
            <span className="font-medium text-fg">{researchLabel(turn.research)}</span>
          </div>
        )}

        {turn.reply && <p className="whitespace-pre-wrap break-words leading-relaxed">{turn.reply}</p>}

        {turn.web && (
          <div className="liquid-bubble flex w-fit max-w-full items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px]">
            <span className="shrink-0 text-muted">Page staged</span>
            {webHref ? (
              <a
                href={webHref}
                target="_blank"
                rel="noopener noreferrer"
                className="min-w-0 truncate font-medium text-fg underline"
              >
                {turn.web.title}
              </a>
            ) : (
              <span className="min-w-0 truncate font-medium text-fg">{turn.web.title}</span>
            )}
          </div>
        )}

        {turn.priorities.length > 0 && (
          <div className="space-y-2">
            <h2 className={EYEBROW}>Priorities</h2>
            <ol className="space-y-2 pl-1">
              {turn.priorities.slice(0, 5).map((item, i) => (
                <li key={i} className="flex gap-3">
                  <span className="w-4 shrink-0 font-semibold tabular-nums text-loki">{i + 1}</span>
                  <span className="min-w-0 break-words">{item}</span>
                </li>
              ))}
            </ol>
          </div>
        )}

        {turn.pushback && (
          <div className={`border-l-2 pl-3 ${contradiction ? 'border-danger' : 'border-loki'}`}>
            <h2 className={EYEBROW}>Answer this</h2>
            <p className="break-words font-medium">{turn.pushback}</p>
          </div>
        )}

        <ReceiptDrawer receipts={turn.receipts} store={store} actions={copyButton} />
      </div>
    </article>
  );
}