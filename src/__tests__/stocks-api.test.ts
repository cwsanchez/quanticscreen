import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as fetchRoute } from '@/app/api/stocks/fetch/route';
import { GET as historyRoute } from '@/app/api/stocks/history/route';
import { GET as processRoute, POST as customProcessRoute } from '@/app/api/stocks/process/route';
import { GET as searchRoute } from '@/app/api/stocks/search/route';
import { clearMarketCache } from '@/lib/market-cache';
import { fetchPriceHistory, fetchStockMetrics, searchTickers } from '@/lib/yahoo';
import type { ScreenerResult, StockFetchResponse } from '@/types';
import { makeMetrics } from './fixtures';

vi.mock('@/lib/yahoo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/yahoo')>()),
  fetchStockMetrics: vi.fn(),
  fetchPriceHistory: vi.fn(),
  searchTickers: vi.fn(),
}));

const request = (path: string, init?: ConstructorParameters<typeof NextRequest>[1]) =>
  new NextRequest(`http://localhost${path}`, init);
const daysAgo = (n: number) =>
  new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

beforeEach(() => {
  clearMarketCache();
  vi.mocked(fetchPriceHistory).mockResolvedValue([{ date: daysAgo(1), close: 1 }]);
  vi.mocked(fetchStockMetrics).mockImplementation(async (ticker) =>
    ticker === 'AAPL'
      ? makeMetrics({ Ticker: 'AAPL', 'Current Price': 200, Sector: 'Information Technology' })
      : null
  );
  vi.mocked(searchTickers).mockResolvedValue([]);
});

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  clearMarketCache();
});

