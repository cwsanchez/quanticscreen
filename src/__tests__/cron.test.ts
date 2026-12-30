import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/cron/route';
import { getLastCloseDate } from '@/lib/market';
import { clearMarketCache, getUniverseMetrics } from '@/lib/market-cache';
import { UNIVERSE_TICKERS } from '@/lib/tickers';
import { fetchStockMetrics } from '@/lib/yahoo';
import { makeMetrics } from './fixtures';

vi.mock('@/lib/yahoo');

const request = (authorization?: string) =>
  new NextRequest('http://localhost/api/cron', {
    headers: authorization ? { authorization } : {},
  });

beforeEach(() => {
  clearMarketCache();
  vi.mocked(fetchStockMetrics).mockImplementation(async (Ticker) =>
    makeMetrics({ Ticker, Sector: 'Information Technology' })
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  clearMarketCache();
});

describe('cron authentication', () => {
  it.each([undefined, ''])('rejects every request when CRON_SECRET is %j', async (secret) => {
    vi.stubEnv('CRON_SECRET', secret);
    for (const auth of [undefined, 'Bearer ', 'Bearer undefined']) {
      expect((await GET(request(auth))).status).toBe(401);
    }
    expect(fetchStockMetrics).not.toHaveBeenCalled();
  });

  it('rejects a missing or wrong token', async () => {
    vi.stubEnv('CRON_SECRET', 'secret');
    for (const auth of [undefined, 'Bearer wrong', 'secret']) {
      expect((await GET(request(auth))).status).toBe(401);
    }
    expect(fetchStockMetrics).not.toHaveBeenCalled();
  });
});

describe('cron cache revalidation and universe warming', () => {
  beforeEach(() => vi.stubEnv('CRON_SECRET', 'secret'));

  it('warms the full curated universe and returns refreshed, failed, universeSize, and refreshedAt', async () => {
    const res = await GET(request('Bearer secret'));
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body).toMatchObject({
      refreshed: UNIVERSE_TICKERS.length,
      failed: 0,
      universeSize: UNIVERSE_TICKERS.length,
      timedOut: false,
    });
    expect(Date.parse(body.refreshedAt)).not.toBeNaN();
    expect(fetchStockMetrics).toHaveBeenCalledTimes(UNIVERSE_TICKERS.length);

    // Subsequent universe read is served from the warmed cache without re-fetching.
    vi.mocked(fetchStockMetrics).mockClear();
    const cached = await getUniverseMetrics();
    expect(cached).toHaveLength(UNIVERSE_TICKERS.length);
    expect(fetchStockMetrics).not.toHaveBeenCalled();
  });

  it('reports partial failures without failing the cron run', async () => {
    const failing = new Set(UNIVERSE_TICKERS.slice(0, 3));
    vi.mocked(fetchStockMetrics).mockImplementation(async (Ticker) => {
      if (failing.has(Ticker)) return null;
      return makeMetrics({ Ticker, Sector: 'Information Technology' });
    });

    const res = await GET(request('Bearer secret'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      refreshed: UNIVERSE_TICKERS.length - 3,
      failed: 3,
      universeSize: UNIVERSE_TICKERS.length,
    });
  });
});

describe('getLastCloseDate', () => {
  it.each([
    ['EDT, after close', '2025-07-15T22:00:00Z', '2025-07-15T20:00:00.000Z'],
    ['EDT, exactly at close', '2025-07-15T20:00:00Z', '2025-07-15T20:00:00.000Z'],
    ['EDT, a second before close', '2025-07-15T19:59:59Z', '2025-07-14T20:00:00.000Z'],
    ['EST, after close', '2025-01-15T22:00:00Z', '2025-01-15T21:00:00.000Z'],
    ['EST, 20:30 UTC is still before close', '2025-01-15T20:30:00Z', '2025-01-14T21:00:00.000Z'],
    ['next UTC day, same New York day', '2025-07-16T02:00:00Z', '2025-07-15T20:00:00.000Z'],
    ['Saturday', '2025-07-19T15:00:00Z', '2025-07-18T20:00:00.000Z'],
    ['Sunday', '2025-01-19T23:00:00Z', '2025-01-17T21:00:00.000Z'],
    ['Monday before close', '2025-07-21T14:00:00Z', '2025-07-18T20:00:00.000Z'],
    ['Monday after spring DST change', '2025-03-10T14:00:00Z', '2025-03-07T21:00:00.000Z'],
    ['Monday after autumn DST change', '2025-11-03T15:00:00Z', '2025-10-31T20:00:00.000Z'],
    ['across a year boundary', '2026-01-01T12:00:00Z', '2025-12-31T21:00:00.000Z'],
  ])('%s', (_name, now, expected) => {
    expect(getLastCloseDate(new Date(now)).toISOString()).toBe(expected);
  });
});
