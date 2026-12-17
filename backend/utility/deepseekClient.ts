import { z } from 'zod';
import { env } from '../config/env.js';

const TIMEOUT_MS = 25_000;

export class DeepSeekError extends Error {
  constructor(
    public readonly code: 'config' | 'network' | 'http' | 'invalid_output',
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'DeepSeekError';
  }
}

interface Message {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface Completion {
  content: string;
  finishReason: string | null;
}

async function complete(
  messages: Message[],
  temperature: number,
  json: boolean,
): Promise<Completion> {
  if (!env.deepseekApiKey) {
    throw new DeepSeekError('config', 'DEEPSEEK_API_KEY is not set in backend/.env');
  }

  let status: number;
  let body: string;

  try {
    const res = await fetch(`${env.deepseekBaseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.deepseekApiKey}`,
      },
      body: JSON.stringify({
        model: env.deepseekModel,
        messages,
        temperature,
        max_tokens: 4096,
        // DeepSeek thinks by default, which is slower and ignores temperature.
        thinking: { type: 'disabled' },
        ...(json ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = res.status;
    body = await res.text();
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new DeepSeekError('network', `DeepSeek request failed: ${reason}`);
  }

  if (status < 200 || status >= 300) {
    throw new DeepSeekError('http', `DeepSeek returned ${status}: ${body.slice(0, 500)}`, status);
  }

  let data: {
    choices?: { message?: { content?: string | null }; finish_reason?: string | null }[];
  };

  try {
    data = JSON.parse(body);
  } catch {
    throw new DeepSeekError('http', 'DeepSeek returned a non-JSON response body', status);
  }

  const choice = data.choices?.[0];
  return {
    content: choice?.message?.content ?? '',
    finishReason: choice?.finish_reason ?? null,
  };
}

// Takes everything from the first "{" to the last "}", which drops markdown fences.
function extractJson(text: string): string {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return start !== -1 && end > start ? text.slice(start, end + 1) : text.trim();
}

function parseAndValidate<T>(
  content: string,
  schema: z.ZodType<T>,
): { ok: true; data: T } | { ok: false; error: string } {
  let value: unknown;

  try {
    value = JSON.parse(extractJson(content));
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${(err as Error).message}` };
  }

  const result = schema.safeParse(value);
  return result.success
    ? { ok: true, data: result.data }
    : { ok: false, error: z.prettifyError(result.error) };
}

export async function callDeepSeekJSON<T>(opts: {
  system: string;
  user: string;
  schema: z.ZodType<T>;
  temperature?: number;
  maxRetries?: number;
}): Promise<T> {
  const { system, user, schema, temperature = 0.2, maxRetries = 2 } = opts;
  const shape = JSON.stringify(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }));

  const messages: Message[] = [
    {
      role: 'system',
      content: `${system}\n\nReply with only a JSON object matching this JSON Schema:\n${shape}`,
    },
    { role: 'user', content: user },
  ];

  let lastError = 'no attempts made';

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const { content, finishReason } = await complete(messages, temperature, true);
    const result = parseAndValidate(content, schema);

    if (result.ok) {
      return result.data;
    }

    lastError =
      finishReason === 'length' ? `Output was cut off. ${result.error}` : result.error;
    console.warn(`DeepSeek attempt ${attempt + 1} rejected: ${lastError}`);

    // Show the model its bad answer and the exact error so it can repair it.
    if (content) {
      messages.push({ role: 'assistant', content });
    }
    messages.push({
      role: 'user',
      content: `Your reply was rejected:\n${lastError}\nSend the corrected JSON object only.`,
    });
  }

  throw new DeepSeekError(
    'invalid_output',
    `No valid JSON after ${maxRetries + 1} attempts. Last error: ${lastError}`,
  );
}

export async function callDeepSeekText(opts: {
  system: string;
  user: string;
  temperature?: number;
}): Promise<string> {
  const { content } = await complete(
    [
      { role: 'system', content: opts.system },
      { role: 'user', content: opts.user },
    ],
    opts.temperature ?? 0.5,
    false,
  );

  if (!content.trim()) {
    throw new DeepSeekError('invalid_output', 'DeepSeek returned an empty reply');
  }

  return content.trim();
}