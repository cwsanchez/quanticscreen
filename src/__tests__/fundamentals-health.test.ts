import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseCompanyFacts, type SecCompanyFacts } from '@/lib/edgar-parser';
import { mergeFundamentals, verifyAgainstYahoo } from '@/lib/fundamentals';
import {
  buildOverallDataHealth,
  buildStockDataHealth,
  isEdgarAsOfStale,
  isYahooStale,
} from '@/lib/data-health';
import { GET as fundamentalsRoute } from '@/app/api/stocks/fundamentals/route';
import { GET as dataHealthRoute } from '@/app/api/data-health/route';
import { clearMarketCache } from '@/lib/market-cache';
import * as edgar from '@/lib/edgar';
import * as yahoo from '@/lib/yahoo';
import { makeMetrics } from './fixtures';

vi.mock('@/lib/yahoo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/yahoo')>()),
  fetchStockMetrics: vi.fn(),
}));
vi.mock('@/lib/edgar', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/edgar')>()),
  fetchEdgarFundamentals: vi.fn(),
  getCachedEdgarFundamentals: vi.fn(),
  getEdgarServiceHealth: vi.fn(),
}));

const FIXTURE_DIR = path.join(__dirname, 'fixtures', 'edgar');
const AAPL_EDGAR = parseCompanyFacts(
  JSON.parse(
    fs.readFileSync(path.join(FIXTURE_DIR, 'CIK0000320193.json'), 'utf8')
  ) as SecCompanyFacts,
  { fetchedAt: '2026-12-30T00:00:00.000Z' }
);

beforeEach(() => {
  clearMarketCache();
  vi.mocked(yahoo.fetchStockMetrics).mockResolvedValue(null);
  vi.mocked(edgar.fetchEdgarFundamentals).mockResolvedValue(null);
  vi.mocked(edgar.getCachedEdgarFundamentals).mockReturnValue(undefined);
  vi.mocked(edgar.getEdgarServiceHealth).mockReturnValue({
    status: 'idle',
    userAgentConfigured: false,
    lastSuccessAt: null,
    lastErrorAt: null,
    lastErrorReason: null,
    consecutiveFailures: 0,
  });
});

afterEach(() => {
  vi.resetAllMocks();
  clearMarketCache();
});

describe('verifyAgainstYahoo', () => {
  it('marks values within 5% as match and beyond 5% as differs', () => {
    expect(verifyAgainstYahoo(100, 104)).toBe('match');
    expect(verifyAgainstYahoo(100, 95)).toBe('match');
    expect(verifyAgainstYahoo(100, 110)).toBe('differs');
    expect(verifyAgainstYahoo(0, 0)).toBe('match');
    expect(verifyAgainstYahoo(100, null)).toBeNull();
  });
});

