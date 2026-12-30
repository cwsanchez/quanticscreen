import type {
  AnnualFundamentalsRow,
  EdgarAnnualRow,
  EdgarFactPoint,
  EdgarFundamentals,
  MergedMetric,
  StockFundamentals,
  StockMetrics,
  VerificationStatus,
} from '@/types';

/** Relative tolerance (5%) for comparing SEC EDGAR values against Yahoo Finance. */
export const VERIFICATION_TOLERANCE = 0.05;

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

/**
 * Compares an EDGAR value against a Yahoo Finance value using relative tolerance.
 * Returns `null` when Yahoo has no value to compare against.
 */
export function verifyAgainstYahoo(
  edgarValue: number,
  yahooValue: number | null | undefined,
  tolerance = VERIFICATION_TOLERANCE
): VerificationStatus | null {
  if (!isFiniteNum(yahooValue)) return null;
  if (edgarValue === 0 && yahooValue === 0) return 'match';
  const scale = Math.max(Math.abs(edgarValue), Math.abs(yahooValue));
  if (scale === 0) return 'match';
  return Math.abs(edgarValue - yahooValue) / scale <= tolerance ? 'match' : 'differs';
}

function fromEdgarPoint(
  point: EdgarFactPoint | null,
  yahooValue?: number | null,
  yahooAsOf?: string | null,
  compareYahoo = true
): MergedMetric {
  if (point && isFiniteNum(point.value)) {
    const verification = compareYahoo
      ? verifyAgainstYahoo(point.value, yahooValue)
      : null;
    return {
      value: point.value,
      source: 'SEC EDGAR',
      asOf: point.periodEnd,
      filed: point.filed,
      tag: point.tag,
      verification,
      yahooValue: verification ? (yahooValue ?? null) : null,
    };
  }

  if (isFiniteNum(yahooValue)) {
    return {
      value: yahooValue,
      source: 'Yahoo Finance',
      asOf: yahooAsOf ?? null,
      filed: null,
      tag: null,
      verification: null,
      yahooValue: null,
    };
  }

  return { ...EMPTY_METRIC };
}

