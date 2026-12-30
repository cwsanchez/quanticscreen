import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as fetchRoute } from '@/app/api/stocks/fetch/route';
import { GET as historyRoute } from '@/app/api/stocks/history/route';
import { GET as processRoute } from '@/app/api/stocks/process/route';
import { GET as searchRoute } from '@/app/api/stocks/search/route';
import * as db from '@/lib/db';
import { fetchPriceHistory, fetchStockMetrics, searchTickers } from '@/lib/yahoo';
import type { ScreenerResult, StockFetchResponse } from '@/types';
import { makeMetrics } from './fixtures';

vi.mock('@/lib/db');
vi.mock('@/lib/yahoo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/yahoo')>()),
  fetchStockMetrics: vi.fn(),
  fetchPriceHistory: vi.fn(),
  searchTickers: vi.fn(),
}));

const request = (path: string) => new NextRequest(`http://localhost${path}`);
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const daysAgo = (n: number) => minutesAgo(n * 24 * 60).slice(0, 10);
const cachedAt = (minutes: number) =>
  makeMetrics({ Ticker: 'AAPL', 'Current Price': 100, fetch_timestamp: minutesAgo(minutes) });

beforeEach(() => {
  vi.mocked(db.getLatestMetrics).mockResolvedValue(null);
  vi.mocked(db.getAllLatestMetrics).mockResolvedValue([]);
  vi.mocked(db.getPriceHistory).mockResolvedValue(null);
  vi.mocked(fetchPriceHistory).mockResolvedValue([{ date: daysAgo(1), close: 1 }]);
  vi.mocked(fetchStockMetrics).mockResolvedValue(
    makeMetrics({ Ticker: 'AAPL', 'Current Price': 200 })
  );
  vi.mocked(searchTickers).mockResolvedValue([]);
});

afterEach(() => vi.resetAllMocks());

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

  it('fetches and stores an unknown ticker', async () => {
    const { body } = await get('ticker=aapl');
    expect(fetchStockMetrics).toHaveBeenCalledWith('AAPL');
    expect(db.saveMetrics).toHaveBeenCalledOnce();
    expect(body).toMatchObject({ stale: false, cooldown: false });
    expect(price(body)).toBe(200);
  });

  it('serves the cache for a day', async () => {
    vi.mocked(db.getLatestMetrics).mockResolvedValue(cachedAt(23 * 60));
    const { body } = await get('ticker=AAPL');
    expect(fetchStockMetrics).not.toHaveBeenCalled();
    expect(body).toMatchObject({ stale: false, cooldown: false });
    expect(price(body)).toBe(100);
  });

  it('enforces a 15-minute refresh cooldown', async () => {
    vi.mocked(db.getLatestMetrics).mockResolvedValue(cachedAt(14));
    const { body } = await get('ticker=AAPL&refresh=true');
    expect(fetchStockMetrics).not.toHaveBeenCalled();
    expect(body).toMatchObject({ stale: false, cooldown: true });
  });

  it('refreshes once the cooldown has passed', async () => {
    vi.mocked(db.getLatestMetrics).mockResolvedValue(cachedAt(16));
    const { body } = await get('ticker=AAPL&refresh=true');
    expect(body).toMatchObject({ stale: false, cooldown: false });
    expect(price(body)).toBe(200);
  });

  it('serves stored metrics of any age as stale when Yahoo fails', async () => {
    vi.mocked(db.getLatestMetrics).mockResolvedValue(cachedAt(60 * 24 * 60));
    vi.mocked(fetchStockMetrics).mockResolvedValue(null);
    const { status, body } = await get('ticker=AAPL');
    expect(status).toBe(200);
    expect(db.getLatestMetrics).toHaveBeenCalledWith('AAPL', null);
    expect(body).toMatchObject({ stale: true, cooldown: false });
    expect(price(body)).toBe(100);
  });

  it('returns 404 when Yahoo fails and nothing is stored', async () => {
    vi.mocked(fetchStockMetrics).mockResolvedValue(null);
    expect((await get('ticker=AAPL')).status).toBe(404);
  });

  describe('factor scores', () => {
    const roe = (body: StockFetchResponse) => body.factors?.breakdown.quality.metrics[0];

    beforeEach(() => {
      vi.mocked(fetchStockMetrics).mockResolvedValue(makeMetrics({ Ticker: 'AAPL', ROE: 30 }));
      vi.mocked(db.getAllLatestMetrics).mockResolvedValue([
        makeMetrics({ Ticker: 'AAPL', ROE: 1 }),
        makeMetrics({ Ticker: 'MSFT', ROE: 20 }),
      ]);
    });

    it('ranks the current metrics against the other stored stocks', async () => {
      const { body } = await get('ticker=AAPL');
      expect(roe(body)).toMatchObject({ value: 30, percentile: 75, median: 25, peer_count: 2 });
      expect(body.factors.summary.composite).toBe(75);
    });

    it('includes a stock that is not stored yet in its own peer group', async () => {
      vi.mocked(db.getAllLatestMetrics).mockResolvedValue([]);
      expect(roe((await get('ticker=AAPL')).body)).toMatchObject({ percentile: 50, peer_count: 1 });
    });

    it('is null for ETFs and when opted out, without loading the other stocks', async () => {
      expect((await get('ticker=AAPL&factors=false')).body.factors).toBeNull();
      vi.mocked(fetchStockMetrics).mockResolvedValue(
        makeMetrics({ Ticker: 'SPY', quoteType: 'ETF', Beta: 1 })
      );
      expect((await get('ticker=SPY')).body.factors).toBeNull();
      expect(db.getAllLatestMetrics).not.toHaveBeenCalled();
    });

    it('still returns the stock when the other stocks cannot be loaded', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(db.getAllLatestMetrics).mockRejectedValue(new Error('down'));
      const { status, body } = await get('ticker=AAPL');
      expect(status).toBe(200);
      expect(body.factors).toBeNull();
      expect(logged).toHaveBeenCalledOnce();
      logged.mockRestore();
    });
  });
});

