import { z } from 'zod';
import { env } from '../config/env.js';
import type { SearchTopic, WebSearchResult } from '../models/graph.types.js';

const API_URL = 'https://api.tavily.com/search';
const TIMEOUT_MS = 10_000;
const CONTENT_CAP = 1_200;
const ANSWER_CAP = 1_500;

const responseSchema = z.object({
  answer: z.string().nullish(),
  results: z
    .array(
      z.object({
        title: z.string().nullish(),
        url: z.string().nullish(),
        content: z.string().nullish(),
      }),
    )
    .nullish(),
});

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

export async function searchWeb(opts: {
  query: string;
  topic?: SearchTopic;
  maxResults?: number;
}): Promise<WebSearchResult | null> {
  if (!env.tavilyApiKey) {
    console.warn('web search skipped: TAVILY_API_KEY is not set');
    return null;
  }

  const query = opts.query.trim().slice(0, 400);
  if (!query) return null;
  const topic: SearchTopic = opts.topic ?? 'general';
  const maxResults = Math.min(10, Math.max(1, opts.maxResults ?? 5));

  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.tavilyApiKey}`,
      },
      body: JSON.stringify({
        query,
        topic,
        search_depth: 'basic',
        max_results: maxResults,
        include_answer: true,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (res.status !== 200) {
      const text = await res.text().catch(() => '');
      console.warn(`Tavily returned ${res.status}: ${text.slice(0, 200)}`);
      return null;
    }

    const parsed = responseSchema.safeParse(await res.json());
    if (!parsed.success) {
      console.warn('Tavily returned an unexpected response shape');
      return null;
    }

    const results = (parsed.data.results ?? []).flatMap((r) => {
      const url = r.url?.trim();
      if (!url || !isHttpUrl(url)) return [];
      return [
        {
          title: r.title?.trim() || url,
          url,
          content: (r.content ?? '').trim().slice(0, CONTENT_CAP),
        },
      ];
    });

    const answer = parsed.data.answer?.trim().slice(0, ANSWER_CAP) || null;
    return { query, topic, answer, results };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.warn(`web search failed: ${reason}`);
    return null;
  }
}