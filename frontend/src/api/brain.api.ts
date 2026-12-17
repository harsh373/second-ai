import { api } from './api';

export type NodeType =
  | 'person'
  | 'active_thread'
  | 'rule'
  | 'preference'
  | 'outcome'
  | 'standing_order';

export type EventSource = 'thread' | 'voice' | 'playwright' | 'import' | 'assistant';

export interface BrainNode {
  id: string;
  user_id: string;
  node_type: NodeType;
  title: string;
  summary: string;
  stated_weight: number | string;
  revealed_weight: number | string;
  is_pinned: boolean;
  is_active: boolean;
  trigger_condition: string | null;
  source_event_id: string | null;
  source_quote: string | null;
  valid_from: string;
  valid_until: string | null;
  expired_at: string | null;
  last_reinforced_at: string;
  created_at: string;
  updated_at: string;
}

export interface BrainEdge {
  id: string;
  user_id: string;
  source_node_id: string;
  target_node_id: string;
  relation: string;
  weight: number | string;
  valid_from: string;
  valid_until: string | null;
  expired_at: string | null;
  created_at: string;
}

export interface BrainReceipt {
  id: string;
  user_id: string;
  response_event_id: string | null;
  node_id: string | null;
  signal_summary: string;
  verbatim_quote: string | null;
  source_url: string | null;
  contradiction_gap: number | string | null;
  created_at: string;
}

export interface BrainEvent {
  id: string;
  user_id: string;
  source: EventSource;
  content: string;
  metadata: Record<string, unknown>;
  created_at: string;
  receipts: BrainReceipt[];
}

export interface Brain {
  nodes: Record<NodeType, BrainNode[]>;
  edges: BrainEdge[];
  events: BrainEvent[];
}

export async function fetchBrain(): Promise<Brain> {
  const { data } = await api.get<Brain>('/api/brain');
  return data;
}

// ---------- feedback ----------

export interface NukePayload {
  nodeId: string;
  action: 'nuke';
}

export interface OverridePayload {
  nodeId: string;
  action: 'override' | 'reject_rule';
  reason?: string;
}

export interface NodePayload {
  nodeId: string;
  action: 'pin' | 'unpin' | 'toggle_active' | 'edit';
  // Only for "edit": the backend requires at least one of these.
  title?: string;
  summary?: string;
  trigger_condition?: string;
}

export type FeedbackPayload = NukePayload | OverridePayload | NodePayload;

export interface NukeResult {
  nuked: true;
  nodeId: string;
}

export interface OverrideResult extends BrainNode {
  contradiction_gap: number;
  has_contradiction: boolean;
}

export type FeedbackResult = NukeResult | OverrideResult | BrainNode;

// Overloads: the return type follows the action you send.
export async function sendNodeFeedback(payload: NukePayload): Promise<NukeResult>;
export async function sendNodeFeedback(payload: OverridePayload): Promise<OverrideResult>;
export async function sendNodeFeedback(payload: NodePayload): Promise<BrainNode>;
export async function sendNodeFeedback(payload: FeedbackPayload): Promise<FeedbackResult> {
  const { data } = await api.post<FeedbackResult>('/api/brain/feedback', payload);
  return data;
}