import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { Browser } from 'playwright-chromium';
import { z } from 'zod';
import { env } from '../config/env.js';

const DEFAULT_TIMEOUT_MS = 15_000;
const EXTRACT_TIMEOUT_MS = 15_000;
const EXTRACT_URL = 'https://api.tavily.com/extract';
const MAX_TEXT_CHARS = 12_000;
const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// invalid/blocked = the caller's fault (HTTP 400). fetch = the page failed (HTTP 502).
export class BrowserWorkerError extends Error {
  constructor(
    public readonly kind: 'invalid' | 'blocked' | 'fetch',
    message: string,
  ) {
    super(message);
    this.name = 'BrowserWorkerError';
  }
}

export interface PageContext {
  url: string;
  finalUrl: string;
  title: string;
  cleanText: string;
  screenshotBase64?: string;
  fetchedAt: string;
}

export interface FetchPageOptions {
  url: string;
  takeScreenshot?: boolean;
  timeoutMs?: number;
}

// ---------- SSRF protection ----------

function ipv4Blocked(ip: string): boolean {
  const p = ip.split('.').map(Number);
  const a = p[0] ?? -1;
  const b = p[1] ?? -1;
  return (
    a === 0 || // "this" network, includes 0.0.0.0
    a === 10 ||
    a === 127 || // loopback
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 192 && b === 0 && p[2] === 0) ||
    a >= 224 // multicast and reserved
  );
}

