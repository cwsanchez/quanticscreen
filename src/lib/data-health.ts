import type {
  DataHealthMetric,
  MergedMetric,
  MetricUnit,
  OverallDataHealthResponse,
  OverallStockHealthRow,
  StockDataHealth,
  StockFundamentals,
  StockMetrics,
} from '@/types';
import { buildFundamentals } from './fundamentals';

/** Yahoo Finance metrics older than 3 days (72 hours) are flagged as stale. */
export const YAHOO_STALE_DAYS = 3;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function isYahooStale(
  fetchTimestamp: string | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!fetchTimestamp) return false;
  const ts = Date.parse(fetchTimestamp);
  if (Number.isNaN(ts)) return false;
  return nowMs - ts > YAHOO_STALE_DAYS * MS_PER_DAY;
}

/** Statement period ends (YYYY-MM-DD) older than 15 months are flagged as stale. */
export const PERIOD_STALE_MONTHS = 15;
const PERIOD_STALE_DAYS = Math.round(PERIOD_STALE_MONTHS * 30.4375);

function isPeriodEndStale(periodEnd: string, nowMs: number): boolean {
  const ts = Date.parse(`${periodEnd}T00:00:00Z`);
  if (Number.isNaN(ts)) return false;
  return nowMs - ts > PERIOD_STALE_DAYS * MS_PER_DAY;
}

function isMetricStale(
  metric: Pick<DataHealthMetric, 'missing' | 'source' | 'asOf'>,
  nowMs: number
): boolean {
  if (metric.missing || !metric.source || !metric.asOf) return false;
  // Statement figures carry a period-end date; snapshots carry a fetch timestamp.
  if (/^\d{4}-\d{2}-\d{2}$/.test(metric.asOf)) {
    return isPeriodEndStale(metric.asOf, nowMs);
  }
  return isYahooStale(metric.asOf, nowMs);
}

function toHealthMetric(
  key: string,
  label: string,
  category: DataHealthMetric['category'],
  unit: MetricUnit,
  merged: MergedMetric,
  nowMs: number
): DataHealthMetric {
  const missing = merged.value === null || !Number.isFinite(merged.value);
  const base: DataHealthMetric = {
    key,
    label,
    category,
    unit,
    value: missing ? null : merged.value,
    source: missing ? null : merged.source,
    asOf: missing ? null : merged.asOf,
    filed: missing ? null : (merged.filed ?? null),
    tag: missing ? null : (merged.tag ?? null),
    missing,
    stale: false,
    verification: missing ? null : (merged.verification ?? null),
    yahooValue: missing ? null : (merged.yahooValue ?? null),
  };
  base.stale = isMetricStale(base, nowMs);
  return base;
}

function toYahooHealthMetric(
  key: string,
  label: string,
  category: DataHealthMetric['category'],
  unit: MetricUnit,
  value: number | null | undefined,
  fetchTimestamp: string | null | undefined,
  nowMs: number
): DataHealthMetric {
  const missing = typeof value !== 'number' || !Number.isFinite(value);
  const base: DataHealthMetric = {
    key,
    label,
    category,
    unit,
    value: missing ? null : value,
    source: missing ? null : 'Yahoo Finance',
    asOf: missing ? null : (fetchTimestamp ?? null),
    filed: null,
    tag: null,
    missing,
    stale: false,
    verification: null,
    yahooValue: null,
  };
  base.stale = isMetricStale(base, nowMs);
  return base;
}

/**
 * Builds the per-stock Data Health report across 28 metrics
 * (16 fundamentals + 12 valuation/market metrics, all from Yahoo Finance).
 */
