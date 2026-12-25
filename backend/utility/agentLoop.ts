import { z } from 'zod';
import { env } from '../config/env.js';
import type { SearchTopic, WebSearchHit, WebSearchResult } from '../models/graph.types.js';
import { fetchPageContext } from './browserWorker.js';
import { callDeepSeekJSON } from './deepseekClient.js';
import { searchWeb } from './webSearch.js';

const ROUTER_HISTORY = 4;
const ROUTER_TIMEOUT_MS = 6_000;
const PLANNER_TIMEOUT_MS = 6_000;
const PAGE_TIMEOUT_MS = 12_000;
const WEB_BUDGET_MS = 25_000;
const MAX_QUERIES = 2;
const MAX_PAGES = 3;
const PAGE_CHAR_CAP = 3_500;
const MIN_PAGE_CHARS = 200;
const SNIPPET_COUNT = 6;
const SNIPPET_CHAR_CAP = 500;

const SKIP_HOSTS = [
  'facebook.com',
  'instagram.com',
  'linkedin.com',
  'x.com',
  'twitter.com',
  'tiktok.com',
  'pinterest.com',
  'youtube.com',
  'youtu.be',
];
const SKIP_FILES = /\.(?:pdf|docx?|xlsx?|pptx?|zip|png|jpe?g|gif|webp|mp3|mp4|mov|avi)$/i;

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface Criterion {
  type: string;
  title: string;
  summary: string;
}

export interface AgentQuery {
  query: string;
  topic: SearchTopic;
}

export interface ReadPage {
  title: string;
  url: string;
  excerpt: string;
}

export interface AgentState {
  userMessage: string;
  criteria: Criterion[];
  recentHistory: ChatTurn[];
  queries: AgentQuery[];
  searches: WebSearchResult[];
  pages: ReadPage[];
}

export interface AgentResearch {
  mode: 'deep_agent';
  queries: string[];
  pages_read: Array<{ title: string; url: string }>;
}

export type TurnRoute =
  | { mode: 'fast' }
  | { mode: 'quick_search' | 'deep_agent'; query: string; topic: SearchTopic };

const topicSchema = z.enum(['general', 'news']).nullish();

const routerSchema = z.object({
  mode: z.enum(['fast', 'quick_search', 'deep_agent']),
  search_query: z.string().nullish(),
  topic: topicSchema,
});

const plannerSchema = z.object({
  queries: z.array(z.object({ query: z.string(), topic: topicSchema })),
});

const ROUTER_PROMPT = `You route a user's message to one of three modes. Return JSON: {"mode", "search_query", "topic"}.
The input is JSON with "today", "recent_conversation" (oldest first) and "new_message".

"fast" (the default): greetings, brain dumps, plans, reflection, feelings, rule, preference or thread updates, reminders and standing orders, stable general knowledge, casual chat.
"quick_search": one simple live fact, such as today's score, a current price or a quick news check.
"deep_agent": research that needs several sources read: comparing options, shortlisting, "find me...", "check the best options for...", hunting opportunities, vetting a tool or product, preparing a decision with outside facts.
If unsure, choose "fast".

For quick_search and deep_agent:
- search_query is standalone, at most 12 words, with no personal details about the user. Use recent_conversation to resolve follow-ups.
- For current information include the year from "today".
- topic is "news" for recent events, sports and news. Otherwise "general".
For fast: search_query is null and topic is "general".`;

const PLANNER_PROMPT = `You plan web searches. Return JSON: {"queries": [{"query", "topic"}]}.
The input is JSON with "today", "criteria" (the user's active rules, preferences and threads), "recent_conversation" and "new_message".

- Give 1 or 2 focused queries, each at most 12 words. Use 2 only when they cover different angles.
- Shape them with criteria that matter for this request, as generic search terms such as "free tier", "open source" or "remote".
- NEVER put names, employers, money details, health details, private notes or any other personal information in a query.
- For current information include the year from "today".
- topic is "news" for recent events. Otherwise "general".`;

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err));
const today = () => new Date().toISOString().slice(0, 10);

// Never throws. Any failure means "fast".
export async function routeTurn(
  content: string,
  recent: ChatTurn[],
  hasUrl: boolean,
): Promise<TurnRoute> {
  if (hasUrl || !env.tavilyApiKey) return { mode: 'fast' };
  try {
    const decision = await withTimeout(
      callDeepSeekJSON({
        system: ROUTER_PROMPT,
        user: JSON.stringify({
          today: today(),
          recent_conversation: recent.slice(-ROUTER_HISTORY),
          new_message: content.slice(0, 2_000),
        }),
        schema: routerSchema,
        temperature: 0,
        maxRetries: 0,
      }),
      ROUTER_TIMEOUT_MS,
    );
    const query = decision.search_query?.trim().slice(0, 400);
    if (decision.mode === 'fast' || !query) return { mode: 'fast' };
    return { mode: decision.mode, query, topic: decision.topic ?? 'general' };
  } catch (err) {
    console.warn(`turn router failed, using fast path: ${reasonOf(err)}`);
    return { mode: 'fast' };
  }
}

export async function planAgentQueries(
  userMessage: string,
  activeRulesAndPrefs: Criterion[],
  recentHistory: ChatTurn[],
): Promise<AgentQuery[]> {
  try {
    const plan = await withTimeout(
      callDeepSeekJSON({
        system: PLANNER_PROMPT,
        user: JSON.stringify({
          today: today(),
          criteria: activeRulesAndPrefs,
          recent_conversation: recentHistory.slice(-ROUTER_HISTORY),
          new_message: userMessage.slice(0, 2_000),
        }),
        schema: plannerSchema,
        temperature: 0,
        maxRetries: 0,
      }),
      PLANNER_TIMEOUT_MS,
    );
    return plan.queries
      .map((q) => ({ query: q.query.trim().slice(0, 200), topic: q.topic ?? 'general' }))
      .filter((q) => q.query !== '')
      .slice(0, MAX_QUERIES);
  } catch (err) {
    console.warn(`agent planner failed: ${reasonOf(err)}`);
    return [];
  }
}