// Expands any IPv6 text form into 8 numbers. Returns null if it cannot parse.
function expandV6(ip: string): number[] | null {
  let s = (ip.split('%')[0] ?? '').toLowerCase();
  const dotted = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const q = (dotted[1] ?? '').split('.').map(Number);
    const hi = (((q[0] ?? 0) << 8) | (q[1] ?? 0)).toString(16);
    const lo = (((q[2] ?? 0) << 8) | (q[3] ?? 0)).toString(16);
    s = `${s.slice(0, s.length - (dotted[1] ?? '').length)}${hi}:${lo}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 0) return null;
  const fill = halves.length === 2 ? Array<string>(missing).fill('0') : [];
  const groups = [...head, ...fill, ...tail].map((g) => parseInt(g, 16));
  const ok = groups.length === 8 && groups.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff);
  return ok ? groups : null;
}

function ipv6Blocked(ip: string): boolean {
  const g = expandV6(ip);
  if (!g) return true; // cannot parse = block
  const at = (i: number) => g[i] ?? 0;
  const firstFiveZero = [0, 1, 2, 3, 4].every((i) => at(i) === 0);
  const v4 = `${at(6) >> 8}.${at(6) & 255}.${at(7) >> 8}.${at(7) & 255}`;

  if (g.every((n) => n === 0)) return true; // ::
  if ([0, 1, 2, 3, 4, 5, 6].every((i) => at(i) === 0) && at(7) === 1) return true; // ::1
  if ((at(0) & 0xfe00) === 0xfc00) return true; // fc00::/7 private
  if ((at(0) & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((at(0) & 0xffc0) === 0xfec0) return true; // old site-local
  if ((at(0) & 0xff00) === 0xff00) return true; // multicast
  if (firstFiveZero && at(5) === 0xffff) return ipv4Blocked(v4); // ::ffff:a.b.c.d
  if (firstFiveZero && at(5) === 0) return ipv4Blocked(v4); // old IPv4-compatible form
  if (at(0) === 0x64 && at(1) === 0xff9b) return ipv4Blocked(v4); // NAT64
  return false;
}

function isBlockedIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return ipv4Blocked(ip);
  if (v === 6) return ipv6Blocked(ip);
  return true;
}

// Throws unless the URL is http(s) and every address it resolves to is public.
// `checked` caches hostnames already cleared during one fetch.
export async function assertPublicUrl(raw: string, checked = new Set<string>()): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BrowserWorkerError('invalid', 'Invalid URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BrowserWorkerError('invalid', 'Only http and https URLs are allowed.');
  }
  if (url.username || url.password) {
    throw new BrowserWorkerError('invalid', 'URLs with credentials are not allowed.');
  }

  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  const blocked = new BrowserWorkerError(
    'blocked',
    'That address is not allowed (private or local network).',
  );
  if (!host) throw new BrowserWorkerError('invalid', 'Invalid URL.');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw blocked;
  }
  if (checked.has(host)) return url;

  if (isIP(host)) {
    if (isBlockedIp(host)) throw blocked;
  } else {
    let addrs: { address: string }[];
    try {
      addrs = await lookup(host, { all: true, verbatim: true });
    } catch {
      throw new BrowserWorkerError('fetch', `Could not resolve ${host}.`);
    }
    if (addrs.length === 0 || addrs.some((a) => isBlockedIp(a.address))) throw blocked;
  }
  checked.add(host);
  return url;
}

// ---------- Page text cleanup ----------

// Runs inside the page. Kept as a string so this file needs no "dom" lib in tsconfig.
const EXTRACT_SCRIPT = `(() => {
  document.querySelectorAll('script,style,noscript,svg,nav,footer,aside,template,iframe')
    .forEach((el) => el.remove());
  document.querySelectorAll('body *').forEach((el) => {
    const s = getComputedStyle(el);
    if (el.hidden || s.display === 'none' || s.visibility === 'hidden') el.remove();
  });
  return { title: document.title || '', text: (document.body && document.body.innerText) || '' };
})()`;

function cleanWhitespace(text: string): string {
  return text
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT_CHARS);
}

// ---------- Hosted path: Tavily Extract (Vercel has no browser) ----------

const extractSchema = z.object({
  results: z
    .array(z.object({ url: z.string().nullish(), raw_content: z.string().nullish() }))
    .nullish(),
  failed_results: z
    .array(z.object({ url: z.string().nullish(), error: z.string().nullish() }))
    .nullish(),
});

function usesTavilyExtract(): boolean {
  return process.env.VERCEL === '1' || process.env.USE_TAVILY_EXTRACT === '1';
}

// A heading line if the text starts with one, otherwise "hostname/path".
function titleFromText(text: string, finalUrl: URL): string {
  const first = text.split('\n').find((line) => line.trim() !== '')?.trim() ?? '';
  if (first.startsWith('#')) {
    const heading = first.replace(/^#+\s*/, '').trim();
    if (heading && heading.length <= 120) return heading;
  }
  const path = finalUrl.pathname.replace(/\/+$/, '');
  return `${finalUrl.hostname}${path}`.slice(0, 200);
}

async function extractWithTavily(startUrl: string): Promise<PageContext> {
  if (!env.tavilyApiKey) {
    throw new BrowserWorkerError('fetch', 'Page fetching needs TAVILY_API_KEY on this server.');
  }

  let status: number;
  let bodyText: string;
  try {
    const res = await fetch(EXTRACT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.tavilyApiKey}`,
      },
      body: JSON.stringify({ urls: [startUrl], extract_depth: 'basic', format: 'text' }),
      signal: AbortSignal.timeout(EXTRACT_TIMEOUT_MS),
    });
    status = res.status;
    bodyText = await res.text();
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'TimeoutError';
    throw new BrowserWorkerError(
      'fetch',
      timedOut ? 'Timed out fetching the page.' : 'Could not reach the page extraction service.',
    );
  }

  if (status !== 200) {
    console.warn(`Tavily extract returned ${status}: ${bodyText.slice(0, 200)}`);
    throw new BrowserWorkerError('fetch', `Page extraction failed (HTTP ${status}).`);
  }

  let json: unknown;
  try {
    json = JSON.parse(bodyText);
  } catch {
    throw new BrowserWorkerError('fetch', 'Page extraction returned an unreadable response.');
  }
  const parsed = extractSchema.safeParse(json);
  if (!parsed.success) {
    throw new BrowserWorkerError('fetch', 'Page extraction returned an unexpected response.');
  }

  // Tavily can answer HTTP 200 with an empty "results" and the reason in "failed_results".
  const hit = parsed.data.results?.[0];
  const text = cleanWhitespace(hit?.raw_content ?? '');
  if (!hit || !text) {
    const why = parsed.data.failed_results?.[0]?.error?.trim();
    throw new BrowserWorkerError(
      'fetch',
      why ? `Could not read the page: ${why.slice(0, 200)}` : 'Could not read the page.',
    );
  }

  let finalUrl = new URL(startUrl);
  if (hit.url) {
    try {
      const candidate = new URL(hit.url);
      if (candidate.protocol === 'http:' || candidate.protocol === 'https:') finalUrl = candidate;
    } catch {
      // keep the URL the user gave
    }
  }

  return {
    url: startUrl,
    finalUrl: finalUrl.href,
    title: titleFromText(text, finalUrl),
    cleanText: text,
    fetchedAt: new Date().toISOString(),
  };
}

