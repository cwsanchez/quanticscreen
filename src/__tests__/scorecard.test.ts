import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GET as scorecardRoute,
  MAX_SCORECARD_EXTRA_TICKERS,
} from '@/app/api/scorecard/route';
import {
  getCachedPriceHistory,
  getUniverseMetrics,
} from '@/lib/market-cache';
import {
  addCalendarDays,
  buildBacktestSummary,
  buildIndexedGrowthSeries,
  comparePortfolioHorizon,
  computeAllHorizonReturns,
  computeHorizonReturn,
  computeReturnFromDate,
  evaluateForwardSnapshots,
  selectTopDecile,
  summarizePortfolioReturns,
} from '@/lib/scorecard';
import type {
  PriceHistoryPoint,
  ScoreSnapshot,
  ScorecardApiResponse,
} from '@/types';
import { makeMetrics } from './fixtures';

vi.mock('@/lib/market-cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/market-cache')>()),
  getUniverseMetrics: vi.fn(),
  getCachedPriceHistory: vi.fn(),
}));

/** Generates a daily price series (weekdays only) from startDate to endDate with linear growth. */
function makeSeries(
  startDate: string,
  endDate: string,
  startPrice: number,
  endPrice: number
): PriceHistoryPoint[] {
  const points: PriceHistoryPoint[] = [];
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  const totalMs = Math.max(1, endMs - startMs);
  const dayMs = 24 * 60 * 60 * 1000;

  for (let ms = startMs; ms <= endMs; ms += dayMs) {
    const d = new Date(ms);
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue; // skip weekends
    const frac = (ms - startMs) / totalMs;
    const close = Math.round((startPrice + (endPrice - startPrice) * frac) * 100) / 100;
    points.push({ date: d.toISOString().slice(0, 10), close });
  }
  return points;
}

function makeSnapshot(
  ticker: string,
  snapshot_date: string,
  overall_score: number | null,
  price: number | null = 100
): ScoreSnapshot {
  return {
    ticker,
    snapshot_date,
    price,
    w52_high: null,
    w52_low: null,
    overall_score,
    value_score: overall_score,
    growth_score: overall_score,
    quality_score: overall_score,
    momentum_score: overall_score,
    health_score: overall_score,
  };
}

describe('computeHorizonReturn & computeAllHorizonReturns', () => {
  it('computes exact-date returns for 1M, 3M, 6M, and 12M horizons', () => {
    const endDate = '2026-12-30';
    const history: PriceHistoryPoint[] = [
      { date: addCalendarDays(endDate, -365), close: 100 }, // 12M -> +50%
      { date: addCalendarDays(endDate, -182), close: 120 }, // 6M  -> +25%
      { date: addCalendarDays(endDate, -91), close: 125 }, // 3M  -> +20%
      { date: addCalendarDays(endDate, -30), close: 136.363636 }, // 1M -> +10%
      { date: endDate, close: 150 },
    ];

    expect(computeHorizonReturn(history, '1M')).toBe(10);
    expect(computeHorizonReturn(history, '3M')).toBe(20);
    expect(computeHorizonReturn(history, '6M')).toBe(25);
    expect(computeHorizonReturn(history, '12M')).toBe(50);

    expect(computeAllHorizonReturns(history)).toEqual({
      '1M': 10,
      '3M': 20,
      '6M': 25,
      '12M': 50,
    });
  });

  it('handles weekend/holiday boundary gaps within tolerance (e.g. Yahoo 1Y window)', () => {
    // 1Y starts 2 days after endDate - 365 (e.g. weekend boundary)
    const endDate = '2026-12-30';
    const history: PriceHistoryPoint[] = [
      { date: addCalendarDays(endDate, -363), close: 100 },
      { date: addCalendarDays(endDate, -32), close: 120 },
      { date: endDate, close: 150 },
    ];

    expect(computeHorizonReturn(history, '12M')).toBe(50);
    expect(computeHorizonReturn(history, '1M')).toBe(25);
  });

  it('returns null for missing, empty, single-point, or too-short history', () => {
    expect(computeHorizonReturn([], '1M')).toBeNull();
    expect(computeHorizonReturn(null, '3M')).toBeNull();
    expect(computeHorizonReturn([{ date: '2026-12-30', close: 100 }], '1M')).toBeNull();

    // Only 45 days of history -> 1M works, 3M/6M/12M must be null
    const shortHistory = makeSeries('2026-11-15', '2026-12-30', 100, 110);
    expect(computeHorizonReturn(shortHistory, '1M')).not.toBeNull();
    expect(computeHorizonReturn(shortHistory, '3M')).toBeNull();
    expect(computeHorizonReturn(shortHistory, '6M')).toBeNull();
    expect(computeHorizonReturn(shortHistory, '12M')).toBeNull();
  });

  it('normalizes unsorted points and ignores invalid closes', () => {
    const endDate = '2026-12-30';
    const startDate = addCalendarDays(endDate, -30);
    const messy: PriceHistoryPoint[] = [
      { date: endDate, close: 110 },
      { date: 'bad-date', close: 999 },
      { date: startDate, close: 100 },
      { date: addCalendarDays(endDate, -10), close: -5 },
      { date: addCalendarDays(endDate, -5), close: Number.NaN },
    ];

    expect(computeHorizonReturn(messy, '1M')).toBe(10);
  });
});

