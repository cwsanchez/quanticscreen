import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/cron/route';
import * as db from '@/lib/db';
import { getLastCloseDate } from '@/lib/market';
import { fetchStockMetrics } from '@/lib/yahoo';
import { PRIORITIZED_TICKERS } from '@/lib/tickers';
import { makeMetrics } from './fixtures';

vi.mock('@/lib/db');
vi.mock('@/lib/yahoo');
vi.mock('@/lib/utils', () => ({ sleep: vi.fn(), randomInt: () => 0 }));

const request = (authorization?: string) =>
  new NextRequest('http://localhost/api/cron', {
    headers: authorization ? { authorization } : {},
  });

beforeEach(() => {
  vi.mocked(db.getAllTickers).mockResolvedValue([]);
  vi.mocked(db.getLatestFetchTimes).mockResolvedValue(new Map());
  vi.mocked(db.getRecentlyViewedTickers).mockResolvedValue([]);
  vi.mocked(db.saveMetrics).mockResolvedValue(1);
  vi.mocked(fetchStockMetrics).mockImplementation(async (Ticker) => makeMetrics({ Ticker }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe('cron authentication', () => {
  it.each([undefined, ''])('rejects every request when CRON_SECRET is %j', async (secret) => {
    vi.stubEnv('CRON_SECRET', secret);
    for (const auth of [undefined, 'Bearer ', 'Bearer undefined']) {
      expect((await GET(request(auth))).status).toBe(401);
    }
    expect(db.getAllTickers).not.toHaveBeenCalled();
  });

  it('rejects a missing or wrong token', async () => {
    vi.stubEnv('CRON_SECRET', 'secret');
    for (const auth of [undefined, 'Bearer wrong', 'secret']) {
      expect((await GET(request(auth))).status).toBe(401);
    }
    expect(db.getAllTickers).not.toHaveBeenCalled();
  });
});

describe('cron run', () => {
  const fetched = () => vi.mocked(fetchStockMetrics).mock.calls.map(([ticker]) => ticker);

  beforeEach(() => vi.stubEnv('CRON_SECRET', 'secret'));

  it('populates missing tickers in priority order', async () => {
    const res = await GET(request('Bearer secret'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ populated: 15, refreshed: 0 });
    expect(fetched()).toEqual(PRIORITIZED_TICKERS.slice(0, 15));
    expect(db.pruneOldMetrics).toHaveBeenCalled();
  });

  it('refreshes recently viewed tickers first, then the oldest, skipping fresh ones', async () => {
    const [fresh, newer, older] = PRIORITIZED_TICKERS;
    vi.mocked(db.getAllTickers).mockResolvedValue([...PRIORITIZED_TICKERS, 'VIEWED']);
    vi.mocked(db.getRecentlyViewedTickers).mockResolvedValue(['VIEWED']);
    const times = new Map(PRIORITIZED_TICKERS.map((t) => [t, new Date().toISOString()]));
    times.set(newer, '2020-02-01T00:00:00Z');
    times.set(older, '2020-01-01T00:00:00Z');
    times.set('VIEWED', '2020-03-01T00:00:00Z');
    vi.mocked(db.getLatestFetchTimes).mockResolvedValue(times);

    const res = await GET(request('Bearer secret'));
    expect(await res.json()).toMatchObject({ populated: 0, refreshed: 3 });
    expect(fetched()).toEqual(['VIEWED', older, newer]);
    expect(fetched()).not.toContain(fresh);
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
