import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SEC_USER_AGENT,
  EdgarClient,
  getSecUserAgent,
  normalizeSecTicker,
  parseTickerMap,
  type SecTickerEntry,
} from '@/lib/edgar';

const FIXTURE_DIR = path.join(__dirname, 'fixtures', 'edgar');
const TICKERS_JSON = JSON.parse(
  fs.readFileSync(path.join(FIXTURE_DIR, 'company_tickers.json'), 'utf8')
) as Record<string, SecTickerEntry>;
const AAPL_JSON = JSON.parse(
  fs.readFileSync(path.join(FIXTURE_DIR, 'CIK0000320193.json'), 'utf8')
);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Ticker -> CIK mapping', () => {
  it('normalizes tickers with dots to SEC dashes', () => {
    expect(normalizeSecTicker('brk.b')).toBe('BRK-B');
    expect(normalizeSecTicker('BRK-B')).toBe('BRK-B');
    expect(normalizeSecTicker(' aapl ')).toBe('AAPL');
  });

  it('parses real SEC company_tickers.json with 10-digit zero-padded CIKs', () => {
    const map = parseTickerMap(TICKERS_JSON);
    expect(map.get('AAPL')?.cik).toBe('0000320193');
    expect(map.get('BRK-B')?.cik).toBe('0001067983');
    expect(map.get('KO')?.cik).toBe('0000021344');
    expect(map.get('UNKNOWN')).toBeUndefined();
  });

  it('resolves dot tickers (BRK.B) and returns null for unknown tickers', async () => {
    const client = new EdgarClient({ fixtureDir: FIXTURE_DIR });
    expect(await client.lookupCik('AAPL')).toBe('0000320193');
    expect(await client.lookupCik('BRK.B')).toBe('0001067983');
    expect(await client.lookupCik('BRK-B')).toBe('0001067983');
    expect(await client.lookupCik('DOESNOTEXIST')).toBeNull();
  });
});

describe('EdgarClient headers, throttling, caching, and deduplication', () => {
  it('uses SEC_USER_AGENT, and falls back to a placeholder without github.com with a warning', () => {
    vi.stubEnv('SEC_USER_AGENT', '');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(getSecUserAgent()).toBe(DEFAULT_SEC_USER_AGENT);
    expect(DEFAULT_SEC_USER_AGENT).not.toContain('github.com');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();

    vi.stubEnv('SEC_USER_AGENT', 'CustomDev dev@example.com');
    expect(getSecUserAgent()).toBe('CustomDev dev@example.com');
  });

  it('sends required User-Agent and Accept-Encoding headers on every SEC fetch', async () => {
    vi.stubEnv('SEC_USER_AGENT', '');
    const calls: Array<{ url: string; headers: HeadersInit | undefined }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, headers: init?.headers });
      if (url.includes('company_tickers.json')) return jsonResponse(TICKERS_JSON);
      if (url.includes('CIK0000320193.json')) return jsonResponse(AAPL_JSON);
      return jsonResponse({}, 404);
    });

    const client = new EdgarClient({
      fetchImpl: mockFetch as unknown as typeof fetch,
      minIntervalMs: 0,
      fixtureDir: null,
    });

    const res = await client.fetchFundamentals('AAPL');
    expect(res?.cik).toBe('0000320193');
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      const h = call.headers as Record<string, string>;
      expect(h['User-Agent']).toBe(DEFAULT_SEC_USER_AGENT);
      expect(h['Accept-Encoding']).toBe('gzip, deflate');
    }
  });

  it('serializes and throttles outbound SEC requests by at least minIntervalMs', async () => {
    const startTimes: number[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      startTimes.push(Date.now());
      const url = String(input);
      if (url.includes('company_tickers.json')) return jsonResponse(TICKERS_JSON);
      return jsonResponse(AAPL_JSON);
    });

    const client = new EdgarClient({
      fetchImpl: mockFetch as unknown as typeof fetch,
      minIntervalMs: 40,
      fixtureDir: null,
    });

    await client.fetchFundamentals('AAPL');
    expect(startTimes).toHaveLength(2);
    // Allow 5ms timer jitter
    expect(startTimes[1] - startTimes[0]).toBeGreaterThanOrEqual(35);
  });

  it('caches parsed facts and deduplicates concurrent requests for the same ticker/CIK', async () => {
    let nowMs = 1_000_000;
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      await new Promise((r) => setTimeout(r, 10));
      const url = String(input);
      if (url.includes('company_tickers.json')) return jsonResponse(TICKERS_JSON);
      return jsonResponse(AAPL_JSON);
    });

    const client = new EdgarClient({
      fetchImpl: mockFetch as unknown as typeof fetch,
      minIntervalMs: 0,
      factsTtlMs: 1_000,
      tickerMapTtlMs: 10_000,
      now: () => nowMs,
      fixtureDir: null,
    });

    // Concurrent calls should deduplicate both ticker map and companyfacts fetches.
    const [a, b] = await Promise.all([
      client.fetchFundamentals('AAPL'),
      client.fetchFundamentals('aapl'),
    ]);
    expect(a?.cik).toBe('0000320193');
    expect(b?.cik).toBe('0000320193');
    expect(mockFetch).toHaveBeenCalledTimes(2); // 1 ticker map + 1 companyfacts

    // Synchronous cache peek returns cached object without network I/O.
    expect(client.getCachedFundamentals('AAPL')?.cik).toBe('0000320193');

    // Subsequent call within TTL uses cache (no new fetch).
    nowMs += 500;
    await client.fetchFundamentals('AAPL');
    expect(mockFetch).toHaveBeenCalledTimes(2);

    // After facts TTL expires, companyfacts is re-fetched (ticker map still cached).
    nowMs += 1_000;
    expect(client.getCachedFundamentals('AAPL')).toBeUndefined();
    await client.fetchFundamentals('AAPL');
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it('treats non-200 responses and network errors as unavailable and caches negatively', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('company_tickers.json')) return jsonResponse(TICKERS_JSON);
      return jsonResponse({ error: 'Forbidden' }, 403);
    });

    const client = new EdgarClient({
      fetchImpl: mockFetch as unknown as typeof fetch,
      minIntervalMs: 0,
      fixtureDir: null,
    });

    expect(await client.fetchFundamentals('AAPL')).toBeNull();
    expect(client.getCachedFundamentals('AAPL')).toBeNull();
    // Second call hits negative cache instead of hammering SEC again.
    expect(await client.fetchFundamentals('AAPL')).toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(2); // 1 ticker map + 1 failed companyfacts
  });

  it('reads companyfacts from fixtureDir without making HTTP calls', async () => {
    const mockFetch = vi.fn();
    const client = new EdgarClient({
      fetchImpl: mockFetch as unknown as typeof fetch,
      fixtureDir: FIXTURE_DIR,
    });

    const msft = await client.fetchFundamentals('MSFT');
    expect(msft?.entityName).toBe('MICROSOFT CORP');
    expect(msft?.annual.length).toBeGreaterThanOrEqual(5);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
