import type {
  ForwardHorizonEvaluation,
  ForwardSnapshotEvaluation,
  HorizonReturnsMap,
  IndexedGrowthPoint,
  PortfolioComparison,
  PriceHistoryPoint,
  ScoreSnapshot,
  ScorecardHorizon,
  ScorecardHorizonSummary,
} from '@/types';

export const SCORECARD_HORIZONS: readonly ScorecardHorizon[] = [
  '1M',
  '3M',
  '6M',
  '12M',
] as const;

/** Approximate calendar-day window for each scorecard horizon. */
export const HORIZON_CALENDAR_DAYS: Record<ScorecardHorizon, number> = {
  '1M': 30,
  '3M': 91,
  '6M': 182,
  '12M': 365,
};

/** Approximate trading-day window for display and reference. */
export const HORIZON_TRADING_DAYS: Record<ScorecardHorizon, number> = {
  '1M': 21,
  '3M': 63,
  '6M': 126,
  '12M': 252,
};

export const BENCHMARK_SYMBOL = 'SPY';
export const MIN_TOP_DECILE_SIZE = 5;
export const TOP_DECILE_FRACTION = 0.1;

/**
 * Maximum calendar-day tolerance when matching a target calendar date against
 * trading-day price history (covers weekends, market holidays, and Yahoo 1Y
 * boundary offsets without matching genuinely short histories).
 */
export const MAX_DATE_MATCH_GAP_DAYS = 10;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function parseUtcDateMs(isoDate: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

/** Adds (or subtracts when negative) whole calendar days to a YYYY-MM-DD UTC date. */
export function addCalendarDays(isoDate: string, days: number): string {
  const ms = parseUtcDateMs(isoDate);
  if (ms === null) return isoDate;
  return new Date(ms + days * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Signed whole-day difference `toDate - fromDate` in UTC calendar days. */
export function diffCalendarDays(fromDate: string, toDate: string): number {
  const fromMs = parseUtcDateMs(fromDate);
  const toMs = parseUtcDateMs(toDate);
  if (fromMs === null || toMs === null) return 0;
  return Math.round((toMs - fromMs) / MS_PER_DAY);
}

/**
 * Filters invalid points and returns a copy sorted ascending by YYYY-MM-DD date
 * (deduplicating identical dates by keeping the last entry).
 */
export function normalizePriceHistory(
  history: readonly PriceHistoryPoint[] | null | undefined
): PriceHistoryPoint[] {
  if (!history || history.length === 0) return [];

  const byDate = new Map<string, number>();
  for (const pt of history) {
    if (!pt || typeof pt.date !== 'string') continue;
    const date = pt.date.slice(0, 10);
    if (parseUtcDateMs(date) === null) continue;
    if (typeof pt.close !== 'number' || !Number.isFinite(pt.close) || pt.close <= 0) {
      continue;
    }
    byDate.set(date, pt.close);
  }

  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, close]) => ({ date, close }));
}

/**
 * Finds the latest trading point with `date <= targetDate` within `maxGapDays`.
 */
function findPointOnOrBefore(
  sorted: readonly PriceHistoryPoint[],
  targetDate: string,
  maxGapDays: number
): PriceHistoryPoint | null {
  let candidate: PriceHistoryPoint | null = null;
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (sorted[i].date <= targetDate) {
      candidate = sorted[i];
      break;
    }
  }
  if (!candidate) return null;
  const gap = diffCalendarDays(candidate.date, targetDate);
  return gap >= 0 && gap <= maxGapDays ? candidate : null;
}

/**
 * Finds the earliest trading point with `date >= targetDate` within `maxGapDays`.
 */
function findPointOnOrAfter(
  sorted: readonly PriceHistoryPoint[],
  targetDate: string,
  maxGapDays: number
): PriceHistoryPoint | null {
  let candidate: PriceHistoryPoint | null = null;
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i].date >= targetDate) {
      candidate = sorted[i];
      break;
    }
  }
  if (!candidate) return null;
  const gap = diffCalendarDays(targetDate, candidate.date);
  return gap >= 0 && gap <= maxGapDays ? candidate : null;
}