describe('mergeFundamentals', () => {
  it('prefers SEC EDGAR over Yahoo, records provenance, and verifies against Yahoo', () => {
    const edgarCash = AAPL_EDGAR.ttm.cash!.value;
    const edgarDebt = AAPL_EDGAR.ttm.totalDebt!.value;
    const edgarFcf = AAPL_EDGAR.ttm.freeCashFlow!.value;

    const yahooMetrics = makeMetrics({
      Ticker: 'AAPL',
      'Total Cash': edgarCash * 1.02, // within 5% -> match
      'Total Debt': edgarDebt * 1.25, // > 5% -> differs
      'FCF Actual': edgarFcf * 0.99, // within 5% -> match
      'Net Profit Margin': 25,
      ROE: 100,
      'D/E': 0.72,
      fetch_timestamp: '2026-12-29T12:00:00.000Z',
    });

    const merged = mergeFundamentals('AAPL', AAPL_EDGAR, yahooMetrics);
    expect(merged.edgarAvailable).toBe(true);
    expect(merged.cik).toBe('0000320193');

    // Cash: EDGAR value kept, verified match
    expect(merged.ttm.cash.source).toBe('SEC EDGAR');
    expect(merged.ttm.cash.value).toBe(edgarCash);
    expect(merged.ttm.cash.asOf).toBe('2026-09-26');
    expect(merged.ttm.cash.filed).toBeTruthy();
    expect(merged.ttm.cash.tag).toBe('CashAndCashEquivalentsAtCarryingValue');
    expect(merged.ttm.cash.verification).toBe('match');

    // Debt: EDGAR value kept, verified differs
    expect(merged.ttm.totalDebt.source).toBe('SEC EDGAR');
    expect(merged.ttm.totalDebt.value).toBe(edgarDebt);
    expect(merged.ttm.totalDebt.verification).toBe('differs');
    expect(merged.ttm.totalDebt.yahooValue).toBeCloseTo(edgarDebt * 1.25, 0);

    // Derived fundamentals computed from EDGAR
    expect(merged.ttm.netMargin.source).toBe('SEC EDGAR');
    expect(merged.ttm.netMargin.value).toBeGreaterThan(20);
    expect(merged.ttm.fcfMargin.source).toBe('SEC EDGAR');
    expect(merged.ttm.roe.source).toBe('SEC EDGAR');
    expect(merged.ttm.debtToEquity.source).toBe('SEC EDGAR');
    expect(merged.ttm.revenueGrowthYoY.source).toBe('SEC EDGAR');
    expect(merged.ttm.revenueGrowthYoY.value).not.toBeNull();
  });

  it('falls back to Yahoo Finance when EDGAR is unavailable and keeps missing values null', () => {
    const yahooMetrics = makeMetrics({
      Ticker: 'AAPL',
      'Total Cash': 50e9,
      'Total Debt': 80e9,
      'FCF Actual': 110e9,
      'Net Profit Margin': 24.5,
      ROE: 120,
      'D/E': 1.1,
      'Revenue Growth': 8.2,
      fetch_timestamp: '2026-12-29T12:00:00.000Z',
    });

    const merged = mergeFundamentals('AAPL', null, yahooMetrics);
    expect(merged.edgarAvailable).toBe(false);
    expect(merged.annual).toEqual([]);

    // Yahoo fallbacks work
    expect(merged.ttm.cash).toMatchObject({
      value: 50e9,
      source: 'Yahoo Finance',
      asOf: '2026-12-29T12:00:00.000Z',
    });
    expect(merged.ttm.totalDebt.value).toBe(80e9);
    expect(merged.ttm.freeCashFlow.value).toBe(110e9);
    expect(merged.ttm.netMargin.value).toBe(24.5);
    expect(merged.ttm.roe.value).toBe(120);
    expect(merged.ttm.debtToEquity.value).toBe(1.1);
    expect(merged.ttm.revenueGrowthYoY.value).toBe(8.2);

    // EDGAR-only metrics remain null (never 0)
    expect(merged.ttm.revenue.value).toBeNull();
    expect(merged.ttm.revenue.source).toBeNull();
    expect(merged.ttm.dilutedEps.value).toBeNull();
    expect(merged.ttm.operatingCashFlow.value).toBeNull();
  });
});

