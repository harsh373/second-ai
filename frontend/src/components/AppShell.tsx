import type { ReactNode } from 'react';
import { UserButton } from '@clerk/react';
import type { MeState } from '../utility/useMe';
import ConnectionPill from './ConnectionPill';
import ThemeToggle from './ThemeToggle';

export type Tab = 'thread' | 'brain';

const TABS: { id: Tab; label: string }[] = [
  { id: 'thread', label: 'The Thread' },
  { id: 'brain', label: 'The Brain' },
];

interface Props {
  tab: Tab;
  onTabChange: (tab: Tab) => void;
  me: MeState;
  children: ReactNode;
}

export default function AppShell({ tab, onTabChange, me, children }: Props) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col">
      <div className="sticky top-0 z-20 bg-bg">
        <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div className="flex items-center gap-2">
            <img src="/icon-192.png" alt="Second" className="h-6 w-6 rounded-md" />
            <span className="text-sm font-bold tracking-[0.25em]">SECOND</span>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <ConnectionPill me={me} />
            <UserButton />
          </div>
        </header>

        {me.status === 'error' && (
          <div className="border-b border-danger bg-surface px-4 py-2 text-xs text-danger">
            Auth or API check failed: {me.message}
          </div>
        )}

        <nav
          role="tablist"
          aria-label="Sections"
          className="fixed inset-x-0 bottom-0 flex border-t border-line bg-bg pb-[env(safe-area-inset-bottom)] md:static md:border-t-0 md:border-b md:pb-0"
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
                className={`flex-1 border-t-2 py-3 text-sm font-medium md:border-t-0 md:border-b-2 ${
                  active ? 'border-loki text-fg' : 'border-transparent text-muted hover:text-fg'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </nav>
      </div>

      <main className="flex flex-1 flex-col px-4 pt-6 pb-[var(--nav-h)] md:pb-6">{children}</main>
    </div>
  );
}