function computePctReturn(startClose: number, endClose: number): number | null {
  if (
    !Number.isFinite(startClose) ||
    !Number.isFinite(endClose) ||
    startClose <= 0 ||
    endClose <= 0
  ) {
    return null;
  }
  return round2(((endClose - startClose) / startClose) * 100);
}

/**
 * Computes retrospective price return (%) over a given horizon (1M, 3M, 6M, 12M)
 * ending at `asOfDate` (or the latest point in `history` when omitted).
 * Returns `null` if history is too short or missing prices around the window.
 */
export function computeHorizonReturn(
  history: readonly PriceHistoryPoint[] | null | undefined,
  horizon: ScorecardHorizon,
  asOfDate?: string
): number | null {
  const sorted = normalizePriceHistory(history);
  if (sorted.length < 2) return null;

  const endPoint = asOfDate
    ? findPointOnOrBefore(sorted, asOfDate.slice(0, 10), MAX_DATE_MATCH_GAP_DAYS)
    : sorted[sorted.length - 1];
  if (!endPoint) return null;

  const targetStartDate = addCalendarDays(endPoint.date, -HORIZON_CALENDAR_DAYS[horizon]);

  // Prefer the latest close on or before the target start date; if the history
  // starts slightly after due to weekends/holidays (e.g. Yahoo 1Y window),
  // fall back to the first close on or after within MAX_DATE_MATCH_GAP_DAYS.
  let startPoint = findPointOnOrBefore(sorted, targetStartDate, MAX_DATE_MATCH_GAP_DAYS);
  if (!startPoint) {
    startPoint = findPointOnOrAfter(sorted, targetStartDate, MAX_DATE_MATCH_GAP_DAYS);
  }
  if (!startPoint || startPoint.date >= endPoint.date) return null;

  return computePctReturn(startPoint.close, endPoint.close);
}

/**
 * Computes all four standard horizon returns (1M, 3M, 6M, 12M) for a price series.
 */
export function computeAllHorizonReturns(
  history: readonly PriceHistoryPoint[] | null | undefined,
  asOfDate?: string
): HorizonReturnsMap {
  return {
    '1M': computeHorizonReturn(history, '1M', asOfDate),
    '3M': computeHorizonReturn(history, '3M', asOfDate),
    '6M': computeHorizonReturn(history, '6M', asOfDate),
    '12M': computeHorizonReturn(history, '12M', asOfDate),
  };
}

/**
 * Computes forward price return (%) from a specific snapshot date to `endDate`
 * (or the latest available close when `endDate` is omitted).
 * - Matches `startDate` to the exact trading date, or the next trading day
 *   within tolerance (falling back to the previous trading day when the snapshot
 *   is taken on a weekend/holiday with no subsequent trading day yet).
 * - Returns `0` when start and end resolve to the same trading day (0 trading days elapsed).
 * - Returns `null` when history does not cover the snapshot window.
 */
export function computeReturnFromDate(
  history: readonly PriceHistoryPoint[] | null | undefined,
  startDate: string,
  endDate?: string
): number | null {
  const sorted = normalizePriceHistory(history);
  if (sorted.length === 0) return null;

  const normalizedStart = startDate.slice(0, 10);
  if (parseUtcDateMs(normalizedStart) === null) return null;

  const endPoint = endDate
    ? findPointOnOrBefore(sorted, endDate.slice(0, 10), MAX_DATE_MATCH_GAP_DAYS) ??
      findPointOnOrAfter(sorted, endDate.slice(0, 10), MAX_DATE_MATCH_GAP_DAYS)
    : sorted[sorted.length - 1];
  if (!endPoint) return null;

  const startPoint =
    findPointOnOrAfter(sorted, normalizedStart, MAX_DATE_MATCH_GAP_DAYS) ??
    findPointOnOrBefore(sorted, normalizedStart, MAX_DATE_MATCH_GAP_DAYS);
  if (!startPoint) return null;

  if (startPoint.date > endPoint.date) {
    // Snapshot was taken after the last trading close (e.g. Saturday snapshot
    // with Friday as latest close) — treat as 0% only if within gap tolerance.
    const gap = diffCalendarDays(endPoint.date, startPoint.date);
    if (gap <= MAX_DATE_MATCH_GAP_DAYS) return 0;
    return null;
  }

  if (startPoint.date === endPoint.date) return 0;
  return computePctReturn(startPoint.close, endPoint.close);
}

