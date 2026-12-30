import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildFundamentals } from '@/lib/fundamentals';
import {
  buildOverallDataHealth,
  buildStockDataHealth,
  isYahooStale,
} from '@/lib/data-health';
import { mapFundamentalsRow } from '@/lib/yahoo-fundamentals';
import { GET as fundamentalsRoute } from '@/app/api/stocks/fundamentals/route';
import { GET as dataHealthRoute } from '@/app/api/data-health/route';
import { clearMarketCache } from '@/lib/market-cache';
import * as yahooFundamentals from '@/lib/yahoo-fundamentals';
import * as yahoo from '@/lib/yahoo';
import type { YahooFundamentals, YahooFundamentalsPoint } from '@/types';
import { makeMetrics } from './fixtures';

vi.mock('@/lib/yahoo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/yahoo')>()),
  fetchStockMetrics: vi.fn(),
}));
vi.mock('@/lib/yahoo-fundamentals', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/yahoo-fundamentals')>()),
  fetchYahooFundamentals: vi.fn(),
}));

function point(periodEnd: string, over: Partial<YahooFundamentalsPoint> = {}): YahooFundamentalsPoint {
  return {
    periodEnd,
    revenue: null,
    netIncome: null,
    sharesOutstanding: null,
    stockholdersEquity: null,
    totalDebt: null,
    cash: null,
    operatingCashFlow: null,
    capex: null,
    freeCashFlow: null,
    ...over,
  };
}

const HISTORY: YahooFundamentals = {
  fetchedAt: '2026-12-30T12:00:00.000Z',
  annual: [
    point('2024-09-28', { revenue: 391_000, netIncome: 93_700, stockholdersEquity: 57_000, totalDebt: 106_600, freeCashFlow: 108_800 }),
    point('2025-09-27', { revenue: 416_000, netIncome: 112_000, stockholdersEquity: 73_700, totalDebt: 98_600, freeCashFlow: 98_700 }),
  ],
  ttm: point('2026-06-27', { revenue: 450_000, netIncome: 120_000, operatingCashFlow: 130_000 }),
  trailingEps: 7.5,
  sharesOutstanding: 15_000,
};

const SNAPSHOT = makeMetrics({
  Ticker: 'AAPL',
  'Company Name': 'Apple Inc.',
  'Total Debt': 90_000,
  'Total Cash': 60_000,
  'FCF Actual': 100_000,
  'Net Profit Margin': 26.5,
  ROE: 150,
  'D/E': 1.2,
  'Revenue Growth': 8,
  fetch_timestamp: '2026-12-30T12:00:00.000Z',
});

beforeEach(() => {
  clearMarketCache();
  vi.clearAllMocks();
});

describe('mapFundamentalsRow', () => {
  it('maps Yahoo annual rows, accepts unix-second dates, and stores capex as a positive amount', () => {
    const row = mapFundamentalsRow({
      date: 1759190400, // 2025-09-30
      operatingRevenue: 416_161,
      netIncomeCommonStockholders: 112_010,
      capitalExpenditure: -12_715,
      ordinarySharesNumber: 14_773,
    });
    expect(row).toMatchObject({
      periodEnd: '2025-09-30',
      revenue: 416_161,
      netIncome: 112_010,
      capex: 12_715,
      sharesOutstanding: 14_773,
      freeCashFlow: null,
    });
  });

  it('drops rows with no usable values and rows without a date', () => {
    expect(mapFundamentalsRow({ date: new Date('2022-09-30'), periodType: '12M' })).toBeNull();
    expect(mapFundamentalsRow({ operatingRevenue: 1 })).toBeNull();
  });
});

describe('buildFundamentals (Yahoo only)', () => {
  it('builds annual rows from Yahoo with derived ratios and YoY growth', () => {
    const f = buildFundamentals('aapl', HISTORY, SNAPSHOT);
    expect(f.ticker).toBe('AAPL');
    expect(f.entityName).toBe('Apple Inc.');
    expect(f.fundamentalsAvailable).toBe(true);
    expect(f.annual.map((r) => r.label)).toEqual(['FY2024', 'FY2025']);
    const fy25 = f.annual[1];
    expect(fy25.revenue).toMatchObject({ value: 416_000, source: 'Yahoo Finance', asOf: '2025-09-27' });
    expect(fy25.revenueGrowthYoY.value).toBeCloseTo(((416_000 - 391_000) / 391_000) * 100);
    expect(fy25.netMargin.value).toBeCloseTo((112_000 / 416_000) * 100);
    expect(fy25.debtToEquity.value).toBeCloseTo(98_600 / 73_700);
    expect(f.annual[0].revenueGrowthYoY.value).toBeNull();
  });

  it('uses Yahoo TTM flows, snapshot balance sheet, and trailing EPS', () => {
    const { ttm } = buildFundamentals('AAPL', HISTORY, SNAPSHOT);
    expect(ttm.revenue).toMatchObject({ value: 450_000, asOf: '2026-06-27' });
    expect(ttm.netIncome.value).toBe(120_000);
    expect(ttm.operatingCashFlow.value).toBe(130_000);
    expect(ttm.freeCashFlow.value).toBe(100_000); // snapshot fallback
    expect(ttm.dilutedEps.value).toBe(7.5);
    expect(ttm.totalDebt.value).toBe(90_000);
    expect(ttm.cash.value).toBe(60_000);
    expect(ttm.stockholdersEquity.value).toBe(73_700);
    expect(ttm.netMargin.value).toBe(26.5);
    expect(ttm.roe.value).toBe(150);
  });

  it('keeps missing values null (never 0) when Yahoo has no data', () => {
    const f = buildFundamentals('SPY', null, null);
    expect(f.fundamentalsAvailable).toBe(false);
    expect(f.annual).toEqual([]);
    for (const m of Object.values(f.ttm)) {
      expect(m.value).toBeNull();
      expect(m.source).toBeNull();
    }
  });
});