describe('GET /api/stocks/fetch', () => {
  const get = async (query: string) => {
    const res = await fetchRoute(request(`/api/stocks/fetch?${query}`));
    return { status: res.status, body: await res.json() };
  };
  const price = (body: { processed: { metrics: Record<string, unknown> } }) =>
    body.processed.metrics['Current Price'];

  it.each(['', 'ticker=', 'ticker=not%20valid', 'ticker=ABCDEFGHIJKLM'])(
    'returns 400 for "%s"',
    async (query) => {
      expect((await get(query)).status).toBe(400);
      expect(fetchStockMetrics).not.toHaveBeenCalled();
    }
  );

  it('fetches and caches an on-demand ticker outside the curated universe', async () => {
    vi.mocked(fetchStockMetrics).mockImplementation(async (ticker) =>
      ticker === 'SHOP'
        ? makeMetrics({ Ticker: 'SHOP', 'Current Price': 115, Sector: 'Information Technology' })
        : null
    );

    const first = await get('ticker=shop&factors=false');
    expect(first.status).toBe(200);
    expect(fetchStockMetrics).toHaveBeenCalledWith('SHOP');
    expect(first.body).toMatchObject({ stale: false, cooldown: false });
    expect(price(first.body)).toBe(115);

    // Second request within 24h serves from cache without calling Yahoo again.
    vi.mocked(fetchStockMetrics).mockClear();
    const second = await get('ticker=SHOP&factors=false');
    expect(second.status).toBe(200);
    expect(fetchStockMetrics).not.toHaveBeenCalled();
    expect(price(second.body)).toBe(115);
  });

  it('enforces a 15-minute refresh cooldown and refreshes once cooldown passes', async () => {
    vi.useFakeTimers();
    const baseTime = new Date('2026-12-30T12:00:00.000Z');
    vi.setSystemTime(baseTime);

    vi.mocked(fetchStockMetrics).mockResolvedValueOnce(
      makeMetrics({
        Ticker: 'AAPL',
        'Current Price': 100,
        fetch_timestamp: baseTime.toISOString(),
      })
    );

    const initial = await get('ticker=AAPL&factors=false');
    expect(initial.status).toBe(200);
    expect(price(initial.body)).toBe(100);

    // 14 minutes later -> cooldown active
    vi.setSystemTime(new Date(baseTime.getTime() + 14 * 60_000));
    vi.mocked(fetchStockMetrics).mockClear();
    const cooled = await get('ticker=AAPL&factors=false&refresh=true');
    expect(fetchStockMetrics).not.toHaveBeenCalled();
    expect(cooled.body).toMatchObject({ stale: false, cooldown: true });
    expect(price(cooled.body)).toBe(100);

    // 16 minutes later -> refreshes live
    const refreshTime = new Date(baseTime.getTime() + 16 * 60_000);
    vi.setSystemTime(refreshTime);
    vi.mocked(fetchStockMetrics).mockResolvedValueOnce(
      makeMetrics({
        Ticker: 'AAPL',
        'Current Price': 200,
        fetch_timestamp: refreshTime.toISOString(),
      })
    );
    const refreshed = await get('ticker=AAPL&factors=false&refresh=true');
    expect(fetchStockMetrics).toHaveBeenCalledWith('AAPL');
    expect(refreshed.body).toMatchObject({ stale: false, cooldown: false });
    expect(price(refreshed.body)).toBe(200);
  });

  it('serves previously cached metrics as stale when Yahoo fails on refresh', async () => {
    vi.useFakeTimers();
    const baseTime = new Date('2026-12-30T12:00:00.000Z');
    vi.setSystemTime(baseTime);

    vi.mocked(fetchStockMetrics).mockResolvedValueOnce(
      makeMetrics({
        Ticker: 'AAPL',
        'Current Price': 100,
        fetch_timestamp: baseTime.toISOString(),
      })
    );
    await get('ticker=AAPL&factors=false');

    // Past 24h TTL and Yahoo fails -> returns last known metrics with stale: true
    vi.setSystemTime(new Date(baseTime.getTime() + 25 * 60 * 60_000));
    vi.mocked(fetchStockMetrics).mockResolvedValue(null);
    const { status, body } = await get('ticker=AAPL&factors=false');
    expect(status).toBe(200);
    expect(body).toMatchObject({ stale: true, cooldown: false });
    expect(price(body)).toBe(100);
  });

  it('returns 404 when Yahoo fails and nothing is cached', async () => {
    vi.mocked(fetchStockMetrics).mockResolvedValue(null);
    expect((await get('ticker=AAPL&factors=false')).status).toBe(404);
  });

  describe('factor scores', () => {
    const roe = (body: StockFetchResponse) => body.factors?.breakdown.quality.metrics[0];

    beforeEach(() => {
      vi.mocked(fetchStockMetrics).mockImplementation(async (ticker) => {
        if (ticker === 'AAPL') return makeMetrics({ Ticker: 'AAPL', ROE: 30 });
        if (ticker === 'MSFT') return makeMetrics({ Ticker: 'MSFT', ROE: 20 });
        return null;
      });
    });

    it('ranks the current metrics against the cached universe peers', async () => {
      const { body } = await get('ticker=AAPL');
      expect(roe(body)).toMatchObject({ value: 30, percentile: 75, median: 25, peer_count: 2 });
      expect(body.factors.summary.composite).toBe(75);
    });

    it('includes an out-of-universe stock in its own peer group when universe is empty', async () => {
      vi.mocked(fetchStockMetrics).mockImplementation(async (ticker) =>
        ticker === 'SHOP' ? makeMetrics({ Ticker: 'SHOP', ROE: 25 }) : null
      );
      expect(roe((await get('ticker=SHOP')).body)).toMatchObject({
        percentile: 50,
        peer_count: 1,
      });
    });

    it('is null for ETFs and when opted out, without loading the universe', async () => {
      expect((await get('ticker=AAPL&factors=false')).body.factors).toBeNull();
      expect(fetchStockMetrics).toHaveBeenCalledTimes(1);

      vi.mocked(fetchStockMetrics).mockClear();
      vi.mocked(fetchStockMetrics).mockResolvedValueOnce(
        makeMetrics({ Ticker: 'SPY', quoteType: 'ETF', Beta: 1 })
      );
      expect((await get('ticker=SPY')).body.factors).toBeNull();
      expect(fetchStockMetrics).toHaveBeenCalledTimes(1);
    });
  });
});

