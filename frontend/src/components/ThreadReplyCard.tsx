import { useEffect, useRef, useState } from 'react';
import { copyText, safeHref } from '../utility/browser';
import { buildHandoff } from '../utility/handoff';
import { type NodeStore, turnHasContradiction } from '../utility/nodeStore';
import type { Turn } from '../utility/threadTurns';
import ReceiptDrawer from './ReceiptDrawer';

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

  return (
    <article className="space-y-5">
      {turn.userText && (
        <div className="flex justify-end">
          <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-surface-2 px-4 py-2.5">
            {turn.userText}
          </div>
        </div>
      )}

      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <img src="/icon-192.png" alt="" className="size-4 rounded" />
          <span className="font-semibold text-fg">Second</span>
          {turn.proactive && (
            <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium">
              Scheduled
            </span>
          )}
          <span className="tabular-nums">{when}</span>
          {turn.proactive?.title && (
            <span className="min-w-0 break-words">· {turn.proactive.title}</span>
          )}
        </div>

        {turn.reply && <p className="whitespace-pre-wrap break-words leading-relaxed">{turn.reply}</p>}

        {turn.web && (
          <p className="break-words text-[13px] text-muted">
            Page staged:{' '}
            {webHref ? (
              <a
                href={webHref}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-fg underline"
              >
                {turn.web.title}
              </a>
            ) : (
              <span className="font-medium text-fg">{turn.web.title}</span>
            )}
          </p>
        )}

        {turn.priorities.length > 0 && (
          <div className="rounded-2xl border border-line bg-surface p-4">
            <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-muted">
              Priority order
            </h2>
            <ol className="space-y-3">
              {turn.priorities.slice(0, 5).map((item, i) => (
                <li key={i} className="flex gap-3">
                  <span className="w-4 shrink-0 font-semibold tabular-nums text-muted">{i + 1}</span>
                  <span className="min-w-0 break-words">{item}</span>
                </li>
              ))}
            </ol>
          </div>
        )}

        {turn.pushback && (
          <div className={`border-l-2 py-1 pl-4 ${contradiction ? 'border-danger' : 'border-loki'}`}>
            <h2
              className={`mb-1 text-[11px] font-semibold uppercase tracking-wider ${
                contradiction ? 'text-danger' : 'text-muted'
              }`}
            >
              Answer this
            </h2>
            <p className="font-medium">{turn.pushback}</p>
          </div>
        )}

        <ReceiptDrawer
          receipts={turn.receipts}
          store={store}
          actions={
            <button
              type="button"
              onClick={() => void handoff()}
              className="min-h-11 rounded-full px-4 text-[13px] font-medium text-muted hover:bg-surface-2 hover:text-fg"
            >
              {copy === 'copied' ? 'Copied' : copy === 'failed' ? 'Copy failed' : 'Copy Handoff'}
            </button>
          }
        />
      </div>
    </article>
  );
}