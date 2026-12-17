import type { MeState } from '../utility/useMe';

const STYLES = {
  loading: { box: 'border-line', dot: 'bg-muted', label: 'Connecting' },
  ok: { box: 'border-loki bg-loki-tint', dot: 'bg-loki', label: 'Connected' },
  error: { box: 'border-danger', dot: 'bg-danger', label: 'Error' },
} as const;

export default function ConnectionPill({ me }: { me: MeState }) {
  const style = STYLES[me.status];
  return (
    <span
      title={me.status === 'error' ? me.message : undefined}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${style.box}`}
    >
      <span className={`size-2 rounded-full ${style.dot}`} />
      {style.label}
    </span>
  );
}