import { api } from './api';

export interface HealthResponse {
  ok: boolean;
  db: 'connected' | 'disconnected';
  pgvector: boolean;
}

export async function getHealth(): Promise<HealthResponse> {
  const { data } = await api.get<HealthResponse>('/health');
  return data;
}