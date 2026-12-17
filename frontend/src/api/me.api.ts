import { api } from './api';

export type MeResponse = Record<string, unknown>;

export async function fetchMe(): Promise<MeResponse> {
  const { data } = await api.get<MeResponse>('/api/me');
  return data;
}

export function pickUserId(me: MeResponse): string | null {
  for (const key of ['userId', 'user_id', 'id']) {
    const value = me[key];
    if (typeof value === 'string' && value) return value;
  }
  return null;
}