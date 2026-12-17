export type EventSource = 'thread' | 'voice' | 'playwright' | 'import' | 'assistant';

export type NodeType =
  | 'person'
  | 'active_thread'
  | 'rule'
  | 'preference'
  | 'outcome'
  | 'standing_order';

export interface RawEvent {
  id: string;
  user_id: string;
  source: EventSource;
  content: string;
  metadata: Record<string, unknown>;
  created_at: Date;
}

export interface GraphNode {
  id: string;
  user_id: string;
  node_type: NodeType;
  title: string;
  summary: string;
  stated_weight: number;
  revealed_weight: number;
  is_pinned: boolean;
  is_active: boolean;
  trigger_condition: string | null;
  source_event_id: string | null;
  source_quote: string | null;
  /** pg returns pgvector values as a string such as "[0.1,0.2]" */
  embedding: string | null;
  valid_from: Date;
  valid_until: Date | null;
  expired_at: Date | null;
  last_reinforced_at: Date;
  created_at: Date;
  updated_at: Date;
}

export interface GraphEdge {
  id: string;
  user_id: string;
  source_node_id: string;
  target_node_id: string;
  relation: string;
  weight: number;
  valid_from: Date;
  valid_until: Date | null;
  expired_at: Date | null;
  created_at: Date;
}

export interface Receipt {
  id: string;
  user_id: string;
  response_event_id: string | null;
  node_id: string | null;
  signal_summary: string;
  verbatim_quote: string | null;
  source_url: string | null;
  contradiction_gap: number | null;
  created_at: Date;
}

/** What the API returns about an analyzed web page. */
export interface WebContext {
  url: string;
  finalUrl: string;
  title: string;
}

/** What the graph engine needs to judge a page. */
export interface WebPage extends WebContext {
  cleanText: string;
}

export type SearchTopic = 'general' | 'news';

export interface WebSearchHit {
  title: string;
  url: string;
  content: string;
}

/** A live web search (Tavily). All of it is untrusted text. */
export interface WebSearchResult {
  query: string;
  topic: SearchTopic;
  answer: string | null;
  results: WebSearchHit[];
}