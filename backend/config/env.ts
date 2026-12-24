import 'dotenv/config';
import { z } from 'zod';

// An empty line like `DEV_BYPASS_USER_ID=` counts as unset.
const optionalString = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().trim().optional(),
);

// Empty values fall back to the default. Trailing slashes are removed.
const withDefault = (fallback: string) =>
  optionalString.transform((v) => (v ?? fallback).replace(/\/+$/, ''));

// Optional URL: stays undefined when empty. Trailing slashes are removed.
const optionalUrl = optionalString.transform((v) => (v ? v.replace(/\/+$/, '') : undefined));

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  CLERK_PUBLISHABLE_KEY: z.string().min(1, 'CLERK_PUBLISHABLE_KEY is required'),
  CLERK_SECRET_KEY: z.string().min(1, 'CLERK_SECRET_KEY is required'),
  // Fail closed: if NODE_ENV is missing, the dev bypass stays off.
  NODE_ENV: z.enum(['development', 'production', 'test']).default('production'),
  DEV_BYPASS_USER_ID: optionalString,
  FRONTEND_URL: withDefault('http://localhost:5173'),
  DEEPSEEK_API_KEY: optionalString,
  DEEPSEEK_BASE_URL: withDefault('https://api.deepseek.com'),
  DEEPSEEK_MODEL: withDefault('deepseek-flash'),
  TAVILY_API_KEY: optionalString,
  // Level 6.1: proactive scheduler. All optional so local dev boots without them.
  VAPID_PUBLIC_KEY: optionalString,
  VAPID_PRIVATE_KEY: optionalString,
  VAPID_SUBJECT: optionalString,
  QSTASH_TOKEN: optionalString,
  // Region endpoint of your QStash token, e.g. https://qstash-eu-central-1.upstash.io
  QSTASH_URL: optionalUrl,
  QSTASH_CURRENT_SIGNING_KEY: optionalString,
  QSTASH_NEXT_SIGNING_KEY: optionalString,
  BACKEND_PUBLIC_URL: optionalUrl,
  // Level 7.1: fallback name for the same value, used by the MCP server.
  PUBLIC_BACKEND_URL: optionalUrl,
  // Level 6.2: embeddings. All optional: without a key Second falls back to keyword seeds.
  EMBEDDING_PROVIDER: z.preprocess(
    (v) => (typeof v === 'string' ? (v.trim() === '' ? undefined : v.trim().toLowerCase()) : v),
    z.enum(['gemini', 'openai_compat']).default('gemini'),
  ),
  EMBEDDING_API_KEY: optionalString,
  EMBEDDING_MODEL: optionalString,
  EMBEDDING_BASE_URL: optionalUrl,
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const problems = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
  throw new Error(`Invalid environment variables:\n${problems.join('\n')}`);
}

// MCP clients and Clerk need one exact public origin, so this always has a value.
const publicBackendUrl =
  parsed.data.BACKEND_PUBLIC_URL ??
  parsed.data.PUBLIC_BACKEND_URL ??
  (parsed.data.NODE_ENV === 'development'
    ? `http://localhost:${parsed.data.PORT}`
    : 'https://backend-eight-delta-95.vercel.app');

export const env = {
  port: parsed.data.PORT,
  databaseUrl: parsed.data.DATABASE_URL,
  clerkPublishableKey: parsed.data.CLERK_PUBLISHABLE_KEY,
  clerkSecretKey: parsed.data.CLERK_SECRET_KEY,
  nodeEnv: parsed.data.NODE_ENV,
  devBypassUserId: parsed.data.DEV_BYPASS_USER_ID,
  frontendUrl: parsed.data.FRONTEND_URL,
  deepseekApiKey: parsed.data.DEEPSEEK_API_KEY,
  deepseekBaseUrl: parsed.data.DEEPSEEK_BASE_URL,
  deepseekModel: parsed.data.DEEPSEEK_MODEL,
  tavilyApiKey: parsed.data.TAVILY_API_KEY,
  vapidPublicKey: parsed.data.VAPID_PUBLIC_KEY,
  vapidPrivateKey: parsed.data.VAPID_PRIVATE_KEY,
  vapidSubject: parsed.data.VAPID_SUBJECT,
  qstashToken: parsed.data.QSTASH_TOKEN,
  qstashUrl: parsed.data.QSTASH_URL,
  qstashCurrentSigningKey: parsed.data.QSTASH_CURRENT_SIGNING_KEY,
  qstashNextSigningKey: parsed.data.QSTASH_NEXT_SIGNING_KEY,
  backendPublicUrl: parsed.data.BACKEND_PUBLIC_URL,
  publicBackendUrl,
  embeddingProvider: parsed.data.EMBEDDING_PROVIDER,
  embeddingApiKey: parsed.data.EMBEDDING_API_KEY,
  embeddingModel:
    parsed.data.EMBEDDING_MODEL ??
    (parsed.data.EMBEDDING_PROVIDER === 'gemini' ? 'gemini-embedding-001' : 'text-embedding-3-small'),
  embeddingBaseUrl: parsed.data.EMBEDDING_BASE_URL,
};