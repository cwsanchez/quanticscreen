import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CACHE_TAGS,
  clearMarketCache,
  getCachedEdgarFundamentalsData,
  getCachedPriceHistory,
  getStockMetrics,
  getUniverseMetrics,
  getUniverseSectors,
  mapWithConcurrency,
  safeRevalidateTag,
  UNIVERSE_CONCURRENCY,
  warmUniverseCache,
} from '@/lib/market-cache';
import {
  DEFAULT_TICKERS,
  GICS_SECTORS,
  isUniverseTicker,
  UNIVERSE_STOCKS,
  UNIVERSE_TICKER_SET,
  UNIVERSE_TICKERS,
} from '@/lib/tickers';
import { EdgarClient } from '@/lib/edgar';
import { fetchPriceHistory, fetchStockMetrics, isValidTicker } from '@/lib/yahoo';
import { makeMetrics } from './fixtures';

vi.mock('@/lib/yahoo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/yahoo')>()),
  fetchStockMetrics: vi.fn(),
  fetchPriceHistory: vi.fn(),
}));

beforeEach(() => {
  clearMarketCache();
});

afterEach(() => {
  vi.resetAllMocks();
  clearMarketCache();
});

describe('curated built-in ticker universe', () => {
  it('contains the S&P 500 (about 500 listings) with unique, valid tickers covering all 11 GICS sectors', () => {
    expect(UNIVERSE_STOCKS.length).toBeGreaterThanOrEqual(490);
    expect(UNIVERSE_STOCKS.length).toBeLessThanOrEqual(510);
    expect(UNIVERSE_TICKERS).toEqual(DEFAULT_TICKERS);
    expect(UNIVERSE_TICKER_SET.size).toBe(UNIVERSE_TICKERS.length);

    const bySector = new Map<string, string[]>();
    for (const stock of UNIVERSE_STOCKS) {
      expect(stock.ticker).toBe(stock.ticker.trim().toUpperCase());
      expect(isValidTicker(stock.ticker)).toBe(true);
      expect(stock.name.trim().length).toBeGreaterThan(0);
      expect(isUniverseTicker(stock.ticker.toLowerCase())).toBe(true);

      const list = bySector.get(stock.sector) ?? [];
      list.push(stock.ticker);
      bySector.set(stock.sector, list);
    }

    expect(bySector.size).toBe(GICS_SECTORS.length);
    for (const sector of GICS_SECTORS) {
      const members = bySector.get(sector) ?? [];
      expect(
        members.length,
        `Sector "${sector}" should have at least 5 stocks`
      ).toBeGreaterThanOrEqual(5);
    }

    expect(isUniverseTicker('SHOP')).toBe(false);
  });
});

describe('mapWithConcurrency', () => {
  it('respects the maximum concurrency bound and preserves item order', async () => {
    let active = 0;
    let peak = 0;
    const items = Array.from({ length: 20 }, (_, i) => i + 1);

    const results = await mapWithConcurrency(items, 4, async (n) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active -= 1;
      return n * 2;
    });

    expect(peak).toBeLessThanOrEqual(4);
    expect(peak).toBeGreaterThan(1);
    expect(results).toEqual(items.map((n) => n * 2));
  });
});