// ---------- Local path: Playwright ----------

async function scrape(
  browser: Browser,
  startUrl: string,
  takeScreenshot: boolean,
  timeoutMs: number,
  checked: Set<string>,
): Promise<PageContext> {
  const context = await browser.newContext({
    userAgent: USER_AGENT,
    viewport: { width: 1366, height: 768 },
    serviceWorkers: 'block', // so every request passes through our route check
    acceptDownloads: false,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(timeoutMs);

  let blockedNav: BrowserWorkerError | null = null;

  // Runs for EVERY request, including redirect hops and subresources.
  await context.route('**/*', async (route) => {
    const req = route.request();
    try {
      const type = req.resourceType();
      if (type === 'media' || type === 'font' || (type === 'image' && !takeScreenshot)) {
        await route.abort();
        return;
      }
      await assertPublicUrl(req.url(), checked);
      await route.continue();
    } catch (err) {
      if (err instanceof BrowserWorkerError && req.isNavigationRequest()) blockedNav = err;
      await route.abort().catch(() => {});
    }
  });

  let status = 0;
  try {
    const response = await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    status = response?.status() ?? 0;
  } catch (err) {
    if (blockedNav) throw blockedNav;
    throw new BrowserWorkerError(
      'fetch',
      `Could not load the page: ${err instanceof Error ? err.message.split('\n')[0] : 'unknown error'}`,
    );
  }
  if (blockedNav) throw blockedNav;
  if (status >= 400) throw new BrowserWorkerError('fetch', `The page returned HTTP ${status}.`);

  await page.waitForLoadState('load', { timeout: 4_000 }).catch(() => {});

  // Re-check where we actually ended up after redirects.
  const finalUrl = page.url();
  await assertPublicUrl(finalUrl, checked);

  // Screenshot first: the cleanup below deletes parts of the page.
  let screenshotBase64: string | undefined;
  if (takeScreenshot) {
    const shot = await page.screenshot({ type: 'jpeg', quality: 70, fullPage: false });
    screenshotBase64 = shot.toString('base64');
  }

  const extracted = await page.evaluate<{ title: string; text: string }>(EXTRACT_SCRIPT);
  const title = extracted.title.trim() || new URL(finalUrl).hostname;

  return {
    url: startUrl,
    finalUrl,
    title,
    cleanText: cleanWhitespace(extracted.text),
    ...(screenshotBase64 ? { screenshotBase64 } : {}),
    fetchedAt: new Date().toISOString(),
  };
}

export async function fetchPageContext(opts: FetchPageOptions): Promise<PageContext> {
  const timeoutMs = Math.min(Math.max(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1_000), 30_000);
  const checked = new Set<string>();
  const start = await assertPublicUrl(opts.url, checked); // fails fast, in every environment

  if (usesTavilyExtract()) {
    console.info('page fetch: Tavily Extract (no browser)');
    return extractWithTavily(start.href);
  }

  let browser: Browser | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Loaded only here, so a serverless cold start never pays for Playwright.
    const { chromium } = await import('playwright-chromium');
    browser = await chromium.launch({ headless: true, timeout: 10_000 });
    const work = scrape(browser, start.href, opts.takeScreenshot === true, timeoutMs, checked);
    work.catch(() => {}); // if the deadline wins, don't leave an unhandled rejection behind
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new BrowserWorkerError('fetch', 'Timed out fetching the page.')),
        timeoutMs + 5_000,
      );
    });
    return await Promise.race([work, deadline]);
  } catch (err) {
    if (err instanceof BrowserWorkerError) throw err;
    throw new BrowserWorkerError(
      'fetch',
      `Browser fetch failed: ${err instanceof Error ? err.message.split('\n')[0] : 'unknown error'}`,
    );
  } finally {
    clearTimeout(timer);
    await browser?.close().catch(() => {}); // always runs: success, error or timeout
  }
}