/**
 * Selects the top decile (top 10%, minimum 5 stocks) ordered by composite score
 * descending, excluding entries with a missing (`null`) composite score.
 * Ties are broken deterministically by `symbol` ascending.
 */
export function selectTopDecile<T extends { symbol: string; compositeScore: number | null }>(
  items: readonly T[],
  options: { fraction?: number; minCount?: number } = {}
): Array<T & { compositeScore: number }> {
  const fraction = options.fraction ?? TOP_DECILE_FRACTION;
  const minCount = options.minCount ?? MIN_TOP_DECILE_SIZE;

  const eligible: Array<T & { compositeScore: number }> = [];
  const seen = new Set<string>();

  for (const item of items) {
    const sym = item.symbol.trim().toUpperCase();
    if (!sym || seen.has(sym)) continue;
    if (typeof item.compositeScore !== 'number' || !Number.isFinite(item.compositeScore)) {
      continue;
    }
    seen.add(sym);
    eligible.push({ ...item, symbol: sym, compositeScore: item.compositeScore });
  }

  if (eligible.length === 0) return [];

  eligible.sort((a, b) => {
    if (b.compositeScore !== a.compositeScore) {
      return b.compositeScore - a.compositeScore;
    }
    return a.symbol.localeCompare(b.symbol);
  });

  const targetCount = Math.min(
    eligible.length,
    Math.max(minCount, Math.ceil(eligible.length * fraction))
  );
  return eligible.slice(0, targetCount);
}

/**
 * Aggregates individual stock returns against a benchmark SPY return into an
 * equal-weight portfolio comparison (excluding tickers with `null` returns).
 */
export function summarizePortfolioReturns(
  returns: ReadonlyArray<number | null>,
  spyReturn: number | null
): PortfolioComparison {
  const totalCount = returns.length;
  const valid = returns.filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v)
  );
  const coveredCount = valid.length;

  const portfolioReturn =
    coveredCount > 0
      ? round2(valid.reduce((sum, r) => sum + r, 0) / coveredCount)
      : null;

  const validSpy =
    typeof spyReturn === 'number' && Number.isFinite(spyReturn) ? round2(spyReturn) : null;

  const excessReturn =
    portfolioReturn !== null && validSpy !== null
      ? round2(portfolioReturn - validSpy)
      : null;

  let beatCount = 0;
  if (validSpy !== null) {
    for (const r of valid) {
      if (r > validSpy) beatCount += 1;
    }
  }

  const hitRate =
    coveredCount > 0 && validSpy !== null
      ? round1((beatCount / coveredCount) * 100)
      : null;

  return {
    portfolioReturn,
    spyReturn: validSpy,
    excessReturn,
    hitRate,
    beatCount,
    coveredCount,
    totalCount,
  };
}

/**
 * Evaluates an equal-weight portfolio of `tickers` vs SPY across a single
 * retrospective horizon (1M, 3M, 6M, or 12M).
 */
export function comparePortfolioHorizon(
  tickers: readonly string[],
  historiesByTicker: Record<string, readonly PriceHistoryPoint[] | undefined>,
  spyHistory: readonly PriceHistoryPoint[] | null | undefined,
  horizon: ScorecardHorizon,
  asOfDate?: string
): PortfolioComparison {
  const uniqueTickers = [...new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))];
  const spySorted = normalizePriceHistory(spyHistory);
  const anchorDate = asOfDate ?? spySorted[spySorted.length - 1]?.date;

  const spyReturn = computeHorizonReturn(spySorted, horizon, anchorDate);
  const stockReturns = uniqueTickers.map((ticker) =>
    computeHorizonReturn(historiesByTicker[ticker], horizon, anchorDate)
  );

  return summarizePortfolioReturns(stockReturns, spyReturn);
}

/**
 * Builds the 1M/3M/6M/12M retrospective backtest summary table for a group of
 * stocks (e.g. top decile or watchlist) against SPY.
 */
