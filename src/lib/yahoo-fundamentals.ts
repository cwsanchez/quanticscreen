import YahooFinance from 'yahoo-finance2';
import type { YahooFundamentals, YahooFundamentalsPoint } from '@/types';

/* eslint-disable @typescript-eslint/no-explicit-any */

const yahooFinance = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** First finite value among the given keys. */
function pick(row: any, keys: string[]): number | null {
  for (const key of keys) {
    const v = finite(row?.[key]);
    if (v !== null) return v;
  }
  return null;
}

/** Yahoo dates arrive as Date objects or unix seconds. Returns YYYY-MM-DD. */
function toIsoDate(value: unknown): string | null {
  let date: Date | null = null;
  if (value instanceof Date) date = value;
  else if (typeof value === 'number' && Number.isFinite(value)) {
    date = new Date(value < 1e12 ? value * 1000 : value);
  } else if (typeof value === 'string') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) date = parsed;
  }
  if (!date || Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function hasAnyValue(p: YahooFundamentalsPoint): boolean {
  return [
    p.revenue,
    p.netIncome,
    p.stockholdersEquity,
    p.totalDebt,
    p.cash,
    p.operatingCashFlow,
    p.freeCashFlow,
  ].some((v) => v !== null);
}

export function mapFundamentalsRow(row: any): YahooFundamentalsPoint | null {
  const periodEnd = toIsoDate(row?.date);
  if (!periodEnd) return null;
  const point: YahooFundamentalsPoint = {
    periodEnd,
    revenue: pick(row, ['totalRevenue', 'operatingRevenue']),
    netIncome: pick(row, ['netIncomeCommonStockholders', 'netIncome']),
    sharesOutstanding: pick(row, ['ordinarySharesNumber']),
    stockholdersEquity: pick(row, ['stockholdersEquity', 'commonStockEquity']),
    totalDebt: pick(row, ['totalDebt']),
    cash: pick(row, ['cashCashEquivalentsAndShortTermInvestments', 'cashAndCashEquivalents']),
    operatingCashFlow: pick(row, ['operatingCashFlow', 'cashFlowFromContinuingOperatingActivities']),
    // Yahoo reports capex as a negative cash outflow; store the spend as a positive amount.
    capex: (() => {
      const v = pick(row, ['capitalExpenditure', 'capitalExpenditureReported']);
      return v === null ? null : Math.abs(v);
    })(),
    freeCashFlow: pick(row, ['freeCashFlow']),
  };
  return hasAnyValue(point) ? point : null;
}

async function timeSeries(
  ticker: string,
  type: 'annual' | 'trailing',
  yearsBack: number
): Promise<any[]> {
  const period1 = new Date();
  period1.setFullYear(period1.getFullYear() - yearsBack);
  try {
    const rows = await yahooFinance.fundamentalsTimeSeries(
      ticker,
      { period1: period1.toISOString().slice(0, 10), type, module: 'all' },
      // Yahoo's trailing rows don't match the library's schema; we validate fields ourselves.
      { validateResult: false }
    );
    return Array.isArray(rows) ? rows : [];
  } catch (err) {
    console.error("Yahoo %s fundamentals failed for %s:", type, ticker, err);
    return [];
  }
}

/**
 * Loads annual (up to ~6 fiscal years) and trailing-twelve-month fundamentals
 * from Yahoo Finance, plus trailing EPS and shares outstanding from quoteSummary.
 * Returns null when Yahoo has no fundamentals at all (ETFs, indices, unknown tickers).
 */
export async function fetchYahooFundamentals(
  ticker: string
): Promise<YahooFundamentals | null> {
  const normalized = ticker.trim().toUpperCase();
  const [annualRows, trailingRows, quote] = await Promise.all([
    timeSeries(normalized, 'annual', 7),
    timeSeries(normalized, 'trailing', 2),
    yahooFinance
      .quoteSummary(normalized, { modules: ['defaultKeyStatistics'] })
      .catch(() => null) as Promise<any>,
  ]);

  const annual = annualRows
    .map(mapFundamentalsRow)
    .filter((p): p is YahooFundamentalsPoint => p !== null)
    .sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));

  const trailing = trailingRows
    .map(mapFundamentalsRow)
    .filter((p): p is YahooFundamentalsPoint => p !== null)
    .sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  const ttm = trailing.length > 0 ? trailing[trailing.length - 1] : null;

  const keyStats = quote?.defaultKeyStatistics ?? {};
  const trailingEps = finite(keyStats.trailingEps);
  const sharesOutstanding = finite(keyStats.sharesOutstanding);

  if (annual.length === 0 && ttm === null && trailingEps === null) return null;

  return {
    fetchedAt: new Date().toISOString(),
    annual,
    ttm,
    trailingEps,
    sharesOutstanding,
  };
}