describe('GET & POST /api/stocks/process', () => {
  beforeEach(() => {
    vi.mocked(fetchStockMetrics).mockImplementation(async (ticker) => {
      if (ticker === 'AAPL') return makeMetrics({ Ticker: 'AAPL', Sector: 'Technology', ROE: 30 });
      if (ticker === 'MSFT') return makeMetrics({ Ticker: 'MSFT', Sector: 'Technology', ROE: 20 });
      if (ticker === 'JPM') return makeMetrics({ Ticker: 'JPM', Sector: 'Financial Services' });
      return null;
    });
  });

  it('adds factor scores, composite, coverage, and sorted sectors to each result', async () => {
    const res = await processRoute(request('/api/stocks/process'));
    expect(res.status).toBe(200);
    const { results, sectors } = (await res.json()) as {
      results: ScreenerResult[];
      sectors: string[];
    };
    const factors = Object.fromEntries(results.map((r) => [r.metrics.Ticker, r.factors]));

    expect(sectors).toEqual(['Financial Services', 'Technology']);
    expect(factors.AAPL.scores).toMatchObject({ quality: 75, value: null });
    expect(factors.AAPL).toMatchObject({ composite: 75, coverage: { available: 1, total: 5 } });
    expect(factors.MSFT.composite).toBe(25);
    expect(factors.JPM).toMatchObject({ composite: null, coverage: { available: 0, total: 5 } });
  });

  it('scores the cached universe with custom builder weights via POST', async () => {
    const res = await customProcessRoute(
      request('/api/stocks/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          weights: { ROE: 100 },
          metrics: ['ROE'],
          logic: {},
        }),
      })
    );
    expect(res.status).toBe(200);
    const { results } = (await res.json()) as { results: ScreenerResult[] };
    expect(results).toHaveLength(3);
    expect(results[0].metrics.Ticker).toBe('AAPL');
  });
});

describe('GET /api/stocks/history', () => {
  const get = (range: string, ticker = 'AAPL') =>
    historyRoute(request(`/api/stocks/history?ticker=${ticker}&range=${range}`));

  it('returns 400 for an invalid ticker or range', async () => {
    expect((await get('1Y', 'not%20valid')).status).toBe(400);
    expect((await get('2Y')).status).toBe(400);
  });

  it('fetches live for non-cached ranges (1D, 1W, 5Y, Max)', async () => {
    for (const range of ['1D', '1W', '5Y', 'Max']) {
      const res = await get(range);
      expect(res.status).toBe(200);
      expect((await res.json()).fresh).toBe(true);
    }
    expect(fetchPriceHistory).toHaveBeenCalledTimes(4);
  });

  it('caches the 1Y series and trims subsets (1M/3M/6M/1Y) cleanly without re-fetching', async () => {
    const oldPoint = { date: daysAgo(200), close: 1 };
    const midPoint = { date: daysAgo(60), close: 1.5 };
    const recentPoint = { date: daysAgo(10), close: 2 };
    vi.mocked(fetchPriceHistory).mockResolvedValue([oldPoint, midPoint, recentPoint]);

    const first = await (await get('1Y')).json();
    expect(first).toMatchObject({ fresh: true, range: '1Y' });
    expect(first.history).toEqual([oldPoint, midPoint, recentPoint]);
    expect(fetchPriceHistory).toHaveBeenCalledTimes(1);
    expect(fetchPriceHistory).toHaveBeenCalledWith('AAPL', '1Y');

    const oneMonth = await (await get('1M')).json();
    expect(oneMonth).toMatchObject({ fresh: false, range: '1M' });
    expect(oneMonth.history).toEqual([recentPoint]);

    const threeMonth = await (await get('3M')).json();
    expect(threeMonth).toMatchObject({ fresh: false, range: '3M' });
    expect(threeMonth.history).toEqual([midPoint, recentPoint]);

    expect(fetchPriceHistory).toHaveBeenCalledTimes(1);
  });
});

describe('GET /api/stocks/search', () => {
  it('trims and caps the query', async () => {
    await searchRoute(request(`/api/stocks/search?q=%20%20${'a'.repeat(100)}`));
    expect(searchTickers).toHaveBeenCalledWith('a'.repeat(64));
  });

  it('skips Yahoo for a blank query', async () => {
    const res = await searchRoute(request('/api/stocks/search?q=%20%20'));
    expect(await res.json()).toEqual([]);
    expect(searchTickers).not.toHaveBeenCalled();
  });
});