export function buildBacktestSummary(
  tickers: readonly string[],
  historiesByTicker: Record<string, readonly PriceHistoryPoint[] | undefined>,
  spyHistory: readonly PriceHistoryPoint[] | null | undefined,
  asOfDate?: string
): ScorecardHorizonSummary[] {
  return SCORECARD_HORIZONS.map((horizon) => {
    const cmp = comparePortfolioHorizon(
      tickers,
      historiesByTicker,
      spyHistory,
      horizon,
      asOfDate
    );
    return {
      horizon,
      topDecileReturn: cmp.portfolioReturn,
      spyReturn: cmp.spyReturn,
      excessReturn: cmp.excessReturn,
      hitRate: cmp.hitRate,
      coveredCount: cmp.coveredCount,
      totalCount: cmp.totalCount,
    };
  });
}

/**
 * Builds an equal-weight indexed growth series (base = 100) comparing `tickers`
 * against SPY over SPY's available date range.
 * Only tickers that have a valid close near the start date are included in the
 * equal-weight basket so mid-period entries do not distort the curve.
 */
export function buildIndexedGrowthSeries(
  tickers: readonly string[],
  historiesByTicker: Record<string, readonly PriceHistoryPoint[] | undefined>,
  spyHistory: readonly PriceHistoryPoint[] | null | undefined
): IndexedGrowthPoint[] {
  const spySorted = normalizePriceHistory(spyHistory);
  if (spySorted.length < 2) return [];

  const startDate = spySorted[0].date;
  const spyStart = spySorted[0].close;

  const uniqueTickers = [...new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))];

  // Prepare each ticker's sorted history and anchor price near startDate
  const alignedTickers: Array<{
    history: PriceHistoryPoint[];
    startClose: number;
    cursor: number;
    lastClose: number;
  }> = [];

  for (const ticker of uniqueTickers) {
    const sorted = normalizePriceHistory(historiesByTicker[ticker]);
    if (sorted.length < 2) continue;
    const anchor =
      findPointOnOrBefore(sorted, startDate, MAX_DATE_MATCH_GAP_DAYS) ??
      findPointOnOrAfter(sorted, startDate, MAX_DATE_MATCH_GAP_DAYS);
    if (!anchor) continue;
    alignedTickers.push({
      history: sorted,
      startClose: anchor.close,
      cursor: 0,
      lastClose: anchor.close,
    });
  }

  return spySorted.map((spyPt) => {
    const spyIndex = round2((spyPt.close / spyStart) * 100);

    if (alignedTickers.length === 0) {
      return { date: spyPt.date, portfolio: null, spy: spyIndex };
    }

    let sumIndexed = 0;
    for (const t of alignedTickers) {
      while (
        t.cursor + 1 < t.history.length &&
        t.history[t.cursor + 1].date <= spyPt.date
      ) {
        t.cursor += 1;
      }
      if (t.history[t.cursor].date <= spyPt.date) {
        t.lastClose = t.history[t.cursor].close;
      }
      sumIndexed += (t.lastClose / t.startClose) * 100;
    }

    return {
      date: spyPt.date,
      portfolio: round2(sumIndexed / alignedTickers.length),
      spy: spyIndex,
    };
  });
}

/**
 * Evaluates saved localStorage `ScoreSnapshot` entries for forward tracking
 * against SPY (no look-ahead bias once recorded).
 *
 * For each distinct snapshot date:
 * 1. Selects the snapshot's top-decile stocks based strictly on the scores
 *    recorded on that date (or uses `overrideTickers` if provided, e.g. watchlist).
 * 2. Computes live "since snapshot" equal-weight return vs SPY through `asOfDate`.
 * 3. Evaluates 1M, 3M, 6M, and 12M forward horizon buckets:
 *    - Elapsed horizons report actual return from `snapshotDate` to `targetDate`.
 *    - Unelapsed horizons are marked `pending` with `daysRemaining`.
 */