describe('Data health computation', () => {
  it('flags Yahoo snapshots older than 3 days as stale', () => {
    const now = Date.parse('2026-12-30T00:00:00Z');
    expect(isYahooStale('2026-12-28T00:00:00Z', now)).toBe(false);
    expect(isYahooStale('2026-12-26T00:00:00Z', now)).toBe(true);
  });

  it('reports per-stock coverage with Yahoo as the only source', () => {
    const now = Date.parse('2026-12-01T13:00:00Z');
    const f = buildFundamentals('AAPL', HISTORY, SNAPSHOT);
    const health = buildStockDataHealth(SNAPSHOT, f, now);
    expect(health.total).toBe(28);
    expect(health.available + health.missingCount).toBe(28);
    expect(health.fundamentalsAvailable).toBe(true);
    for (const m of health.metrics) {
      if (!m.missing) expect(m.source).toBe('Yahoo Finance');
    }
    // A fiscal-year figure from 2025 is not stale under the 15-month period rule.
    const equity = health.metrics.find((m) => m.key === 'stockholdersEquity');
    expect(equity?.stale).toBe(false);
  });

  it('builds the overall overview from cached Yahoo metrics and names Yahoo as the source', () => {
    const report = buildOverallDataHealth(
      [SNAPSHOT, makeMetrics({ Ticker: 'RIVN', 'P/E': null, ROE: null })],
      Date.parse('2026-12-30T13:00:00Z')
    );
    expect(report.summary.totalStocks).toBe(2);
    expect(report.stocks.map((s) => s.ticker)).toEqual(['AAPL', 'RIVN']);
    expect(report.note).toContain('Yahoo Finance');
    const text = JSON.stringify(report).toLowerCase();
    expect(text.includes('edg' + 'ar') || text.includes('sec' + '.gov')).toBe(false);
  });
});

describe('API routes: /api/stocks/fundamentals and /api/data-health', () => {
  const req = (url: string) => new NextRequest(`http://localhost${url}`);

  it('returns 400 on invalid ticker for /api/stocks/fundamentals', async () => {
    const res = await fundamentalsRoute(req('/api/stocks/fundamentals?ticker=%3Cbad%3E'));
    expect(res.status).toBe(400);
  });

  it('returns Yahoo fundamentals and survives Yahoo failures', async () => {
    vi.mocked(yahoo.fetchStockMetrics).mockResolvedValue(SNAPSHOT);
    vi.mocked(yahooFundamentals.fetchYahooFundamentals).mockResolvedValue(HISTORY);
    let res = await fundamentalsRoute(req('/api/stocks/fundamentals?ticker=AAPL'));
    expect(res.status).toBe(200);
    let body = await res.json();
    expect(body.fundamentalsAvailable).toBe(true);
    expect(body.fundamentals.annual).toHaveLength(2);

    clearMarketCache();
    vi.mocked(yahooFundamentals.fetchYahooFundamentals).mockRejectedValue(new Error('down'));
    res = await fundamentalsRoute(req('/api/stocks/fundamentals?ticker=MSFT'));
    expect(res.status).toBe(200);
    body = await res.json();
    expect(body.fundamentalsAvailable).toBe(false);
    expect(body.fundamentals.ttm.totalDebt.value).toBe(90_000);
  });

  it('returns overall data health from /api/data-health', async () => {
    vi.mocked(yahoo.fetchStockMetrics).mockImplementation(async (t: string) =>
      makeMetrics({ Ticker: t, fetch_timestamp: new Date().toISOString() })
    );
    const res = await dataHealthRoute();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.summary.totalStocks).toBeGreaterThan(0);
    expect(body.note).toContain('Yahoo Finance');
    expect(yahooFundamentals.fetchYahooFundamentals).not.toHaveBeenCalled();
  });
});
