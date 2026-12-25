import 'dotenv/config';

const BASE = process.env.TEST_BASE_URL ?? `http://localhost:${process.env.PORT ?? 5000}`;
const TOTAL_LIMIT_MS = 35_000;

interface TestReceipt {
  action: string;
  signal_summary: string;
  source_url: string | null;
  verbatim_quote: string | null;
}

interface TestReply {
  assistantEventId: string;
  reply: string;
  receipts: TestReceipt[];
  agent_research?: { mode: string; queries: string[]; pages_read: unknown[] } | null;
}

interface TestHistory {
  events: Array<{ id: string; metadata: Record<string, unknown> }>;
  receipts: Array<{ response_event_id: string; source_url: string | null }>;
}

let failures = 0;

function check(ok: boolean, label: string): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures++;
}

async function send(content: string): Promise<TestReply> {
  console.log(`\n> ${content}`);
  const started = Date.now();
  const res = await fetch(`${BASE}/api/thread`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as TestReply;
  console.log(`  ${((Date.now() - started) / 1000).toFixed(1)}s | ${data.reply.slice(0, 140)}`);
  return data;
}

const startsWith = (data: TestReply, prefix: string) =>
  data.receipts.filter((r) => r.signal_summary.startsWith(prefix));

async function main(): Promise<void> {
  if (!process.env.DEV_BYPASS_USER_ID) {
    console.warn('DEV_BYPASS_USER_ID is not set: requests will probably be rejected.');
  }
  const started = Date.now();

  const fast = await send('hey, just checking in');
  check(!fast.agent_research, 'fast: no agent_research');
  check(fast.receipts.every((r) => !r.source_url), 'fast: no web receipts');

  const quick = await send('what is the latest news on DeepSeek today?');
  check(!quick.agent_research, 'quick: no agent_research');
  check(startsWith(quick, 'Searched web:').length > 0, 'quick: search receipts present');
  check(startsWith(quick, 'Read:').length === 0, 'quick: no pages scraped');

  const message =
    'compare the top 3 free PostgreSQL hosting options for a side project and shortlist the best one based on my rules';
  const deep = await send(message);
  check(deep.agent_research?.mode === 'deep_agent', 'deep: mode is deep_agent');
  check((deep.agent_research?.pages_read.length ?? 0) >= 1, 'deep: at least one page read');
  const read = startsWith(deep, 'Read:');
  check(read.length >= 1 && read.every((r) => r.source_url?.startsWith('http')), 'deep: URL receipts');

  // Every memory write must be quoted from the user's own message.
  const clean = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  const writes = deep.receipts.filter((r) => ['added', 'updated', 'superseded'].includes(r.action));
  check(
    writes.every((r) => r.verbatim_quote && clean(message).includes(clean(r.verbatim_quote))),
    'deep: no memory written from web text',
  );

  const totalMs = Date.now() - started;

  const before = new Date(Date.now() + 60_000).toISOString();
  const res = await fetch(`${BASE}/api/thread/history?before=${encodeURIComponent(before)}&limit=10`);
  if (!res.ok) throw new Error(`history HTTP ${res.status}`);
  const history = (await res.json()) as TestHistory;
  const saved = history.events.find((e) => e.id === deep.assistantEventId);
  check(Boolean(saved?.metadata.agent_research), 'deep: agent_research persisted');
  check(
    history.receipts.filter((r) => r.response_event_id === deep.assistantEventId && r.source_url)
      .length >= 1,
    'deep: URL receipts persisted',
  );

  check(totalMs < TOTAL_LIMIT_MS, `all three turns in ${(totalMs / 1000).toFixed(1)}s (limit 35s)`);
}

main()
  .then(() => {
    console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
    process.exitCode = failures === 0 ? 0 : 1;
  })
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }); 