function fromDerivedEdgar(
  value: number | null,
  parts: Array<EdgarFactPoint | null>,
  yahooValue?: number | null,
  yahooAsOf?: string | null,
  compareYahoo = true
): MergedMetric {
  const validParts = parts.filter((p): p is EdgarFactPoint => p !== null);
  if (isFiniteNum(value) && validParts.length > 0) {
    const latestAsOf = validParts.reduce(
      (max, p) => (p.periodEnd > max ? p.periodEnd : max),
      validParts[0].periodEnd
    );
    const latestFiled = validParts.reduce(
      (max, p) => (p.filed > max ? p.filed : max),
      validParts[0].filed
    );
    const verification = compareYahoo
      ? verifyAgainstYahoo(value, yahooValue)
      : null;
    return {
      value,
      source: 'SEC EDGAR',
      asOf: latestAsOf,
      filed: latestFiled,
      tag: 'Derived (EDGAR)',
      verification,
      yahooValue: verification ? (yahooValue ?? null) : null,
    };
  }

  if (isFiniteNum(yahooValue)) {
    return {
      value: yahooValue,
      source: 'Yahoo Finance',
      asOf: yahooAsOf ?? null,
      filed: null,
      tag: null,
      verification: null,
      yahooValue: null,
    };
  }

  return { ...EMPTY_METRIC };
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

function computeYoYGrowth(
  current: EdgarFactPoint | null,
  previous: EdgarFactPoint | null
): number | null {
  if (!current || !previous || previous.value <= 0) return null;
  return ((current.value - previous.value) / Math.abs(previous.value)) * 100;
}

function mapAnnualRow(
  row: EdgarAnnualRow,
  prevRow: EdgarAnnualRow | null
): AnnualFundamentalsRow {
  const rev = row.revenue;
  const ni = row.netIncome;
  const fcf = row.freeCashFlow;
  const eq = row.stockholdersEquity;
  const debt = row.totalDebt;

  const isConsecutive =
    prevRow !== null && row.fiscalYear === prevRow.fiscalYear + 1;
  const revGrowthVal = isConsecutive
    ? computeYoYGrowth(rev, prevRow.revenue)
    : null;

  return {
    fiscalYear: row.fiscalYear,
    label: row.label,
    periodEnd: row.periodEnd,
    revenue: fromEdgarPoint(rev),
    netIncome: fromEdgarPoint(ni),
    dilutedEps: fromEdgarPoint(row.dilutedEps),
    dilutedShares: fromEdgarPoint(row.dilutedShares),
    sharesOutstanding: fromEdgarPoint(row.sharesOutstanding),
    stockholdersEquity: fromEdgarPoint(eq),
    totalDebt: fromEdgarPoint(debt),
    cash: fromEdgarPoint(row.cash),
    operatingCashFlow: fromEdgarPoint(row.operatingCashFlow),
    capex: fromEdgarPoint(row.capex),
    freeCashFlow: fromEdgarPoint(fcf),
    revenueGrowthYoY: fromDerivedEdgar(
      revGrowthVal,
      isConsecutive ? [rev, prevRow.revenue] : [],
      null,
      null,
      false
    ),
    netMargin: fromDerivedEdgar(
      safePercent(ni?.value ?? null, rev?.value ?? null),
      [ni, rev],
      null,
      null,
      false
    ),
    fcfMargin: fromDerivedEdgar(
      safePercent(fcf?.value ?? null, rev?.value ?? null),
      [fcf, rev],
      null,
      null,
      false
    ),
    roe: fromDerivedEdgar(
      safePercent(ni?.value ?? null, eq?.value ?? null),
      [ni, eq],
      null,
      null,
      false
    ),
    debtToEquity: fromDerivedEdgar(
      safeRatio(debt?.value ?? null, eq?.value ?? null),
      [debt, eq],
      null,
      null,
      false
    ),
  };
}

/**
 * Merges SEC EDGAR fundamentals with stored Yahoo Finance metrics.
 * - Prefers SEC EDGAR wherever EDGAR provides a value.
 * - Falls back to Yahoo Finance where Yahoo reports an equivalent metric.
 * - Cross-verifies apples-to-apples TTM / point-in-time values when both exist.
 * - Missing values remain `null`, never `0`.
 */
export function mergeFundamentals(
  ticker: string,
  edgar: EdgarFundamentals | null,
  yahoo: StockMetrics | null
): StockFundamentals {
  const normalizedTicker = ticker.trim().toUpperCase();
  const yahooAsOf = yahoo?.fetch_timestamp ?? null;

  const annualRows: AnnualFundamentalsRow[] = (edgar?.annual ?? []).map(
    (row, idx, arr) => mapAnnualRow(row, idx > 0 ? arr[idx - 1] : null)
  );

  const ttm = edgar?.ttm;
  const rev = ttm?.revenue ?? null;
  const ni = ttm?.netIncome ?? null;
  const fcf = ttm?.freeCashFlow ?? null;
  const eq = ttm?.stockholdersEquity ?? null;
  const debt = ttm?.totalDebt ?? null;

  // Annual YoY revenue growth from the latest two consecutive fiscal years.
  const latestAnnualRow =
    edgar && edgar.annual.length >= 2
      ? edgar.annual[edgar.annual.length - 1]
      : null;
  const priorAnnualRow =
    edgar && edgar.annual.length >= 2
      ? edgar.annual[edgar.annual.length - 2]
      : null;
  const consecutiveAnnuals =
    latestAnnualRow !== null &&
    priorAnnualRow !== null &&
    latestAnnualRow.fiscalYear === priorAnnualRow.fiscalYear + 1;
  const edgarRevGrowth = consecutiveAnnuals
    ? computeYoYGrowth(latestAnnualRow.revenue, priorAnnualRow.revenue)
    : null;

  return {
    ticker: normalizedTicker,
    cik: edgar?.cik ?? null,
    entityName: edgar?.entityName || yahoo?.['Company Name'] || null,
    edgarAvailable: edgar !== null,
    fetchedAt: edgar?.fetchedAt ?? yahooAsOf ?? new Date().toISOString(),
    annual: annualRows,
    ttm: {
      revenue: fromEdgarPoint(rev),
      netIncome: fromEdgarPoint(ni),
      dilutedEps: fromEdgarPoint(ttm?.dilutedEps ?? null),
      dilutedShares: fromEdgarPoint(ttm?.dilutedShares ?? null),
      sharesOutstanding: fromEdgarPoint(ttm?.sharesOutstanding ?? null),
      stockholdersEquity: fromEdgarPoint(eq),
      totalDebt: fromEdgarPoint(
        debt,
        yahoo?.['Total Debt'],
        yahooAsOf,
        true
      ),
      cash: fromEdgarPoint(
        ttm?.cash ?? null,
        yahoo?.['Total Cash'],
        yahooAsOf,
        true
      ),
      operatingCashFlow: fromEdgarPoint(ttm?.operatingCashFlow ?? null),
      capex: fromEdgarPoint(ttm?.capex ?? null),
      freeCashFlow: fromEdgarPoint(
        fcf,
        yahoo?.['FCF Actual'],
        yahooAsOf,
        true
      ),
      // Yahoo's `Revenue Growth` is quarterly YoY whereas EDGAR's is annual YoY,
      // so use Yahoo as fallback only without flagging cross-definition differences.
      revenueGrowthYoY: fromDerivedEdgar(
        edgarRevGrowth,
        consecutiveAnnuals
          ? [latestAnnualRow.revenue, priorAnnualRow.revenue]
          : [],
        yahoo?.['Revenue Growth'],
        yahooAsOf,
        false
      ),
      netMargin: fromDerivedEdgar(
        safePercent(ni?.value ?? null, rev?.value ?? null),
        [ni, rev],
        yahoo?.['Net Profit Margin'],
        yahooAsOf,
        true
      ),
      fcfMargin: fromDerivedEdgar(
        safePercent(fcf?.value ?? null, rev?.value ?? null),
        [fcf, rev],
        null,
        null,
        false
      ),
      roe: fromDerivedEdgar(
        safePercent(ni?.value ?? null, eq?.value ?? null),
        [ni, eq],
        yahoo?.ROE,
        yahooAsOf,
        true
      ),
      debtToEquity: fromDerivedEdgar(
        safeRatio(debt?.value ?? null, eq?.value ?? null),
        [debt, eq],
        yahoo?.['D/E'],
        yahooAsOf,
        true
      ),
    },
  };
}
