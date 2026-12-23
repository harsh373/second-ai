import { type ReactNode, useEffect, useState } from 'react';
import { UserButton } from '@clerk/react';
import { disablePush, enablePush, getPushState, type PushState } from '../api/push.api';
import { errorMessage } from '../utility/errors';
import type { MeState } from '../utility/useMe';
import ConnectionPill from './ConnectionPill';
import ThemeToggle from './ThemeToggle';

export type Tab = 'thread' | 'brain';

const TABS: { id: Tab; label: string; icon: string }[] = [
  {
    id: 'thread',
    label: 'Thread',
    icon: 'M21 12a8 8 0 0 1-8 8H4l2.3-2.9A8 8 0 1 1 21 12z',
  },
  {
    id: 'brain',
    label: 'Brain',
    icon: 'M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5',
  },
];

interface Props {
  tab: Tab;
  onTabChange: (tab: Tab) => void;
  me: MeState;
  children: ReactNode;
}

function PushBell({ onError }: { onError: (message: string | null) => void }) {
  const [state, setState] = useState<PushState | 'loading'>('loading');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getPushState()
      .then((next) => {
        if (!cancelled) setState(next);
      })
      .catch(() => {
        if (!cancelled) setState('unsupported');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // No Push API (for example iPhone Safari outside the installed app): no button at all.
  if (state === 'loading' || state === 'unsupported') return null;

  async function toggle() {
    if (busy) return;
    setBusy(true);
    onError(null);
    try {
      if (state === 'on') {
        await disablePush();
        setState('off');
      } else {
        await enablePush();
        setState('on');
      }
    } catch (err) {
      onError(errorMessage(err));
      setState(await getPushState().catch(() => 'off' as const));
    } finally {
      setBusy(false);
    }
  }

  const on = state === 'on';
  return (
    <button
      type="button"
      onClick={() => void toggle()}
      disabled={busy}
      aria-pressed={on}
      aria-label={on ? 'Turn off notifications' : 'Turn on notifications'}
      className={`grid size-11 place-items-center rounded-full disabled:opacity-50 ${
        on ? 'text-loki' : 'text-muted hover:text-fg'
      }`}
    >
      <svg
        viewBox="0 0 24 24"
        className="size-[18px]"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" />
      </svg>
    </button>
  );
}

export default function AppShell({ tab, onTabChange, me, children }: Props) {
  const [pushError, setPushError] = useState<string | null>(null);

  return (
    <div className="flex min-h-dvh flex-col">
      <div className="liquid-bar sticky top-0 z-20 border-x-0 border-t-0 pt-[env(safe-area-inset-top)] backdrop-blur-2xl backdrop-saturate-[1.8]">
        <header className="mx-auto flex h-14 max-w-2xl items-center justify-between gap-2 px-4">
          <div className="flex items-center gap-2">
            <img src="/icon-192.png" alt="" className="size-6 rounded-md" />
            <span className="text-base font-semibold tracking-tight">Second</span>
          </div>

          <nav
            role="tablist"
            aria-label="Sections"
            className="hidden rounded-full bg-surface-2 p-0.5 md:flex"
          >
            {TABS.map((t) => {
              const active = t.id === tab;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onTabChange(t.id)}
                  className={`flex items-center gap-1.5 rounded-full px-4 py-1 text-[13px] font-medium ${
                    active ? 'bg-surface text-fg shadow-sm' : 'text-muted hover:text-fg'
                  }`}
                >
                  {active && <span className="size-1.5 rounded-full bg-loki" />}
                  {t.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-1">
            <ConnectionPill me={me} />
            <PushBell onError={setPushError} />
            <ThemeToggle />
            <UserButton />
          </div>
        </header>

        {me.status === 'error' && (
          <div className="mx-auto max-w-2xl px-4 pb-2 text-xs text-danger">
            Auth or API check failed: {me.message}
          </div>
        )}

        {pushError && (
          <div role="alert" className="mx-auto max-w-2xl px-4 pb-2 text-xs text-danger">
            Notifications: {pushError}
          </div>
        )}
      </div>

      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 pt-6 pb-[var(--nav-h)] md:pb-6">
        {children}
      </main>

      {/* Outside the blurred header, so "fixed" means fixed to the screen. */}
      <nav
        role="tablist"
        aria-label="Sections"
        className="liquid-bar fixed inset-x-0 bottom-0 z-20 flex h-[var(--nav-h)] border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)] backdrop-blur-2xl backdrop-saturate-[1.8] md:hidden"
      >
        {TABS.map((t) => {
          const active = t.id === tab;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onTabChange(t.id)}
              className={`flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] leading-none font-medium ${
                active ? 'text-loki' : 'text-muted'
              }`}
            >
              <svg
                viewBox="0 0 24 24"
                className="size-6"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d={t.icon} />
              </svg>
              {t.label}
            </button>
          );
        })}
      </nav>
    </div>
  );
}