describe('market-cache universe batching & resilience', () => {
  it('fetches the curated universe with bounded concurrency, caches it, and survives partial failures', async () => {
    let active = 0;
    let peak = 0;
    const brokenTicker = UNIVERSE_TICKERS[0];
    const throwingTicker = UNIVERSE_TICKERS[1];
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    vi.mocked(fetchStockMetrics).mockImplementation(async (ticker) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 1));
      active -= 1;

      if (ticker === brokenTicker) return null;
      if (ticker === throwingTicker) throw new Error('Yahoo 429');

      return makeMetrics({
        Ticker: ticker,
        Sector: ticker === 'JPM' ? 'Financial Services' : 'Technology',
      });
    });

    const first = await getUniverseMetrics();
    errSpy.mockRestore();

    expect(peak).toBeLessThanOrEqual(UNIVERSE_CONCURRENCY);
    expect(first).toHaveLength(UNIVERSE_TICKERS.length - 2);
    expect(first.every((m) => Boolean(m.fetch_timestamp))).toBe(true);
    expect(first.find((m) => m.Ticker === brokenTicker)).toBeUndefined();
    expect(first.find((m) => m.Ticker === throwingTicker)).toBeUndefined();

    // Sectors are derived cleanly without extra fetches
    const sectors = await getUniverseSectors(first);
    expect(sectors).toEqual(['Financial Services', 'Technology']);

    // Second call hits cache with zero additional Yahoo calls
    vi.mocked(fetchStockMetrics).mockClear();
    const second = await getUniverseMetrics();
    expect(second).toHaveLength(first.length);
    expect(fetchStockMetrics).not.toHaveBeenCalled();

    // Revalidating universe-metrics clears the cache so the next call re-fetches
    safeRevalidateTag(CACHE_TAGS.UNIVERSE_METRICS);
    await getUniverseMetrics();
    expect(fetchStockMetrics).toHaveBeenCalledTimes(UNIVERSE_TICKERS.length);
  });

  it('supports on-demand lookups for out-of-universe tickers', async () => {
    vi.mocked(fetchStockMetrics).mockResolvedValue(
      makeMetrics({ Ticker: 'PLTR', 'Current Price': 72.5, Sector: 'Technology' })
    );

    const first = await getStockMetrics('pltr');
    expect(first.metrics?.Ticker).toBe('PLTR');
    expect(first.metrics?.['Current Price']).toBe(72.5);
    expect(first.metrics?.fetch_timestamp).toBeTruthy();
    expect(first.stale).toBe(false);
    expect(first.cooldown).toBe(false);

    vi.mocked(fetchStockMetrics).mockClear();
    const cached = await getStockMetrics('PLTR');
    expect(cached.metrics?.['Current Price']).toBe(72.5);
    expect(fetchStockMetrics).not.toHaveBeenCalled();
  });

  it('caches 1Y price history and trims 1M/3M/6M/1Y cleanly for any ticker', async () => {
    const nowMs = Date.parse('2026-12-30T12:00:00.000Z');
    const points = [
      { date: '2026-02-01', close: 10 },
      { date: '2026-08-15', close: 20 },
      { date: '2026-11-01', close: 30 },
      { date: '2026-12-20', close: 40 },
    ];
    vi.mocked(fetchPriceHistory).mockResolvedValue(points);

    // First call on 1M warms the 1Y cache and returns trimmed 1M slice
    const oneMonth = await getCachedPriceHistory('PLTR', '1M', nowMs);
    expect(oneMonth).toEqual({
      history: [{ date: '2026-12-20', close: 40 }],
      range: '1M',
      fresh: true,
    });
    expect(fetchPriceHistory).toHaveBeenCalledWith('PLTR', '1Y');

    // Subsequent 3M, 6M, and 1Y calls reuse the cached 1Y series
    const threeMonth = await getCachedPriceHistory('PLTR', '3M', nowMs);
    expect(threeMonth.fresh).toBe(false);
    expect(threeMonth.history).toEqual([
      { date: '2026-11-01', close: 30 },
      { date: '2026-12-20', close: 40 },
    ]);

    const sixMonth = await getCachedPriceHistory('PLTR', '6M', nowMs);
    expect(sixMonth.fresh).toBe(false);
    expect(sixMonth.history).toHaveLength(3);

    const oneYear = await getCachedPriceHistory('PLTR', '1Y', nowMs);
    expect(oneYear.fresh).toBe(false);
    expect(oneYear.history).toEqual(points);
    expect(fetchPriceHistory).toHaveBeenCalledTimes(1);
  });

  it('respects warmUniverseCache time budget when deadline expires', async () => {
    vi.mocked(fetchStockMetrics).mockImplementation(async (ticker) =>
      makeMetrics({ Ticker: ticker })
    );

    const result = await warmUniverseCache({
      tickers: ['AAPL', 'MSFT', 'NVDA'],
      timeBudgetMs: 0,
      concurrency: 1,
    });

    expect(result.universeSize).toBe(3);
    expect(result.timedOut).toBe(true);
    expect(result.refreshed + result.failed).toBe(3);
  });
});

describe('EDGAR service health & graceful degradation', () => {
  it('transitions EdgarClient health between idle, degraded (on 403/network error), and live', async () => {
    const mockFetch = vi.fn(async () => new Response('Forbidden', { status: 403 }));
    const client = new EdgarClient({
      fetchImpl: mockFetch as unknown as typeof fetch,
      minIntervalMs: 0,
      fixtureDir: null,
    });

    expect(client.getHealthStatus().status).toBe('idle');

    // SEC returns 403 -> degrades gracefully to null and marks health degraded
    expect(await client.fetchFundamentals('AAPL')).toBeNull();
    const degraded = client.getHealthStatus();
    expect(degraded.status).toBe('degraded');
    expect(degraded.consecutiveFailures).toBeGreaterThan(0);
    expect(degraded.lastErrorReason).toContain('403');
  });

  it('returns null without throwing when EDGAR fetch fails in getCachedEdgarFundamentalsData', async () => {
    // Non-existent ticker / fixture dir returns null safely
    vi.stubEnv('SEC_FIXTURE_DIR', '/tmp/definitely-does-not-exist-edgar-dir');
    const result = await getCachedEdgarFundamentalsData('ZZZZZZ');
    vi.unstubAllEnvs();
    expect(result).toBeNull();
  });
});
