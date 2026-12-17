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
    <article className="space-y-3">
      {turn.userText && (
        <div className="flex justify-end">
          <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm border border-line bg-surface px-4 py-2 text-sm">
            {turn.userText}
          </div>
        </div>
      )}

      <div className="space-y-4 rounded-2xl border border-line bg-surface p-4">
        <div className="flex items-center gap-2 text-xs text-muted">
          <span className="size-2 rounded-full bg-loki" />
          <span className="font-semibold tracking-widest text-fg">SECOND</span>
          <span>{when}</span>
        </div>

        {turn.reply && (
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{turn.reply}</p>
        )}

        {turn.web && (
          <div className="rounded-lg border border-loki bg-loki-tint px-3 py-2 text-xs">
            <span className="text-muted">Page staged: </span>
            {webHref ? (
              <a
                href={webHref}
                target="_blank"
                rel="noopener noreferrer"
                className="break-words font-medium text-fg underline"
              >
                {turn.web.title}
              </a>
            ) : (
              <span className="font-medium">{turn.web.title}</span>
            )}
          </div>
        )}

        {turn.priorities.length > 0 && (
          <div>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted">
              Priority order
            </h2>
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              {turn.priorities.slice(0, 5).map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ol>
          </div>
        )}

        {turn.pushback && (
          <div
            className={`border-l-2 bg-bg px-3 py-2 ${contradiction ? 'border-danger' : 'border-loki'}`}
          >
            <h2
              className={`mb-1 text-xs font-semibold uppercase tracking-widest ${
                contradiction ? 'text-danger' : 'text-muted'
              }`}
            >
              Answer this
            </h2>
            <p className="text-sm font-medium">{turn.pushback}</p>
          </div>
        )}

        <button
          type="button"
          onClick={() => void handoff()}
          className="rounded-md border border-line px-3 py-1.5 text-xs font-medium hover:bg-loki-tint"
        >
          {copy === 'copied' ? 'Copied' : copy === 'failed' ? 'Copy failed' : 'Copy Handoff'}
        </button>
      </div>

      <ReceiptDrawer receipts={turn.receipts} store={store} />
    </article>
  );
}