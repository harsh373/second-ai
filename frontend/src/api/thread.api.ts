import { api } from './api';
import type { Brain, BrainReceipt, NodeType } from './brain.api';

export type ThreadSource = 'thread' | 'voice' | 'import';

export interface ThreadRequest {
  content: string;
  source?: ThreadSource;
  url?: string;
}

export type ReceiptAction =
  | 'added'
  | 'updated'
  | 'superseded'
  | 'referenced'
  | 'analyzed'
  | 'created';

export interface ThreadReceipt {
  id: string;
  action: ReceiptAction;
  nodeId: string | null;
  node_type: NodeType | null;
  title: string;
  summary: string;
  is_pinned: boolean;
  signal_summary: string;
  verbatim_quote: string | null;
  source_url: string | null;
  contradiction_gap: number | null;
  activation_score: number | null;
  hops_from_seed: number | null;
  replaced?: { nodeId: string; title: string };
}

export interface WebContext {
  url: string;
  finalUrl: string;
  title: string;
}

export interface AgentResearch {
  mode: 'deep_agent';
  queries: string[];
  pages_read: Array<{ title: string; url: string }>;
}

export interface ThreadResponse {
  eventId: string;
  assistantEventId: string;
  reply: string;
  priority_order?: string[];
  pushback_question?: string | null;
  receipts: ThreadReceipt[];
  changes: { added: number; updated: number; superseded: number };
  web_context?: WebContext;
  agent_research?: AgentResearch;
}

export async function postThread(body: ThreadRequest): Promise<ThreadResponse> {
  const { data } = await api.post<ThreadResponse>('/api/thread', body, { timeout: 90_000 });
  return data;
}

// Level 6.3: pagination. Same shapes as The Brain's events and receipts.
export type HistoryEvent = Omit<Brain['events'][number], 'receipts'>;
export type HistoryReceipt = BrainReceipt & { response_event_id: string };

export interface ThreadHistory {
  /** Oldest to newest. */
  events: HistoryEvent[];
  receipts: HistoryReceipt[];
  /** Pass this as "before" to get the next older page. Null when there is nothing older. */
  nextCursor: string | null;
}

export async function fetchThreadHistory(before: string, limit = 25): Promise<ThreadHistory> {
  const { data } = await api.get<ThreadHistory>('/api/thread/history', {
    params: { before, limit },
  });
  return data;
}