export function buildStockDataHealth(
  yahoo: StockMetrics | null,
  fundamentals: StockFundamentals | null,
  nowMs = Date.now()
): StockDataHealth {
  const ticker = fundamentals?.ticker ?? yahoo?.Ticker ?? '';
  const merged = fundamentals ?? buildFundamentals(ticker, null, yahoo);
  const ttm = merged.ttm;
  const fetchTs = yahoo?.fetch_timestamp ?? null;

  const metrics: DataHealthMetric[] = [
    // Fundamentals (16) — Yahoo Finance
    toHealthMetric('revenue', 'Revenue (TTM)', 'Fundamentals', 'currency', ttm.revenue, nowMs),
    toHealthMetric('netIncome', 'Net Income (TTM)', 'Fundamentals', 'currency', ttm.netIncome, nowMs),
    toHealthMetric('dilutedEps', 'Diluted EPS (TTM)', 'Fundamentals', 'eps', ttm.dilutedEps, nowMs),
    toHealthMetric('dilutedShares', 'Diluted Weighted Shares', 'Fundamentals', 'shares', ttm.dilutedShares, nowMs),
    toHealthMetric('sharesOutstanding', 'Shares Outstanding', 'Fundamentals', 'shares', ttm.sharesOutstanding, nowMs),
    toHealthMetric('stockholdersEquity', "Stockholders' Equity", 'Fundamentals', 'currency', ttm.stockholdersEquity, nowMs),
    toHealthMetric('totalDebt', 'Total Debt', 'Fundamentals', 'currency', ttm.totalDebt, nowMs),
    toHealthMetric('cash', 'Cash & Equivalents', 'Fundamentals', 'currency', ttm.cash, nowMs),
    toHealthMetric('operatingCashFlow', 'Operating Cash Flow (TTM)', 'Fundamentals', 'currency', ttm.operatingCashFlow, nowMs),
    toHealthMetric('capex', 'Capital Expenditures (TTM)', 'Fundamentals', 'currency', ttm.capex, nowMs),
    toHealthMetric('freeCashFlow', 'Free Cash Flow (TTM)', 'Fundamentals', 'currency', ttm.freeCashFlow, nowMs),
    toHealthMetric('revenueGrowthYoY', 'Revenue Growth (Q YoY)', 'Fundamentals', 'percent', ttm.revenueGrowthYoY, nowMs),
    toHealthMetric('netMargin', 'Net Margin', 'Fundamentals', 'percent', ttm.netMargin, nowMs),
    toHealthMetric('fcfMargin', 'FCF Margin', 'Fundamentals', 'percent', ttm.fcfMargin, nowMs),
    toHealthMetric('roe', 'Return on Equity (ROE)', 'Fundamentals', 'percent', ttm.roe, nowMs),
    toHealthMetric('debtToEquity', 'Debt / Equity', 'Fundamentals', 'ratio', ttm.debtToEquity, nowMs),

    // Valuation (6) — Yahoo Finance
    toYahooHealthMetric('pe', 'P/E Ratio', 'Valuation', 'ratio', yahoo?.['P/E'], fetchTs, nowMs),
    toYahooHealthMetric('forwardPe', 'Forward P/E', 'Valuation', 'ratio', yahoo?.['Forward P/E'], fetchTs, nowMs),
    toYahooHealthMetric('pb', 'Price / Book', 'Valuation', 'ratio', yahoo?.['P/B'], fetchTs, nowMs),
    toYahooHealthMetric('peg', 'PEG Ratio', 'Valuation', 'ratio', yahoo?.PEG, fetchTs, nowMs),
    toYahooHealthMetric('marketCap', 'Market Cap', 'Valuation', 'currency', yahoo?.['Market Cap'], fetchTs, nowMs),
    toYahooHealthMetric('ev', 'Enterprise Value', 'Valuation', 'currency', yahoo?.EV, fetchTs, nowMs),

    // Market & Risk (6) — Yahoo Finance
    toYahooHealthMetric('currentPrice', 'Current Price', 'Market & Risk', 'eps', yahoo?.['Current Price'], fetchTs, nowMs),
    toYahooHealthMetric('grossMargin', 'Gross Margin', 'Market & Risk', 'percent', yahoo?.['Gross Margin'], fetchTs, nowMs),
    toYahooHealthMetric('ebitda', 'EBITDA (TTM)', 'Market & Risk', 'currency', yahoo?.['EBITDA Actual'], fetchTs, nowMs),
    toYahooHealthMetric('earningsGrowth', 'Earnings Growth', 'Market & Risk', 'percent', yahoo?.['Earnings Growth'], fetchTs, nowMs),
    toYahooHealthMetric('beta', 'Beta', 'Market & Risk', 'number', yahoo?.Beta, fetchTs, nowMs),
    toYahooHealthMetric('dividendYield', 'Dividend Yield', 'Market & Risk', 'percent', yahoo?.['Dividend Yield'], fetchTs, nowMs),
  ];

  const total = metrics.length;
  const missingCount = metrics.filter((m) => m.missing).length;
  const available = total - missingCount;
  const staleCount = metrics.filter((m) => m.stale).length;
  const differsCount = metrics.filter((m) => m.verification === 'differs').length;
  const yahooStale = isYahooStale(fetchTs, nowMs);

  return {
    ticker,
    available,
    total,
    missingCount,
    staleCount,
    differsCount,
    fundamentalsAvailable: merged.fundamentalsAvailable,
    yahooStale,
    metrics,
  };
}