describe('Data health computation', () => {
  const NOW = Date.parse('2026-12-30T12:00:00.000Z');

  it('flags stale Yahoo (>3 days) and stale EDGAR (>15 months) thresholds accurately', () => {
    expect(isYahooStale('2026-12-29T12:00:00.000Z', NOW)).toBe(false); // 1d
    expect(isYahooStale('2026-12-26T00:00:00.000Z', NOW)).toBe(true); // 4.5d

    expect(isEdgarAsOfStale('2026-09-26', NOW)).toBe(false); // ~3 months
    expect(isEdgarAsOfStale('2025-06-30', NOW)).toBe(true); // 18 months
  });

  it('computes per-stock coverage, missing, stale, and differs counts', () => {
    const yahooMetrics = makeMetrics({
      Ticker: 'AAPL',
      'Current Price': 240,
      'Market Cap': 3.5e12,
      EV: 3.55e12,
      'P/E': 28,
      'Forward P/E': 25,
      'P/B': 30,
      PEG: 2.1,
      'Gross Margin': 46,
      'EBITDA Actual': 140e9,
      'Earnings Growth': 12,
      Beta: 1.2,
      'Dividend Yield': 0.5,
      'Total Debt': AAPL_EDGAR.ttm.totalDebt!.value * 1.5, // differs
      fetch_timestamp: '2026-12-20T00:00:00.000Z', // 10 days old -> stale Yahoo
    });

    const merged = mergeFundamentals('AAPL', AAPL_EDGAR, yahooMetrics);
    const health = buildStockDataHealth(yahooMetrics, merged, NOW);

    expect(health.total).toBe(28);
    expect(health.available).toBe(28);
    expect(health.missingCount).toBe(0);
    expect(health.yahooStale).toBe(true);
    expect(health.edgarStale).toBe(false);
    expect(health.staleCount).toBe(12); // the 12 Yahoo-sourced metrics
    expect(health.differsCount).toBe(1); // totalDebt
  });

  it('computes overall data health from cached Yahoo metrics + cached EDGAR without network fetches', () => {
    const freshTs = '2026-12-30T00:00:00.000Z';
    const staleTs = '2026-12-20T00:00:00.000Z';

    const stocks = [
      makeMetrics({
        Ticker: 'AAPL',
        'Company Name': 'Apple Inc.',
        Sector: 'Technology',
        'Current Price': 240,
        'P/E': 28,
        fetch_timestamp: freshTs,
      }),
      makeMetrics({
        Ticker: 'OLD',
        'Company Name': 'Stale Corp',
        Sector: 'Industrials',
        'Current Price': 10,
        fetch_timestamp: staleTs,
      }),
    ];

    const report = buildOverallDataHealth(
      stocks,
      (ticker) => (ticker === 'AAPL' ? AAPL_EDGAR : undefined),
      NOW
    );

    expect(report.summary.totalStocks).toBe(2);
    expect(report.summary.edgarCachedCount).toBe(1);
    expect(report.summary.edgarUnavailableCount).toBe(0);
    expect(report.summary.staleStocksCount).toBe(1);
    expect(report.edgarService.status).toBe('live');
    expect(report.thresholds).toEqual({
      yahooStaleDays: 3,
      edgarStaleMonths: 15,
      verificationTolerancePct: 5,
    });

    const aaplRow = report.stocks.find((s) => s.ticker === 'AAPL')!;
    const oldRow = report.stocks.find((s) => s.ticker === 'OLD')!;
    expect(aaplRow.edgarStatus).toBe('cached');
    expect(aaplRow.total).toBe(28);
    expect(aaplRow.edgarAsOf).toBe('2026-09-26');
    expect(oldRow.edgarStatus).toBe('not_loaded');
    expect(oldRow.yahooStale).toBe(true);
    expect(oldRow.total).toBe(19);
  });

  it('surfaces degraded SEC EDGAR status and Yahoo-only fallback clearly', () => {
    const stocks = [
      makeMetrics({
        Ticker: 'AAPL',
        'Current Price': 240,
        fetch_timestamp: '2026-12-30T00:00:00.000Z',
      }),
    ];

    const report = buildOverallDataHealth(
      stocks,
      () => null,
      NOW,
      {
        status: 'degraded',
        userAgentConfigured: false,
        lastSuccessAt: null,
        lastErrorAt: '2026-12-30T11:55:00.000Z',
        lastErrorReason: 'SEC ticker map HTTP 403',
        consecutiveFailures: 2,
      }
    );

    expect(report.edgarService.status).toBe('degraded');
    expect(report.edgarService.lastErrorReason).toBe('SEC ticker map HTTP 403');
    expect(report.summary.edgarUnavailableCount).toBe(1);
    expect(report.note).toContain('SEC EDGAR is currently degraded');
    expect(report.note).toContain('Yahoo Finance');
  });
});