describe('computeReturnFromDate', () => {
  const history: PriceHistoryPoint[] = [
    { date: '2026-06-01', close: 100 }, // Monday
    { date: '2026-06-05', close: 105 }, // Friday
    { date: '2026-06-08', close: 108 }, // Monday
    { date: '2026-07-01', close: 120 }, // Wednesday
  ];

  it('computes exact return between two trading dates', () => {
    expect(computeReturnFromDate(history, '2026-06-01', '2026-07-01')).toBe(20);
    expect(computeReturnFromDate(history, '2026-06-01')).toBe(20);
  });

  it('matches a weekend snapshot date to the next trading day to avoid look-ahead', () => {
    // 2026-06-06 is Saturday -> starts on Monday 2026-06-08 (close 108) -> 120 = +11.11%
    expect(computeReturnFromDate(history, '2026-06-06', '2026-07-01')).toBe(11.11);
  });

  it('returns 0 when snapshot is on the same trading day as latest close', () => {
    expect(computeReturnFromDate(history, '2026-07-01', '2026-07-01')).toBe(0);
  });

  it('returns null when snapshot date predates history beyond tolerance', () => {
    expect(computeReturnFromDate(history, '2025-01-01', '2026-07-01')).toBeNull();
  });
});

describe('selectTopDecile', () => {
  it('selects top 10% with a minimum of 5 stocks and excludes null composite scores', () => {
    // 58 scored + 2 null -> ceil(58 * 0.1) = 6
    const items58 = [
      ...Array.from({ length: 58 }, (_, i) => ({
        symbol: `S${String(i + 1).padStart(2, '0')}`,
        compositeScore: i + 1,
      })),
      { symbol: 'NULL1', compositeScore: null },
      { symbol: 'NULL2', compositeScore: null },
    ];
    const top58 = selectTopDecile(items58);
    expect(top58).toHaveLength(6);
    expect(top58.map((s) => s.symbol)).toEqual(['S58', 'S57', 'S56', 'S55', 'S54', 'S53']);

    // 20 scored -> ceil(20 * 0.1) = 2, bumped up to minimum 5
    const items20 = Array.from({ length: 20 }, (_, i) => ({
      symbol: `T${i + 1}`,
      compositeScore: (i + 1) * 3,
    }));
    const top20 = selectTopDecile(items20);
    expect(top20).toHaveLength(5);
    expect(top20[0].symbol).toBe('T20');

    // Only 3 eligible stocks -> returns all 3
    const items3 = [
      { symbol: 'C', compositeScore: 50 },
      { symbol: 'A', compositeScore: 80 },
      { symbol: 'B', compositeScore: null },
      { symbol: 'D', compositeScore: 60 },
    ];
    expect(selectTopDecile(items3).map((s) => s.symbol)).toEqual(['A', 'D', 'C']);
  });

  it('breaks composite score ties deterministically by symbol ascending', () => {
    const tied = [
      { symbol: 'MSFT', compositeScore: 85 },
      { symbol: 'AAPL', compositeScore: 85 },
      { symbol: 'GOOGL', compositeScore: 85 },
      { symbol: 'AMZN', compositeScore: 85 },
      { symbol: 'NVDA', compositeScore: 85 },
      { symbol: 'META', compositeScore: 85 },
    ];
    const top = selectTopDecile(tied);
    expect(top).toHaveLength(5);
    expect(top.map((s) => s.symbol)).toEqual(['AAPL', 'AMZN', 'GOOGL', 'META', 'MSFT']);
  });
});

