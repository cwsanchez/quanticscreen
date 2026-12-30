import type {
  DataHealthMetric,
  EdgarCacheStatus,
  EdgarFundamentals,
  EdgarServiceHealth,
  MergedMetric,
  MetricUnit,
  OverallDataHealthResponse,
  OverallStockHealthRow,
  StockDataHealth,
  StockFundamentals,
  StockMetrics,
} from '@/types';
import { mergeFundamentals, VERIFICATION_TOLERANCE } from './fundamentals';

/** Yahoo Finance metrics older than 3 days (72 hours) are flagged as stale. */
export const YAHOO_STALE_DAYS = 3;
/** SEC EDGAR fundamentals whose period end is older than 15 months (~456 days) are flagged as stale. */
export const EDGAR_STALE_MONTHS = 15;
const EDGAR_STALE_DAYS = Math.round(EDGAR_STALE_MONTHS * 30.4375); // 457 days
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

export function isEdgarAsOfStale(
  periodEnd: string | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!periodEnd) return false;
  const ts = Date.parse(
    /^\d{4}-\d{2}-\d{2}$/.test(periodEnd) ? `${periodEnd}T00:00:00Z` : periodEnd
  );
  if (Number.isNaN(ts)) return false;
  return nowMs - ts > EDGAR_STALE_DAYS * MS_PER_DAY;
}