export function evaluateForwardSnapshots(params: {
  snapshots: readonly ScoreSnapshot[];
  historiesByTicker: Record<string, readonly PriceHistoryPoint[] | undefined>;
  spyHistory: readonly PriceHistoryPoint[] | null | undefined;
  asOfDate?: string;
  overrideTickers?: readonly string[];
}): ForwardSnapshotEvaluation[] {
  const { snapshots, historiesByTicker, spyHistory, overrideTickers } = params;
  const spySorted = normalizePriceHistory(spyHistory);
  const latestSpyDate = spySorted[spySorted.length - 1]?.date;
  const asOfDate =
    params.asOfDate?.slice(0, 10) ??
    latestSpyDate ??
    new Date().toISOString().slice(0, 10);

  // Group snapshots by YYYY-MM-DD date
  const byDate = new Map<string, ScoreSnapshot[]>();
  for (const snap of snapshots) {
    const date = snap.snapshot_date.slice(0, 10);
    if (parseUtcDateMs(date) === null) continue;
    const list = byDate.get(date);
    if (list) list.push(snap);
    else byDate.set(date, [snap]);
  }

  const sortedDates = [...byDate.keys()].sort((a, b) => b.localeCompare(a));

  return sortedDates.map((snapshotDate) => {
    const daySnapshots = byDate.get(snapshotDate) ?? [];
    const scoreBySymbol = new Map<string, number | null>();
    for (const s of daySnapshots) {
      scoreBySymbol.set(s.ticker.trim().toUpperCase(), s.overall_score);
    }

    const selectedSymbols = overrideTickers
      ? [...new Set(overrideTickers.map((t) => t.trim().toUpperCase()).filter(Boolean))]
      : selectTopDecile(
          daySnapshots.map((s) => ({
            symbol: s.ticker,
            compositeScore: s.overall_score,
          }))
        ).map((item) => item.symbol);

    const elapsedDays = Math.max(0, diffCalendarDays(snapshotDate, asOfDate));

    // Live "since snapshot" performance through latest available price
    const spySince = computeReturnFromDate(spySorted, snapshotDate, asOfDate);
    const perStockSinceSnapshot = selectedSymbols.map((symbol) => {
      const stockReturn = computeReturnFromDate(
        historiesByTicker[symbol],
        snapshotDate,
        asOfDate
      );
      const excessReturn =
        stockReturn !== null && spySince !== null ? round2(stockReturn - spySince) : null;
      return {
        symbol,
        snapshotScore: scoreBySymbol.get(symbol) ?? null,
        stockReturn,
        excessReturn,
      };
    });

    const sinceSnapshot = summarizePortfolioReturns(
      perStockSinceSnapshot.map((s) => s.stockReturn),
      spySince
    );

    // 1M / 3M / 6M / 12M forward horizon buckets
    const horizons = {} as Record<ScorecardHorizon, ForwardHorizonEvaluation>;
    for (const horizon of SCORECARD_HORIZONS) {
      const requiredDays = HORIZON_CALENDAR_DAYS[horizon];
      const targetDate = addCalendarDays(snapshotDate, requiredDays);

      if (elapsedDays < requiredDays) {
        horizons[horizon] = {
          horizon,
          status: 'pending',
          targetDate,
          daysRemaining: requiredDays - elapsedDays,
          portfolioReturn: null,
          spyReturn: null,
          excessReturn: null,
          hitRate: null,
          coveredCount: 0,
          totalCount: selectedSymbols.length,
        };
      } else {
        const spyHorizon = computeReturnFromDate(spySorted, snapshotDate, targetDate);
        const stockHorizonReturns = selectedSymbols.map((symbol) =>
          computeReturnFromDate(historiesByTicker[symbol], snapshotDate, targetDate)
        );
        const cmp = summarizePortfolioReturns(stockHorizonReturns, spyHorizon);
        horizons[horizon] = {
          horizon,
          status: 'elapsed',
          targetDate,
          daysRemaining: 0,
          portfolioReturn: cmp.portfolioReturn,
          spyReturn: cmp.spyReturn,
          excessReturn: cmp.excessReturn,
          hitRate: cmp.hitRate,
          coveredCount: cmp.coveredCount,
          totalCount: cmp.totalCount,
        };
      }
    }

    return {
      snapshotDate,
      asOfDate,
      elapsedDays,
      universeCount: daySnapshots.length,
      topDecileTickers: selectedSymbols,
      sinceSnapshot,
      perStockSinceSnapshot,
      horizons,
    };
  });
}