describe('equal-weight portfolio vs SPY excess return, hit rate & coverage', () => {
  it('computes equal-weight mean, excess return, hit rate, and excludes missing returns', () => {
    // 3 covered out of 4: returns +20%, +10%, -5% -> mean = +8.33%
    // SPY = +5% -> excess = +3.33 pp; 2 of 3 beat SPY -> hit rate = 66.7%
    const result = summarizePortfolioReturns([20, 10, -5, null], 5);
    expect(result).toEqual({
      portfolioReturn: 8.33,
      spyReturn: 5,
      excessReturn: 3.33,
      hitRate: 66.7,
      beatCount: 2,
      coveredCount: 3,
      totalCount: 4,
    });
  });

  it('handles missing SPY return and completely empty portfolio coverage cleanly', () => {
    expect(summarizePortfolioReturns([10, 20], null)).toEqual({
      portfolioReturn: 15,
      spyReturn: null,
      excessReturn: null,
      hitRate: null,
      beatCount: 0,
      coveredCount: 2,
      totalCount: 2,
    });

    expect(summarizePortfolioReturns([null, null], 8)).toEqual({
      portfolioReturn: null,
      spyReturn: 8,
      excessReturn: null,
      hitRate: null,
      beatCount: 0,
      coveredCount: 0,
      totalCount: 2,
    });
  });

  it('compares portfolio vs SPY across all 4 horizons and builds indexed growth series', () => {
    const endDate = '2026-12-30';
    const start1Y = addCalendarDays(endDate, -365);

    const spyHistory = makeSeries(start1Y, endDate, 100, 110); // +10% 12M
    const histories: Record<string, PriceHistoryPoint[]> = {
      AAA: makeSeries(start1Y, endDate, 100, 130), // +30% 12M (beats SPY)
      BBB: makeSeries(start1Y, endDate, 100, 120), // +20% 12M (beats SPY)
      CCC: makeSeries(addCalendarDays(endDate, -45), endDate, 100, 105), // only covers 1M
    };

    const cmp12M = comparePortfolioHorizon(
      ['AAA', 'BBB', 'CCC'],
      histories,
      spyHistory,
      '12M',
      endDate
    );
    expect(cmp12M.coveredCount).toBe(2);
    expect(cmp12M.totalCount).toBe(3);
    expect(cmp12M.portfolioReturn).toBe(25);
    expect(cmp12M.spyReturn).toBe(10);
    expect(cmp12M.excessReturn).toBe(15);
    expect(cmp12M.hitRate).toBe(100);

    const summary = buildBacktestSummary(
      ['AAA', 'BBB', 'CCC'],
      histories,
      spyHistory,
      endDate
    );
    expect(summary.map((s) => s.horizon)).toEqual(['1M', '3M', '6M', '12M']);
    expect(summary[0].coveredCount).toBe(3); // 1M covers all 3
    expect(summary[3].coveredCount).toBe(2); // 12M excludes CCC

    const curve = buildIndexedGrowthSeries(['AAA', 'BBB', 'CCC'], histories, spyHistory);
    expect(curve.length).toBe(spyHistory.length);
    expect(curve[0]).toMatchObject({ portfolio: 100, spy: 100 });
    expect(curve[curve.length - 1]).toMatchObject({ portfolio: 125, spy: 110 });
  });
});

