import { useEffect, useState } from 'react';
import { fetchMe, type MeResponse, pickUserId } from '../api/me.api';
import { errorMessage } from './errors';

export type MeState =
  | { status: 'loading' }
  | { status: 'ok'; userId: string | null; raw: MeResponse }
  | { status: 'error'; message: string };

export function useMe(): MeState {
  const [state, setState] = useState<MeState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    fetchMe()
      .then((raw) => {
        if (!cancelled) setState({ status: 'ok', userId: pickUserId(raw), raw });
      })
      .catch((err: unknown) => {
        if (!cancelled) setState({ status: 'error', message: errorMessage(err) });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}