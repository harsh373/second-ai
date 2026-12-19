import { env } from '../config/env.js';

// Must match graph_nodes.embedding vector(1536) in config/migrate.ts.
export const VECTOR_DIM = 1536;

const TIMEOUT_MS = 6_000;
const MAX_INPUT_CHARS = 6_000;

let warnedNoKey = false;

function warn(message: string): void {
  console.warn(`embedding: ${message}`);
}

function l2Normalize(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
  return norm > 0 ? vec.map((v) => v / norm) : vec;
}

function isValidVector(vec: unknown): vec is number[] {
  return (
    Array.isArray(vec) &&
    vec.length === VECTOR_DIM &&
    vec.every((v) => typeof v === 'number' && Number.isFinite(v))
  );
}

async function callGemini(text: string, task: 'document' | 'query', key: string): Promise<unknown> {
  const model = env.embeddingModel;
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        model: `models/${model}`,
        content: { parts: [{ text }] },
        taskType: task === 'document' ? 'RETRIEVAL_DOCUMENT' : 'RETRIEVAL_QUERY',
        outputDimensionality: VECTOR_DIM,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!res.ok) throw new Error(`gemini HTTP ${res.status}`);
  const json = (await res.json()) as { embedding?: { values?: unknown } };
  return json.embedding?.values;
}

async function callOpenAiCompat(text: string, key: string): Promise<unknown> {
  const base = env.embeddingBaseUrl ?? 'https://api.openai.com/v1';
  const model = env.embeddingModel;
  const res = await fetch(`${base}/embeddings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      input: text,
      // Only the text-embedding-3 family accepts "dimensions"; other endpoints may reject it.
      ...(model.startsWith('text-embedding-3') ? { dimensions: VECTOR_DIM } : {}),
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`openai_compat HTTP ${res.status}`);
  const json = (await res.json()) as { data?: { embedding?: unknown }[] };
  return json.data?.[0]?.embedding;
}

/**
 * Turns text into a unit-length 1536-dim vector, or null.
 * Never throws: a missing key, a timeout or a bad response all mean "no embedding".
 */
export async function embedText(
  text: string,
  task: 'document' | 'query',
): Promise<number[] | null> {
  const key = env.embeddingApiKey;
  if (!key) {
    if (!warnedNoKey) {
      warnedNoKey = true;
      warn('EMBEDDING_API_KEY is not set, using keyword-only seeds');
    }
    return null;
  }

  const clean = text.replace(/\s+/g, ' ').trim().slice(0, MAX_INPUT_CHARS);
  if (!clean) return null;

  try {
    const values =
      env.embeddingProvider === 'gemini'
        ? await callGemini(clean, task, key)
        : await callOpenAiCompat(clean, key);

    if (!isValidVector(values)) {
      throw new Error(`unexpected vector (need ${VECTOR_DIM} finite numbers)`);
    }
    // Truncated Gemini vectors are not unit length, so always normalize.
    return l2Normalize(values);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    warn(`failed (${env.embeddingProvider}), falling back to keyword seeds: ${reason}`);
    return null;
  }
}

export function buildNodeEmbeddingText(node: {
  node_type: string;
  title: string;
  summary: string;
}): string {
  return `${node.node_type.replace(/_/g, ' ')}: ${node.title.trim()}. ${node.summary.trim()}`;
}

/** "[0.1,0.2,...]" for a `$n::vector` parameter. Throws on a wrong length or a non-finite number. */
export function toPgVectorLiteral(vec: number[]): string {
  if (vec.length !== VECTOR_DIM) {
    throw new Error(`embedding must have ${VECTOR_DIM} dimensions, got ${vec.length}`);
  }
  for (const v of vec) {
    if (!Number.isFinite(v)) throw new Error('embedding contains a non-finite number');
  }
  return `[${vec.join(',')}]`;
}

/** Embeds a node as a document and returns the pgvector literal, or null. Never throws. */
export async function embedNodeLiteral(node: {
  node_type: string;
  title: string;
  summary: string;
}): Promise<string | null> {
  const vec = await embedText(buildNodeEmbeddingText(node), 'document');
  if (!vec) return null;
  try {
    return toPgVectorLiteral(vec);
  } catch {
    return null;
  }
}