describe('evaluateForwardSnapshots', () => {
  it('evaluates elapsed vs pending forward horizons and live since-snapshot performance', () => {
    const asOfDate = '2026-12-30';
    // Snapshot 1: 120 days ago -> 1M (30d) & 3M (91d) elapsed; 6M (182d) & 12M (365d) pending
    const oldSnapDate = addCalendarDays(asOfDate, -120);
    // Snapshot 2: today -> 0 days elapsed, all 4 horizons pending
    const todaySnapDate = asOfDate;

    const spyHistory = makeSeries(addCalendarDays(asOfDate, -200), asOfDate, 100, 110);
    const historiesByTicker: Record<string, PriceHistoryPoint[]> = {
      A1: makeSeries(addCalendarDays(asOfDate, -200), asOfDate, 100, 140),
      A2: makeSeries(addCalendarDays(asOfDate, -200), asOfDate, 100, 130),
      A3: makeSeries(addCalendarDays(asOfDate, -200), asOfDate, 100, 120),
      A4: makeSeries(addCalendarDays(asOfDate, -200), asOfDate, 100, 105),
      A5: makeSeries(addCalendarDays(asOfDate, -200), asOfDate, 100, 95),
      LOW: makeSeries(addCalendarDays(asOfDate, -200), asOfDate, 100, 80),
    };

    const snapshots: ScoreSnapshot[] = [
      // Old snapshot: A1..A5 are top 5, LOW is excluded from top decile
      makeSnapshot('A1', oldSnapDate, 95),
      makeSnapshot('A2', oldSnapDate, 90),
      makeSnapshot('A3', oldSnapDate, 85),
      makeSnapshot('A4', oldSnapDate, 80),
      makeSnapshot('A5', oldSnapDate, 75),
      makeSnapshot('LOW', oldSnapDate, 20),
      // Today snapshot
      makeSnapshot('A1', todaySnapDate, 92),
      makeSnapshot('A2', todaySnapDate, 88),
      makeSnapshot('A3', todaySnapDate, 84),
      makeSnapshot('A4', todaySnapDate, 79),
      makeSnapshot('A5', todaySnapDate, 74),
    ];

    const evals = evaluateForwardSnapshots({
      snapshots,
      historiesByTicker,
      spyHistory,
      asOfDate,
    });

    // Sorted descending by snapshotDate
    expect(evals.map((e) => e.snapshotDate)).toEqual([todaySnapDate, oldSnapDate]);

    const todayEval = evals[0];
    expect(todayEval.elapsedDays).toBe(0);
    expect(todayEval.sinceSnapshot.portfolioReturn).toBe(0);
    expect(todayEval.sinceSnapshot.spyReturn).toBe(0);
    expect(todayEval.sinceSnapshot.excessReturn).toBe(0);
    expect(todayEval.horizons['1M']).toMatchObject({
      status: 'pending',
      daysRemaining: 30,
      portfolioReturn: null,
    });
    expect(todayEval.horizons['12M']).toMatchObject({
      status: 'pending',
      daysRemaining: 365,
    });

    const oldEval = evals[1];
    expect(oldEval.elapsedDays).toBe(120);
    expect(oldEval.topDecileTickers).toEqual(['A1', 'A2', 'A3', 'A4', 'A5']);
    expect(oldEval.sinceSnapshot.coveredCount).toBe(5);
    expect(oldEval.sinceSnapshot.totalCount).toBe(5);
    expect(oldEval.sinceSnapshot.portfolioReturn).not.toBeNull();
    expect(oldEval.sinceSnapshot.spyReturn).not.toBeNull();
    expect(oldEval.sinceSnapshot.excessReturn).not.toBeNull();
    expect(oldEval.sinceSnapshot.hitRate).toBe(60); // A1, A2, A3 beat SPY; A4, A5 lag

    // 1M and 3M elapsed
    expect(oldEval.horizons['1M'].status).toBe('elapsed');
    expect(oldEval.horizons['1M'].daysRemaining).toBe(0);
    expect(oldEval.horizons['1M'].portfolioReturn).not.toBeNull();
    expect(oldEval.horizons['1M'].excessReturn).not.toBeNull();

    expect(oldEval.horizons['3M'].status).toBe('elapsed');
    expect(oldEval.horizons['3M'].daysRemaining).toBe(0);
    expect(oldEval.horizons['3M'].portfolioReturn).not.toBeNull();

    // 6M (182 - 120 = 62d) and 12M (365 - 120 = 245d) pending
    expect(oldEval.horizons['6M']).toMatchObject({
      status: 'pending',
      daysRemaining: 62,
      portfolioReturn: null,
      spyReturn: null,
      excessReturn: null,
    });
    expect(oldEval.horizons['12M']).toMatchObject({
      status: 'pending',
      daysRemaining: 245,
      portfolioReturn: null,
      spyReturn: null,
      excessReturn: null,
    });
  });
});

