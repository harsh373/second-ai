import type { ReactNode } from 'react';
import { UserButton } from '@clerk/react';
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

export default function AppShell({ tab, onTabChange, me, children }: Props) {
  return (
    <div className="flex min-h-dvh flex-col">
      <div className="glass sticky top-0 z-20 border-b border-line pt-[env(safe-area-inset-top)]">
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
            <ThemeToggle />
            <UserButton />
          </div>
        </header>

        {me.status === 'error' && (
          <div className="mx-auto max-w-2xl px-4 pb-2 text-xs text-danger">
            Auth or API check failed: {me.message}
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
        className="glass fixed inset-x-0 bottom-0 z-20 flex h-[var(--nav-h)] border-t border-line pb-[env(safe-area-inset-bottom)] md:hidden"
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