describe('API routes: /api/stocks/fundamentals and /api/data-health', () => {
  it('returns 400 on invalid ticker for /api/stocks/fundamentals', async () => {
    const res = await fundamentalsRoute(
      new NextRequest('http://localhost/api/stocks/fundamentals?ticker=bad%20ticker')
    );
    expect(res.status).toBe(400);
  });

  it('returns merged EDGAR + Yahoo fundamentals and survives Yahoo or EDGAR failures', async () => {
    vi.mocked(edgar.fetchEdgarFundamentals).mockResolvedValue(AAPL_EDGAR);
    vi.mocked(yahoo.fetchStockMetrics).mockRejectedValue(new Error('yahoo down'));

    const res = await fundamentalsRoute(
      new NextRequest('http://localhost/api/stocks/fundamentals?ticker=aapl')
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.edgarAvailable).toBe(true);
    expect(body.fundamentals.ticker).toBe('AAPL');
    expect(body.fundamentals.annual.length).toBeGreaterThanOrEqual(5);

    // When EDGAR is unavailable/throws, still returns 200 with Yahoo-only fallback
    clearMarketCache();
    vi.mocked(edgar.fetchEdgarFundamentals).mockRejectedValue(new Error('SEC 403'));
    vi.mocked(yahoo.fetchStockMetrics).mockResolvedValue(
      makeMetrics({ Ticker: 'SHOP', 'Total Cash': 42e9 })
    );
    const consoleErr = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fallbackRes = await fundamentalsRoute(
      new NextRequest('http://localhost/api/stocks/fundamentals?ticker=SHOP')
    );
    consoleErr.mockRestore();

    expect(fallbackRes.status).toBe(200);
    const fallbackBody = await fallbackRes.json();
    expect(fallbackBody.edgarAvailable).toBe(false);
    expect(fallbackBody.fundamentals.ticker).toBe('SHOP');
    expect(fallbackBody.fundamentals.ttm.cash.value).toBe(42e9);
    expect(fallbackBody.fundamentals.ttm.cash.source).toBe('Yahoo Finance');
  });

  it('returns overall data health from /api/data-health without calling fetchEdgarFundamentals', async () => {
    vi.mocked(yahoo.fetchStockMetrics).mockImplementation(async (ticker) =>
      ticker === 'AAPL' ? makeMetrics({ Ticker: 'AAPL', 'Current Price': 200 }) : null
    );
    vi.mocked(edgar.getCachedEdgarFundamentals).mockReturnValue(AAPL_EDGAR);
    vi.mocked(edgar.getEdgarServiceHealth).mockReturnValue({
      status: 'live',
      userAgentConfigured: true,
      lastSuccessAt: '2026-12-30T11:00:00.000Z',
      lastErrorAt: null,
      lastErrorReason: null,
      consecutiveFailures: 0,
    });

    const res = await dataHealthRoute();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.summary.totalStocks).toBe(1);
    expect(body.summary.edgarCachedCount).toBe(1);
    expect(body.edgarService.status).toBe('live');
    expect(edgar.fetchEdgarFundamentals).not.toHaveBeenCalled();
  });

  it('reports degraded EDGAR status on /api/data-health when SEC EDGAR fails', async () => {
    vi.mocked(yahoo.fetchStockMetrics).mockImplementation(async (ticker) =>
      ticker === 'AAPL' ? makeMetrics({ Ticker: 'AAPL', 'Current Price': 200 }) : null
    );
    vi.mocked(edgar.getCachedEdgarFundamentals).mockReturnValue(null);
    vi.mocked(edgar.getEdgarServiceHealth).mockReturnValue({
      status: 'degraded',
      userAgentConfigured: false,
      lastSuccessAt: null,
      lastErrorAt: '2026-12-30T11:00:00.000Z',
      lastErrorReason: 'SEC ticker map HTTP 403',
      consecutiveFailures: 1,
    });

    const res = await dataHealthRoute();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.edgarService.status).toBe('degraded');
    expect(body.summary.edgarUnavailableCount).toBe(1);
    expect(body.note).toContain('degraded');
  });
});
