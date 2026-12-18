import type { MeState } from '../utility/useMe';

const STYLES = {
  loading: { dot: 'bg-muted animate-pulse', label: 'Connecting' },
  ok: { dot: 'bg-loki', label: 'Connected' },
  error: { dot: 'bg-danger', label: 'Error' },
} as const;

export default function ConnectionPill({ me }: { me: MeState }) {
  const style = STYLES[me.status];
  const isError = me.status === 'error';
  return (
    <span
      role="status"
      title={me.status === 'error' ? me.message : style.label}
      className="inline-flex items-center gap-1.5 px-1 text-xs text-danger"
    >
      <span className={`size-2 rounded-full ${style.dot}`} />
      <span className={isError ? '' : 'sr-only'}>{style.label}</span>
    </span>
  );
}