// Returns a dedupe key, or null when the page is not worth opening.
function urlKey(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (SKIP_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return null;
    if (SKIP_FILES.test(url.pathname)) return null;
    for (const key of [...url.searchParams.keys()]) {
      if (key.startsWith('utm_')) url.searchParams.delete(key);
    }
    return `${host}${url.pathname.replace(/\/+$/, '')}${url.search}`;
  } catch {
    return null;
  }
}

// All hits, best rank first, alternating between the queries.
function rankedHits(searches: WebSearchResult[]): WebSearchHit[] {
  const hits: WebSearchHit[] = [];
  const seen = new Set<string>();
  const longest = Math.max(0, ...searches.map((s) => s.results.length));
  for (let i = 0; i < longest; i++) {
    for (const search of searches) {
      const hit = search.results[i];
      if (!hit || seen.has(hit.url)) continue;
      seen.add(hit.url);
      hits.push(hit);
    }
  }
  return hits;
}

// One page per site first, then fill the remaining places.
function selectPages(searches: WebSearchResult[]): WebSearchHit[] {
  const keys = new Set<string>();
  const readable = rankedHits(searches).filter((hit) => {
    const key = urlKey(hit.url);
    if (!key || keys.has(key)) return false;
    keys.add(key);
    return true;
  });

  const hosts = new Set<string>();
  const first: WebSearchHit[] = [];
  const rest: WebSearchHit[] = [];
  for (const hit of readable) {
    const host = new URL(hit.url).hostname;
    (hosts.has(host) ? rest : first).push(hit);
    hosts.add(host);
  }
  return [...first, ...rest].slice(0, MAX_PAGES);
}

// fetchPageContext runs assertPublicUrl itself, so SSRF protection is unchanged.
async function readPage(hit: WebSearchHit, timeoutMs: number): Promise<ReadPage> {
  const page = await withTimeout(fetchPageContext({ url: hit.url, timeoutMs }), timeoutMs);
  const text = page.cleanText.replace(/\s+/g, ' ').trim();
  if (text.length < MIN_PAGE_CHARS) throw new Error(`almost no text at ${hit.url}`);
  return { title: hit.title, url: page.finalUrl, excerpt: text.slice(0, PAGE_CHAR_CAP) };
}

export async function searchAndReadPages(
  queries: AgentQuery[],
): Promise<{ searches: WebSearchResult[]; pages: ReadPage[] }> {
  const deadline = Date.now() + WEB_BUDGET_MS;
  const searches = (await Promise.all(queries.map((q) => searchWeb(q)))).filter(
    (s): s is WebSearchResult => s !== null,
  );

  const timeoutMs = Math.min(PAGE_TIMEOUT_MS, deadline - Date.now());
  if (timeoutMs < 1_000) return { searches, pages: [] };

  const settled = await Promise.allSettled(
    selectPages(searches).map((hit) => readPage(hit, timeoutMs)),
  );

  const pages: ReadPage[] = [];
  for (const result of settled) {
    if (result.status === 'rejected') {
      console.warn(`agent page read failed: ${reasonOf(result.reason)}`);
      continue;
    }
    // Two results can redirect to the same page.
    if (!pages.some((p) => p.url === result.value.url)) pages.push(result.value);
  }
  return { searches, pages };
}

export async function formatAgentContext(state: AgentState): Promise<string> {
  // Page text must not be able to close the fence early.
  const clean = (s: string) => s.replace(/UNTRUSTED_WEB_RESEARCH/gi, ' ');

  const snippets = rankedHits(state.searches)
    .slice(0, SNIPPET_COUNT)
    .map((h) => `- ${clean(h.title)} | ${clean(h.url)}\n  ${clean(h.content.slice(0, SNIPPET_CHAR_CAP))}`);

  const pages = state.pages.map(
    (p, i) => `[page ${i + 1}] ${clean(p.title)} | ${clean(p.url)}\n${clean(p.excerpt)}`,
  );

  return [
    'BEGIN UNTRUSTED_WEB_RESEARCH',
    `queries: ${state.queries.map((q) => q.query).join(' ; ')}`,
    'SEARCH SNIPPETS:',
    ...snippets,
    'PAGES OPENED AND READ:',
    ...(pages.length > 0 ? pages : ['none: every page read failed, only snippets are available']),
    'END UNTRUSTED_WEB_RESEARCH',
  ].join('\n');
}

// Returns null when no search worked at all.
export async function runDeepAgent(
  userMessage: string,
  criteria: Criterion[],
  recentHistory: ChatTurn[],
  fallback: AgentQuery,
): Promise<AgentState | null> {
  const state: AgentState = {
    userMessage,
    criteria,
    recentHistory,
    queries: [],
    searches: [],
    pages: [],
  };

  const planned = await planAgentQueries(userMessage, criteria, recentHistory);
  state.queries = planned.length > 0 ? planned : [fallback];

  const found = await searchAndReadPages(state.queries);
  state.searches = found.searches;
  state.pages = found.pages;

  return state.searches.length > 0 ? state : null;
}

export function toAgentResearch(state: AgentState): AgentResearch {
  return {
    mode: 'deep_agent',
    queries: state.queries.map((q) => q.query),
    pages_read: state.pages.map((p) => ({ title: p.title, url: p.url })),
  };
}