/** Core Yahoo metrics cached per stock, used for the overall health overview. */
export const YAHOO_CORE_KEYS: Array<keyof StockMetrics> = [
  'Current Price',
  'Market Cap',
  'EV',
  'P/E',
  'Forward P/E',
  'P/B',
  'PEG',
  'ROE',
  'D/E',
  'Gross Margin',
  'Net Profit Margin',
  'Total Cash',
  'Total Debt',
  'FCF Actual',
  'EBITDA Actual',
  'Revenue Growth',
  'Earnings Growth',
  'Beta',
  'Dividend Yield',
];

/**
 * Builds the overall data-health overview across the tracked universe from the
 * cached Yahoo Finance metrics. Source for every metric: Yahoo Finance.
 */
export function buildOverallDataHealth(
  allMetrics: StockMetrics[],
  nowMs = Date.now()
): OverallDataHealthResponse {
  const stocks: OverallStockHealthRow[] = allMetrics.map((m) => {
    const yahooTotal = YAHOO_CORE_KEYS.length;
    const yahooAvailable = YAHOO_CORE_KEYS.filter((k) => {
      const v = m[k];
      return typeof v === 'number' && Number.isFinite(v);
    }).length;
    const yahooStale = isYahooStale(m.fetch_timestamp, nowMs);
    const missingCount = yahooTotal - yahooAvailable;

    return {
      ticker: m.Ticker,
      companyName: m['Company Name'],
      sector: m.Sector,
      available: yahooAvailable,
      total: yahooTotal,
      coveragePct: Math.round((yahooAvailable / yahooTotal) * 100),
      missingCount,
      staleCount: yahooStale ? yahooAvailable : 0,
      differsCount: 0,
      yahooAvailable,
      yahooTotal,
      yahooStale,
      lastFetch: m.fetch_timestamp ?? null,
    };
  });

  stocks.sort((a, b) => a.ticker.localeCompare(b.ticker));

  const totalStocks = stocks.length;
  const avgCoveragePct =
    totalStocks > 0
      ? Math.round(
          stocks.reduce((sum, s) => sum + s.coveragePct, 0) / totalStocks
        )
      : 0;

  return {
    generatedAt: new Date(nowMs).toISOString(),
    summary: {
      totalStocks,
      avgCoveragePct,
      staleStocksCount: stocks.filter((s) => s.yahooStale).length,
      totalMissingMetrics: stocks.reduce((sum, s) => sum + s.missingCount, 0),
    },
    thresholds: {
      yahooStaleDays: YAHOO_STALE_DAYS,
      periodStaleMonths: PERIOD_STALE_MONTHS,
    },
    note:
      'Source: Yahoo Finance. Every metric on QuanticScreen comes from Yahoo Finance, ' +
      'cached on the server for up to 24 hours.',
    stocks,
  };
}
