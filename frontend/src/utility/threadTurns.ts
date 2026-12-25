import type { Brain, BrainNode, BrainReceipt } from '../api/brain.api';
import type {
  AgentResearch,
  HistoryEvent,
  HistoryReceipt,
  ThreadReceipt,
  ThreadResponse,
} from '../api/thread.api';

export interface TurnReceipt {
  id: string;
  nodeId: string | null;
  signal_summary: string;
  verbatim_quote: string | null;
  source_url: string | null;
  contradiction_gap: number | null;
  /** Only known for receipts from a fresh reply, not from history. */
  hops_from_seed: number | null;
  /** Pinned state when the receipt was made (fresh replies only). */
  pinned: boolean | null;
}

export interface SleepStats {
  merged: number;
  linked: number;
  pruned: number;
  synthesized: number;
  work_synced: number;
  /** Set when AI work logs were processed that night. */
  digest: string | null;
  /** Display names of the assistants the work came from. */
  sources: string[];
}

export interface Turn {
  key: string;
  userText: string | null;
  createdAt: string;
  /** Empty for old events saved before replies existed. */
  reply: string;
  priorities: string[];
  /** Empty string when Second has no question. */
  pushback: string;
  receipts: TurnReceipt[];
  web: { title: string; url: string } | null;
  /** Set when Second researched the web and read pages for this reply. */
  research?: AgentResearch | null;
  /** Set when Second started this turn itself, from a scheduled job. */
  proactive: { title: string } | null;
  /** Set for the quiet overnight consolidation log. */
  sleep?: SleepStats | null;
}

const WEB_PREFIX = 'Analyzed web page: ';

function toGap(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function fromBrainReceipt(r: BrainReceipt): TurnReceipt {
  return {
    id: r.id,
    nodeId: r.node_id,
    signal_summary: r.signal_summary,
    verbatim_quote: r.verbatim_quote,
    source_url: r.source_url,
    contradiction_gap: toGap(r.contradiction_gap),
    hops_from_seed: null,
    pinned: null,
  };
}

function fromThreadReceipt(r: ThreadReceipt): TurnReceipt {
  return {
    id: r.id,
    nodeId: r.nodeId,
    signal_summary: r.signal_summary,
    verbatim_quote: r.verbatim_quote,
    source_url: r.source_url,
    contradiction_gap: toGap(r.contradiction_gap),
    hops_from_seed: r.hops_from_seed,
    pinned: r.nodeId ? r.is_pinned : null,
  };
}

// Only a user-supplied page is "staged". Web search receipts are not.
function webFromReceipts(receipts: TurnReceipt[]): Turn['web'] {
  const hit = receipts.find(
    (r) => r.source_url && !r.nodeId && r.signal_summary.startsWith(WEB_PREFIX),
  );
  if (!hit?.source_url) return null;
  const title = hit.signal_summary.slice(WEB_PREFIX.length);
  return { title: title || hit.source_url, url: hit.source_url };
}

// Older turns have no agent_research, and stored metadata is never trusted blindly.
function researchFromMeta(value: unknown): AgentResearch | null {
  if (!value || typeof value !== 'object') return null;
  const data = value as Partial<AgentResearch>;
  if (data.mode !== 'deep_agent') return null;
  if (!Array.isArray(data.queries) || !Array.isArray(data.pages_read)) return null;
  return { mode: 'deep_agent', queries: data.queries, pages_read: data.pages_read };
}

const SOURCE_LABELS: Record<string, string> = {
  gemini: 'Gemini',
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  perplexity: 'Perplexity',
  other: 'AI',
};

// Reads the stats the sleep job saved in the event metadata.
function sleepFromMeta(meta: Record<string, unknown>): SleepStats | null {
  if (meta.kind !== 'sleep_consolidation') return null;
  const stats = (meta.stats ?? {}) as Record<string, unknown>;
  const num = (key: string): number => {
    const v = stats[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  };
  return {
    merged: num('merged'),
    linked: num('linked'),
    pruned: num('pruned'),
    synthesized: num('synthesized'),
    work_synced: num('work_synced'),
    digest: typeof meta.work_digest === 'string' ? meta.work_digest.trim() || null : null,
    sources: Array.isArray(meta.sources_synced)
      ? meta.sources_synced
          .filter((s): s is string => typeof s === 'string')
          .map((s) => SOURCE_LABELS[s] ?? s)
      : [],
  };
}

export function buildTurnsFromEvents(events: Brain['events']): Turn[] {
  const userEvents = new Map(
    events.filter((e) => e.source !== 'assistant' && e.source !== 'playwright').map((e) => [e.id, e]),
  );

  const turns: Turn[] = [];
  for (const event of events) {
    if (event.source !== 'assistant') continue;
    const meta = event.metadata;
    const reply = typeof meta.reply === 'string' ? meta.reply.trim() : '';
    const priorities = Array.isArray(meta.priority_order)
      ? meta.priority_order.filter((p): p is string => typeof p === 'string')
      : [];
    const pushback = typeof meta.pushback_question === 'string' ? meta.pushback_question : '';
    if (!reply && priorities.length === 0 && !pushback) continue;

    const replyTo = typeof meta.reply_to === 'string' ? meta.reply_to : null;
    const user = replyTo ? userEvents.get(replyTo) : undefined;
    const receipts = event.receipts.map(fromBrainReceipt);

    // A scheduled job wrote this turn on its own: there is no user message before it.
    const proactive =
      meta.kind === 'proactive' && !replyTo
        ? { title: typeof meta.job_title === 'string' ? meta.job_title : '' }
        : null;

    // The overnight consolidation log is also Second-initiated.
    const sleep = !replyTo ? sleepFromMeta(meta) : null;

    turns.push({
      key: event.id,
      userText: user?.content ?? null,
      createdAt: event.created_at,
      reply,
      priorities,
      pushback,
      receipts,
      web: webFromReceipts(receipts),
      research: researchFromMeta(meta.agent_research),
      proactive,
      sleep,
    });
  }

  return turns.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

export function buildTurns(brain: Brain): Turn[] {
  return buildTurnsFromEvents(brain.events);
}

// Pages from GET /api/thread/history send receipts separately. This puts them back on their events.
export function eventsWithReceipts(
  events: HistoryEvent[],
  receipts: HistoryReceipt[],
): Brain['events'] {
  return events.map((e) => ({
    ...e,
    receipts: receipts.filter((r) => r.response_event_id === e.id),
  }));
}

export function turnFromResponse(res: ThreadResponse, content: string): Turn {
  return {
    key: res.assistantEventId,
    userText: content,
    createdAt: new Date().toISOString(),
    reply: res.reply ?? '',
    priorities: res.priority_order ?? [],
    pushback: res.pushback_question ?? '',
    receipts: res.receipts.map(fromThreadReceipt),
    web: res.web_context ? { title: res.web_context.title, url: res.web_context.finalUrl } : null,
    research: res.agent_research ?? null,
    proactive: null,
    sleep: null,
  };
}

export function indexNodes(brain: Brain): Record<string, BrainNode> {
  const map: Record<string, BrainNode> = {};
  for (const node of Object.values(brain.nodes).flat()) map[node.id] = node;
  return map;
}