function isMetricStale(
  metric: Pick<DataHealthMetric, 'missing' | 'source' | 'asOf'>,
  nowMs: number
): boolean {
  if (metric.missing || !metric.source) return false;
  if (metric.source === 'SEC EDGAR') {
    return isEdgarAsOfStale(metric.asOf, nowMs);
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
 * (16 EDGAR/merged fundamentals + 12 Yahoo valuation/market metrics).
 */
export function buildStockDataHealth(
  yahoo: StockMetrics | null,
  fundamentals: StockFundamentals | null,
  nowMs = Date.now()
): StockDataHealth {
  const ticker = fundamentals?.ticker ?? yahoo?.Ticker ?? '';
  const merged = fundamentals ?? mergeFundamentals(ticker, null, yahoo);
  const ttm = merged.ttm;
  const fetchTs = yahoo?.fetch_timestamp ?? null;

  const metrics: DataHealthMetric[] = [
    // Fundamentals (16) — EDGAR preferred, Yahoo fallback where available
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
    toHealthMetric('revenueGrowthYoY', 'Revenue Growth (YoY)', 'Fundamentals', 'percent', ttm.revenueGrowthYoY, nowMs),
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
  const edgarStale = metrics.some((m) => m.source === 'SEC EDGAR' && m.stale);

  return {
    ticker,
    available,
    total,
    missingCount,
    staleCount,
    differsCount,
    edgarAvailable: merged.edgarAvailable,
    yahooStale,
    edgarStale,
    metrics,
  };
}

/** Core Yahoo metrics cached per stock (used for overall health when EDGAR is not cached). */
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

function latestEdgarAsOf(edgar: EdgarFundamentals): string | null {
  const dates = [
    edgar.ttm.revenue?.periodEnd,
    edgar.ttm.netIncome?.periodEnd,
    edgar.ttm.operatingCashFlow?.periodEnd,
    edgar.ttm.stockholdersEquity?.periodEnd,
    edgar.ttm.cash?.periodEnd,
  ].filter((d): d is string => typeof d === 'string' && d.length > 0);
  if (dates.length === 0) return null;
  return dates.reduce((max, d) => (d > max ? d : max));
}

/**
 * Builds the overall data-health overview across the tracked universe.
 * Uses cached Yahoo metrics plus whatever EDGAR data is already cached in memory
 * so loading `/data-health` never triggers bulk SEC requests.
 */
export function buildOverallDataHealth(
  allMetrics: StockMetrics[],
  getCachedEdgar: (ticker: string) => EdgarFundamentals | null | undefined,
  nowMs = Date.now(),
  edgarService?: EdgarServiceHealth
): OverallDataHealthResponse {
  const stocks: OverallStockHealthRow[] = allMetrics.map((m) => {
    const yahooTotal = YAHOO_CORE_KEYS.length;
    const yahooAvailable = YAHOO_CORE_KEYS.filter((k) => {
      const v = m[k];
      return typeof v === 'number' && Number.isFinite(v);
    }).length;
    const yahooStale = isYahooStale(m.fetch_timestamp, nowMs);

    const cached = getCachedEdgar(m.Ticker);
    let edgarStatus: EdgarCacheStatus = 'not_loaded';
    if (cached === null) edgarStatus = 'unavailable';
    else if (cached !== undefined) edgarStatus = 'cached';

    if (cached) {
      const merged = mergeFundamentals(m.Ticker, cached, m);
      const health = buildStockDataHealth(m, merged, nowMs);
      const asOf = latestEdgarAsOf(cached);
      return {
        ticker: m.Ticker,
        companyName: m['Company Name'],
        sector: m.Sector,
        available: health.available,
        total: health.total,
        coveragePct: Math.round((health.available / health.total) * 100),
        missingCount: health.missingCount,
        staleCount: health.staleCount,
        differsCount: health.differsCount,
        yahooAvailable,
        yahooTotal,
        yahooStale,
        edgarStatus,
        edgarAsOf: asOf,
        edgarStale: health.edgarStale,
        lastFetch: m.fetch_timestamp ?? null,
      };
    }

    const missingCount = yahooTotal - yahooAvailable;
    const staleCount = yahooStale ? yahooAvailable : 0;
    return {
      ticker: m.Ticker,
      companyName: m['Company Name'],
      sector: m.Sector,
      available: yahooAvailable,
      total: yahooTotal,
      coveragePct: Math.round((yahooAvailable / yahooTotal) * 100),
      missingCount,
      staleCount,
      differsCount: 0,
      yahooAvailable,
      yahooTotal,
      yahooStale,
      edgarStatus,
      edgarAsOf: null,
      edgarStale: false,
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
  const staleStocksCount = stocks.filter((s) => s.yahooStale || s.edgarStale).length;
  const totalMissingMetrics = stocks.reduce((sum, s) => sum + s.missingCount, 0);
  const edgarCachedCount = stocks.filter((s) => s.edgarStatus === 'cached').length;
  const edgarUnavailableCount = stocks.filter(
    (s) => s.edgarStatus === 'unavailable'
  ).length;
  const edgarDiffersCount = stocks.reduce((sum, s) => sum + s.differsCount, 0);

  const resolvedEdgarService: EdgarServiceHealth = edgarService ?? {
    status:
      edgarCachedCount > 0
        ? 'live'
        : edgarUnavailableCount > 0
          ? 'degraded'
          : 'idle',
    userAgentConfigured: Boolean(process.env.SEC_USER_AGENT?.trim()),
    lastSuccessAt: null,
    lastErrorAt: null,
    lastErrorReason: null,
    consecutiveFailures: edgarUnavailableCount > 0 && edgarCachedCount === 0 ? 1 : 0,
  };

  const note =
    resolvedEdgarService.status === 'degraded'
      ? `SEC EDGAR is currently degraded or unavailable${
          resolvedEdgarService.lastErrorReason
            ? ` (${resolvedEdgarService.lastErrorReason})`
            : ''
        }. QuanticScreen is automatically falling back to Yahoo Finance metrics without interruption.`
      : 'Overall health combines cached Yahoo Finance metrics with lazily loaded SEC EDGAR filings. ' +
        'EDGAR filings are fetched on demand when you open a stock detail page so this overview never bursts requests against SEC.';

  return {
    generatedAt: new Date(nowMs).toISOString(),
    edgarService: resolvedEdgarService,
    summary: {
      totalStocks,
      avgCoveragePct,
      staleStocksCount,
      totalMissingMetrics,
      edgarCachedCount,
      edgarUnavailableCount,
      edgarDiffersCount,
    },
    thresholds: {
      yahooStaleDays: YAHOO_STALE_DAYS,
      edgarStaleMonths: EDGAR_STALE_MONTHS,
      verificationTolerancePct: Math.round(VERIFICATION_TOLERANCE * 100),
    },
    note,
    stocks,
  };
}