describe('GET /api/scorecard', () => {
  const endDate = '2026-12-30';
  const start1Y = addCalendarDays(endDate, -365);

  const req = (path: string) => new NextRequest(`http://localhost${path}`);

  beforeEach(() => {
    const universe = [
      makeMetrics({ Ticker: 'TOP1', 'Company Name': 'Top One', Sector: 'Technology', ROE: 50, 'Current Price': 200, fetch_timestamp: '2026-12-30T15:00:00.000Z' }),
      makeMetrics({ Ticker: 'TOP2', 'Company Name': 'Top Two', Sector: 'Technology', ROE: 45, 'Current Price': 150, fetch_timestamp: '2026-12-30T15:00:00.000Z' }),
      makeMetrics({ Ticker: 'TOP3', 'Company Name': 'Top Three', Sector: 'Technology', ROE: 40, 'Current Price': 120 }),
      makeMetrics({ Ticker: 'TOP4', 'Company Name': 'Top Four', Sector: 'Technology', ROE: 35, 'Current Price': 110 }),
      makeMetrics({ Ticker: 'TOP5', 'Company Name': 'Top Five', Sector: 'Technology', ROE: 30, 'Current Price': 100 }),
      makeMetrics({ Ticker: 'MID1', 'Company Name': 'Mid One', Sector: 'Technology', ROE: 20, 'Current Price': 90 }),
      makeMetrics({ Ticker: 'LOW1', 'Company Name': 'Low One', Sector: 'Technology', ROE: 10, 'Current Price': 80 }),
      makeMetrics({ Ticker: 'NONE', 'Company Name': 'No Score', Sector: 'Technology', ROE: null, 'Current Price': 70 }),
    ];

    vi.mocked(getUniverseMetrics).mockResolvedValue(universe);
    vi.mocked(getCachedPriceHistory).mockImplementation(async (ticker) => {
      const t = ticker.toUpperCase();
      if (t === 'SPY') {
        return { history: makeSeries(start1Y, endDate, 100, 110), range: '1Y', fresh: false };
      }
      if (t === 'TOP5') {
        // Simulate one ticker missing history
        return { history: [], range: '1Y', fresh: true };
      }
      const endPrice = t === 'WATCH1' ? 140 : 125;
      return { history: makeSeries(start1Y, endDate, 100, endPrice), range: '1Y', fresh: false };
    });
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it('returns top decile, backtest horizon summaries, spyHistory, and tickerHistories', async () => {
    const res = await scorecardRoute(req('/api/scorecard'));
    expect(res.status).toBe(200);

    const body = (await res.json()) as ScorecardApiResponse;
    expect(body.asOf).toBe('2026-12-30T15:00:00.000Z');
    expect(body.priceAsOf).toBe(endDate);
    expect(body.universeSize).toBe(8);
    expect(body.topDecileCount).toBe(5); // min 5 from 7 scored equities (NONE excluded)
    expect(body.topDecile.map((s) => s.symbol)).toEqual([
      'TOP1',
      'TOP2',
      'TOP3',
      'TOP4',
      'TOP5',
    ]);
    expect(body.topDecile[0].returns['12M']).toBe(25);
    expect(body.topDecile[4].returns['12M']).toBeNull(); // TOP5 had empty history

    expect(body.backtest).toHaveLength(4);
    const bt12M = body.backtest.find((h) => h.horizon === '12M')!;
    expect(bt12M).toMatchObject({
      horizon: '12M',
      topDecileReturn: 25,
      spyReturn: 10,
      excessReturn: 15,
      hitRate: 100,
      coveredCount: 4,
      totalCount: 5,
    });

    expect(body.spyHistory.length).toBeGreaterThan(200);
    expect(Object.keys(body.tickerHistories).sort()).toEqual([
      'TOP1',
      'TOP2',
      'TOP3',
      'TOP4',
      'TOP5',
    ]);
  });

  it('fetches requested ?tickers= histories in the same batch and caps at 30', async () => {
    const res = await scorecardRoute(req('/api/scorecard?tickers=watch1,top1'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as ScorecardApiResponse;

    expect(body.tickerHistories['WATCH1'].length).toBeGreaterThan(200);
    expect(body.tickerHistories['TOP1'].length).toBeGreaterThan(200);

    // Cap at MAX_SCORECARD_EXTRA_TICKERS (30)
    vi.mocked(getCachedPriceHistory).mockClear();
    const fortyTickers = Array.from({ length: 40 }, (_, i) => `EXT${i + 1}`).join(',');
    const cappedRes = await scorecardRoute(
      req(`/api/scorecard?tickers=${fortyTickers}`)
    );
    expect(cappedRes.status).toBe(200);
    const cappedBody = (await cappedRes.json()) as ScorecardApiResponse;
    // 5 top decile + 30 capped extra = 35 tickerHistories
    expect(Object.keys(cappedBody.tickerHistories)).toHaveLength(
      5 + MAX_SCORECARD_EXTRA_TICKERS
    );
    expect(cappedBody.tickerHistories['EXT30']).toBeDefined();
    expect(cappedBody.tickerHistories['EXT31']).toBeUndefined();
  });

  it('returns 400 when ?tickers= contains an invalid symbol', async () => {
    const res = await scorecardRoute(req('/api/scorecard?tickers=AAPL,NOT%20VALID!'));
    expect(res.status).toBe(400);
    expect(getUniverseMetrics).not.toHaveBeenCalled();
  });
});
