import type {
  AnnualFundamentalsRow,
  MergedMetric,
  StockFundamentals,
  StockMetrics,
  YahooFundamentals,
  YahooFundamentalsPoint,
} from '@/types';

export const EMPTY_METRIC: MergedMetric = {
  value: null,
  source: null,
  asOf: null,
  filed: null,
  tag: null,
  verification: null,
  yahooValue: null,
};

function isFiniteNum(v: number | null | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** A Yahoo value with its as-of date, or an empty metric (shown as "—") when missing. */
function fromYahoo(
  value: number | null | undefined,
  asOf: string | null | undefined,
  tag: string | null = null
): MergedMetric {
  if (!isFiniteNum(value)) return { ...EMPTY_METRIC };
  return {
    value,
    source: 'Yahoo Finance',
    asOf: asOf ?? null,
    filed: null,
    tag,
    verification: null,
    yahooValue: null,
  };
}

function safePercent(
  numerator: number | null,
  denominator: number | null
): number | null {
  if (!isFiniteNum(numerator) || !isFiniteNum(denominator) || denominator <= 0) {
    return null;
  }
  return (numerator / denominator) * 100;
}

function safeRatio(
  numerator: number | null,
  denominator: number | null
): number | null {
  if (!isFiniteNum(numerator) || !isFiniteNum(denominator) || denominator <= 0) {
    return null;
  }
  return numerator / denominator;
}

function fiscalYear(periodEnd: string): number {
  return Number(periodEnd.slice(0, 4));
}

/** YoY growth only between fiscal years that end about one year apart. */
function yoyGrowth(
  current: YahooFundamentalsPoint,
  previous: YahooFundamentalsPoint | null
): number | null {
  if (!previous || previous.revenue === null || previous.revenue <= 0) return null;
  if (current.revenue === null) return null;
  const gapDays =
    (Date.parse(current.periodEnd) - Date.parse(previous.periodEnd)) / 86_400_000;
  if (!(gapDays > 300 && gapDays < 430)) return null;
  return ((current.revenue - previous.revenue) / previous.revenue) * 100;
}

function mapAnnualRow(
  row: YahooFundamentalsPoint,
  prevRow: YahooFundamentalsPoint | null
): AnnualFundamentalsRow {
  const end = row.periodEnd;
  const year = fiscalYear(end);
  const derived = 'Derived (Yahoo)';
  return {
    fiscalYear: year,
    label: `FY${year}`,
    periodEnd: end,
    revenue: fromYahoo(row.revenue, end),
    netIncome: fromYahoo(row.netIncome, end),
    // Yahoo's annual statements don't report diluted EPS or diluted share counts.
    dilutedEps: { ...EMPTY_METRIC },
    dilutedShares: { ...EMPTY_METRIC },
    sharesOutstanding: fromYahoo(row.sharesOutstanding, end),
    stockholdersEquity: fromYahoo(row.stockholdersEquity, end),
    totalDebt: fromYahoo(row.totalDebt, end),
    cash: fromYahoo(row.cash, end),
    operatingCashFlow: fromYahoo(row.operatingCashFlow, end),
    capex: fromYahoo(row.capex, end),
    freeCashFlow: fromYahoo(row.freeCashFlow, end),
    revenueGrowthYoY: fromYahoo(yoyGrowth(row, prevRow), end, derived),
    netMargin: fromYahoo(safePercent(row.netIncome, row.revenue), end, derived),
    fcfMargin: fromYahoo(safePercent(row.freeCashFlow, row.revenue), end, derived),
    roe: fromYahoo(safePercent(row.netIncome, row.stockholdersEquity), end, derived),
    debtToEquity: fromYahoo(safeRatio(row.totalDebt, row.stockholdersEquity), end, derived),
  };
}

/**
 * Builds stock fundamentals from Yahoo Finance only.
 * - Annual rows come from Yahoo's annual fundamentals time series.
 * - TTM flow figures come from Yahoo's trailing time series, falling back to the
 *   quoteSummary snapshot (total revenue, operating cash flow, free cash flow).
 * - Balance-sheet and ratio TTM values use the quoteSummary snapshot where Yahoo has them.
 * - Missing values stay `null` (shown as "—"), never `0`.
 */
export function buildFundamentals(
  ticker: string,
  history: YahooFundamentals | null,
  yahoo: StockMetrics | null
): StockFundamentals {
  const normalizedTicker = ticker.trim().toUpperCase();
  const snapshotAsOf = yahoo?.fetch_timestamp ?? null;
  const historyAsOf = history?.fetchedAt ?? null;

  const annualRows = history?.annual ?? [];
  const annual = annualRows.map((row, idx) =>
    mapAnnualRow(row, idx > 0 ? annualRows[idx - 1] : null)
  );

  const ttm = history?.ttm ?? null;
  const ttmAsOf = ttm?.periodEnd ?? historyAsOf;

  const revenue = ttm?.revenue ?? null;
  const netIncome = ttm?.netIncome ?? null;
  const freeCashFlow = ttm?.freeCashFlow ?? yahoo?.['FCF Actual'] ?? null;
  const freeCashFlowAsOf = ttm?.freeCashFlow != null ? ttmAsOf : snapshotAsOf;

  // Prefer Yahoo's reported TTM margins/ratios; derive from TTM flows when absent.
  const netMargin = yahoo?.['Net Profit Margin'] ?? safePercent(netIncome, revenue);
  const fcfMargin = safePercent(freeCashFlow, revenue);

  return {
    ticker: normalizedTicker,
    entityName: yahoo?.['Company Name'] ?? null,
    fundamentalsAvailable: history !== null && (annualRows.length > 0 || ttm !== null),
    fetchedAt: historyAsOf ?? snapshotAsOf ?? new Date().toISOString(),
    annual,
    ttm: {
      revenue: fromYahoo(revenue, ttmAsOf),
      netIncome: fromYahoo(netIncome, ttmAsOf),
      dilutedEps: fromYahoo(history?.trailingEps, historyAsOf),
      dilutedShares: { ...EMPTY_METRIC },
      sharesOutstanding: fromYahoo(
        history?.sharesOutstanding ?? ttm?.sharesOutstanding,
        historyAsOf
      ),
      // Equity isn't in the quoteSummary snapshot; use the latest annual balance sheet.
      stockholdersEquity: (() => {
        const latest = [...annualRows].reverse().find((r) => r.stockholdersEquity !== null);
        return latest
          ? fromYahoo(latest.stockholdersEquity, latest.periodEnd)
          : { ...EMPTY_METRIC };
      })(),
      totalDebt: fromYahoo(yahoo?.['Total Debt'], snapshotAsOf),
      cash: fromYahoo(yahoo?.['Total Cash'], snapshotAsOf),
      operatingCashFlow: fromYahoo(ttm?.operatingCashFlow, ttmAsOf),
      capex: fromYahoo(ttm?.capex, ttmAsOf),
      freeCashFlow: fromYahoo(freeCashFlow, freeCashFlowAsOf),
      revenueGrowthYoY: fromYahoo(yahoo?.['Revenue Growth'], snapshotAsOf),
      netMargin: fromYahoo(
        netMargin,
        yahoo?.['Net Profit Margin'] != null ? snapshotAsOf : ttmAsOf,
        yahoo?.['Net Profit Margin'] != null ? null : 'Derived (Yahoo)'
      ),
      fcfMargin: fromYahoo(fcfMargin, freeCashFlowAsOf, 'Derived (Yahoo)'),
      roe: fromYahoo(yahoo?.ROE, snapshotAsOf),
      debtToEquity: fromYahoo(yahoo?.['D/E'], snapshotAsOf),
    },
  };
}