describe('GET /api/stocks/process', () => {
  it('adds factor scores, composite and coverage to each result', async () => {
    vi.mocked(db.getAllLatestMetrics).mockResolvedValue([
      makeMetrics({ Ticker: 'AAPL', ROE: 30 }),
      makeMetrics({ Ticker: 'MSFT', ROE: 20 }),
      makeMetrics({ Ticker: 'NONE' }),
    ]);
    vi.mocked(db.getUniqueSectors).mockResolvedValue([]);
    const res = await processRoute(request('/api/stocks/process'));
    const { results } = (await res.json()) as { results: ScreenerResult[] };
    const factors = Object.fromEntries(results.map((r) => [r.metrics.Ticker, r.factors]));

    expect(factors.AAPL.scores).toMatchObject({ quality: 75, value: null });
    expect(factors.AAPL).toMatchObject({ composite: 75, coverage: { available: 1, total: 5 } });
    expect(factors.MSFT.composite).toBe(25);
    expect(factors.NONE).toMatchObject({ composite: null, coverage: { available: 0, total: 5 } });
  });
});

describe('GET /api/stocks/history', () => {
  const get = (range: string, ticker = 'AAPL') =>
    historyRoute(request(`/api/stocks/history?ticker=${ticker}&range=${range}`));

  it('returns 400 for an invalid ticker or range', async () => {
    expect((await get('1Y', 'not%20valid')).status).toBe(400);
    expect((await get('2Y')).status).toBe(400);
  });

  it('caches only the 1Y range', async () => {
    for (const range of ['1D', '1W', '1M', '3M', '6M', '5Y', 'Max']) {
      expect((await get(range)).status).toBe(200);
    }
    expect(db.savePriceHistory).not.toHaveBeenCalled();

    await get('1Y');
    expect(db.savePriceHistory).toHaveBeenCalledOnce();
  });

  it('trims the cached year to the requested range', async () => {
    const recent = { date: daysAgo(10), close: 2 };
    vi.mocked(db.getPriceHistory).mockResolvedValue([{ date: daysAgo(200), close: 1 }, recent]);
    expect((await (await get('1M')).json()).history).toEqual([recent]);
    expect((await (await get('1Y')).json()).history).toHaveLength(2);
    expect(fetchPriceHistory).not.toHaveBeenCalled();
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
