import { isYahooStale, YAHOO_CORE_KEYS, YAHOO_STALE_DAYS } from '@/lib/data-health';
import type { UpcomingEarningsInfo } from '@/lib/earnings';
import {
  computePriceChangePct,
  diffScoreSnapshots,
  selectPreviousSnapshotDate,
} from '@/lib/snapshots';
import type {
  DailyDigestResponse,
  DigestBigMove,
  DigestDataFlag,
  DigestEarningsItem,
  DigestExtreme,
  DigestScoreChange,
  DigestThesisComparison,
  EarningsAvailability,
  ScoreSnapshot,
  StockMetrics,
  TargetCrossing,
  ThesisNote,
} from '@/types';

/** Price within this percentage of 52W high or 52W low counts as at an extreme. */
export const HIGH_LOW_TOLERANCE_PCT = 1.0;

/** Absolute percentage price change vs previous snapshot that qualifies as a big move. */
export const BIG_MOVE_THRESHOLD_PCT = 3.0;

/** Minimum missing core Yahoo metrics (out of 19) to raise a missing-data flag. */
export const MISSING_METRICS_FLAG_THRESHOLD = 4;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface PriceTargetComparison {
  /** (price - target) / target * 100. Negative means below target. */
  pctVsTarget: number;
  direction: 'below' | 'above' | 'at';
  label: string;
}

/**
 * Compares a stock's current price against a thesis target price.
 * Returns null if either value is missing or target <= 0.
 */
export function comparePriceToTarget(
  currentPrice: number | null,
  targetPrice: number | null
): PriceTargetComparison | null {
  if (
    currentPrice === null ||
    targetPrice === null ||
    !Number.isFinite(currentPrice) ||
    !Number.isFinite(targetPrice) ||
    targetPrice <= 0
  ) {
    return null;
  }

  const rawPct = ((currentPrice - targetPrice) / targetPrice) * 100;
  const pctVsTarget = Math.round(rawPct * 10) / 10;

  if (Math.abs(pctVsTarget) < 0.05) {
    return { pctVsTarget: 0, direction: 'at', label: 'At target' };
  }
  if (pctVsTarget < 0) {
    return {
      pctVsTarget,
      direction: 'below',
      label: `${Math.abs(pctVsTarget).toFixed(1)}% below target`,
    };
  }
  return {
    pctVsTarget,
    direction: 'above',
    label: `${pctVsTarget.toFixed(1)}% above target`,
  };
}

export function detectTargetCrossing(
  previousPrice: number | null,
  currentPrice: number | null,
  targetPrice: number
): TargetCrossing {
  if (
    previousPrice === null ||
    currentPrice === null ||
    !Number.isFinite(previousPrice) ||
    !Number.isFinite(currentPrice) ||
    !Number.isFinite(targetPrice) ||
    targetPrice <= 0
  ) {
    return null;
  }
  if (previousPrice < targetPrice && currentPrice >= targetPrice) return 'above';
  if (previousPrice > targetPrice && currentPrice <= targetPrice) return 'below';
  return null;
}

function isNearHigh(price: number | null, high: number | null): boolean {
  if (price === null || high === null || high <= 0) return false;
  return price >= high * (1 - HIGH_LOW_TOLERANCE_PCT / 100);
}

function isNearLow(price: number | null, low: number | null): boolean {
  if (price === null || low === null || low <= 0) return false;
  return price <= low * (1 + HIGH_LOW_TOLERANCE_PCT / 100);
}

function daysBetweenIsoDates(fromIso: string, toIso: string): number | null {
  const fromMs = Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`);
  const toMs = Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) return null;
  return Math.round((toMs - fromMs) / MS_PER_DAY);
}

function maxAbsFactorDelta(deltas: DigestScoreChange['factorDeltas']): number {
  const values = Object.values(deltas).filter((v): v is number => v !== null);
  return values.length > 0 ? Math.max(...values.map((v) => Math.abs(v))) : 0;
}

export interface DigestInput {
  /** Today's calendar date (YYYY-MM-DD). */
  digestDate: string;
  nowMs?: number;
  watchlistTickers: string[];
  thesisNotes: ThesisNote[];
  metricsByTicker: Map<string, StockMetrics>;
  /**
   * Live current scores for today (built from the latest screener/M2 scores).
   * When provided, these are compared against the last previous-day snapshot
   * (never today's stored snapshot). When omitted, falls back to any snapshot
   * in `snapshots` matching `digestDate`.
   */
  currentSnapshots?: ScoreSnapshot[];
  /** Stored local snapshots (may include today's snapshot as well as prior days). */
  snapshots: ScoreSnapshot[];
  /** Optional explicit snapshot date overrides. */
  latestSnapshotDate?: string | null;
  previousSnapshotDate?: string | null;
  earningsByTicker?: Map<string, UpcomingEarningsInfo | null>;
  earningsStatus?: EarningsAvailability;
}

/**
 * Pure function that builds the complete Daily Digest from watchlist, thesis
 * notes, live current scores, previous-day local snapshot, current metrics,
 * and earnings dates.
 */
export function buildDailyDigest(input: DigestInput): DailyDigestResponse {
  const {
    digestDate,
    nowMs = Date.now(),
    watchlistTickers,
    thesisNotes,
    metricsByTicker,
    currentSnapshots,
    snapshots,
    earningsByTicker = new Map<string, UpcomingEarningsInfo | null>(),
    earningsStatus = 'ok',
  } = input;

  const today = digestDate.slice(0, 10);
  const uniqueWatchlist = [...new Set(watchlistTickers.map((t) => t.toUpperCase()))];
  const noteByTicker = new Map<string, ThesisNote>();
  for (const note of thesisNotes) {
    noteByTicker.set(note.ticker.toUpperCase(), note);
  }

  // Digest universe = watchlist ∪ stocks with a thesis note.
  const universe = [...new Set([...uniqueWatchlist, ...noteByTicker.keys()])].sort((a, b) =>
    a.localeCompare(b)
  );

  // Previous-day snapshot MUST be strictly earlier than today (never today's own snapshot).
  const previousSnapshotDate =
    input.previousSnapshotDate !== undefined
      ? input.previousSnapshotDate
      : selectPreviousSnapshotDate(snapshots, today);

  const todaySnapshotSaved = snapshots.some((s) => s.snapshot_date.slice(0, 10) === today);

  const latestByTicker = new Map<string, ScoreSnapshot>();
  if (currentSnapshots && currentSnapshots.length > 0) {
    for (const snap of currentSnapshots) {
      latestByTicker.set(snap.ticker.toUpperCase(), snap);
    }
  } else {
    for (const snap of snapshots) {
      if (snap.snapshot_date.slice(0, 10) === today) {
        latestByTicker.set(snap.ticker.toUpperCase(), snap);
      }
    }
  }

  const previousByTicker = new Map<string, ScoreSnapshot>();
  if (previousSnapshotDate) {
    for (const snap of snapshots) {
      if (snap.snapshot_date.slice(0, 10) === previousSnapshotDate) {
        previousByTicker.set(snap.ticker.toUpperCase(), snap);
      }
    }
  }

  const latestSnapshotDate =
    input.latestSnapshotDate !== undefined
      ? input.latestSnapshotDate
      : latestByTicker.size > 0 || todaySnapshotSaved
        ? today
        : null;

  const hasPreviousSnapshot = previousSnapshotDate !== null;

  const companyNameFor = (ticker: string): string | null =>
    metricsByTicker.get(ticker)?.['Company Name'] ?? null;

  // 1. Biggest score changes since previous-day snapshot
  const scoreChanges: DigestScoreChange[] = [];
  if (hasPreviousSnapshot) {
    for (const ticker of universe) {
      const latest = latestByTicker.get(ticker);
      const previous = previousByTicker.get(ticker) ?? null;
      if (!latest || !previous) continue;
      const diff = diffScoreSnapshots(latest, previous);
      const hasFactorChange = maxAbsFactorDelta(diff.factorDeltas) > 0;
      if (diff.overallDelta === null && !hasFactorChange) continue;
      if (diff.overallDelta === 0 && !hasFactorChange) continue;

      scoreChanges.push({
        ticker,
        companyName: companyNameFor(ticker),
        latestOverall: diff.latestOverall,
        previousOverall: diff.previousOverall,
        overallDelta: diff.overallDelta,
        latestFactors: diff.latestFactors,
        factorDeltas: diff.factorDeltas,
      });
    }

    scoreChanges.sort((a, b) => {
      const aAbs = a.overallDelta !== null ? Math.abs(a.overallDelta) : -1;
      const bAbs = b.overallDelta !== null ? Math.abs(b.overallDelta) : -1;
      if (bAbs !== aAbs) return bAbs - aAbs;
      const factorDiff = maxAbsFactorDelta(b.factorDeltas) - maxAbsFactorDelta(a.factorDeltas);
      if (factorDiff !== 0) return factorDiff;
      return a.ticker.localeCompare(b.ticker);
    });
  }

  // 2. New 52-week highs and lows
  const fiftyTwoWeekExtremes: DigestExtreme[] = [];
  for (const ticker of universe) {
    const metrics = metricsByTicker.get(ticker);
    const latest = latestByTicker.get(ticker) ?? null;
    const previous = previousByTicker.get(ticker) ?? null;

    const price = metrics?.['Current Price'] ?? latest?.price ?? null;
    const high = metrics?.['52W High'] ?? latest?.w52_high ?? null;
    const low = metrics?.['52W Low'] ?? latest?.w52_low ?? null;

    if (price === null) continue;
    const validRange = high === null || low === null || high > low;
    if (!validRange) continue;

    if (isNearHigh(price, high) && high !== null) {
      const pctFromLevel = Math.round(((price - high) / high) * 10000) / 100;
      const isNew =
        previous !== null &&
        previous.price !== null &&
        previous.w52_high !== null &&
        previous.w52_high > 0 &&
        (!isNearHigh(previous.price, previous.w52_high) || high > previous.w52_high);

      fiftyTwoWeekExtremes.push({
        ticker,
        companyName: companyNameFor(ticker),
        kind: 'high',
        price,
        level: high,
        pctFromLevel,
        isNew,
      });
    } else if (isNearLow(price, low) && low !== null) {
      const pctFromLevel = Math.round(((price - low) / low) * 10000) / 100;
      const isNew =
        previous !== null &&
        previous.price !== null &&
        previous.w52_low !== null &&
        previous.w52_low > 0 &&
        (!isNearLow(previous.price, previous.w52_low) || low < previous.w52_low);

      fiftyTwoWeekExtremes.push({
        ticker,
        companyName: companyNameFor(ticker),
        kind: 'low',
        price,
        level: low,
        pctFromLevel,
        isNew,
      });
    }
  }

  fiftyTwoWeekExtremes.sort((a, b) => {
    if (a.isNew !== b.isNew) return a.isNew ? -1 : 1;
    if (a.kind !== b.kind) return a.kind === 'high' ? -1 : 1;
    const distDiff = Math.abs(a.pctFromLevel) - Math.abs(b.pctFromLevel);
    if (distDiff !== 0) return distDiff;
    return a.ticker.localeCompare(b.ticker);
  });

  // 3. Big price moves (>= BIG_MOVE_THRESHOLD_PCT vs previous-day snapshot price)
  const bigMoves: DigestBigMove[] = [];
  if (hasPreviousSnapshot) {
    for (const ticker of universe) {
      const metrics = metricsByTicker.get(ticker);
      const latest = latestByTicker.get(ticker) ?? null;
      const previous = previousByTicker.get(ticker) ?? null;

      const currentPrice = metrics?.['Current Price'] ?? latest?.price ?? null;
      const previousPrice = previous?.price ?? null;
      const changePct = computePriceChangePct(currentPrice, previousPrice);

      if (
        currentPrice !== null &&
        previousPrice !== null &&
        changePct !== null &&
        Math.abs(changePct) >= BIG_MOVE_THRESHOLD_PCT
      ) {
        bigMoves.push({
          ticker,
          companyName: companyNameFor(ticker),
          currentPrice,
          previousPrice,
          changePct,
        });
      }
    }

    bigMoves.sort((a, b) => {
      const absDiff = Math.abs(b.changePct) - Math.abs(a.changePct);
      if (absDiff !== 0) return absDiff;
      return a.ticker.localeCompare(b.ticker);
    });
  }

  // 4. Upcoming earnings
  const upcomingEarnings: DigestEarningsItem[] = [];
  for (const ticker of universe) {
    const info = earningsByTicker.get(ticker);
    if (!info) continue;
    const daysUntil = daysBetweenIsoDates(today, info.earningsDate);
    if (daysUntil === null || daysUntil < 0) continue;

    upcomingEarnings.push({
      ticker,
      companyName: companyNameFor(ticker),
      earningsDate: info.earningsDate,
      earningsDateEnd: info.earningsDateEnd,
      daysUntil,
      isEstimate: info.isEstimate,
    });
  }

  upcomingEarnings.sort((a, b) => {
    if (a.daysUntil !== b.daysUntil) return a.daysUntil - b.daysUntil;
    return a.ticker.localeCompare(b.ticker);
  });

  // 5. Stale or missing data flags (reusing data-health helpers & thresholds)
  const dataFlags: DigestDataFlag[] = [];
  const totalCoreMetrics = YAHOO_CORE_KEYS.length;
  for (const ticker of universe) {
    const metrics = metricsByTicker.get(ticker);
    if (!metrics) {
      dataFlags.push({
        ticker,
        companyName: null,
        noMetrics: true,
        stale: false,
        lastFetch: null,
        missingCount: totalCoreMetrics,
        totalMetrics: totalCoreMetrics,
        missingPrice: true,
        reasons: ['Not fetched yet'],
      });
      continue;
    }

    const stale = isYahooStale(metrics.fetch_timestamp, nowMs);
    const missingCount = YAHOO_CORE_KEYS.filter((key) => {
      const v = metrics[key];
      return typeof v !== 'number' || !Number.isFinite(v);
    }).length;
    const missingPrice =
      typeof metrics['Current Price'] !== 'number' || !Number.isFinite(metrics['Current Price']);

    const reasons: string[] = [];
    if (stale) reasons.push(`Stale (> ${YAHOO_STALE_DAYS}d old)`);
    if (missingPrice) reasons.push('Missing current price');
    if (missingCount >= MISSING_METRICS_FLAG_THRESHOLD) {
      reasons.push(`${missingCount}/${totalCoreMetrics} core metrics missing`);
    }

    if (reasons.length > 0) {
      dataFlags.push({
        ticker,
        companyName: metrics['Company Name'],
        noMetrics: false,
        stale,
        lastFetch: metrics.fetch_timestamp ?? null,
        missingCount,
        totalMetrics: totalCoreMetrics,
        missingPrice,
        reasons,
      });
    }
  }

  dataFlags.sort((a, b) => {
    if (a.noMetrics !== b.noMetrics) return a.noMetrics ? -1 : 1;
    if (a.stale !== b.stale) return a.stale ? -1 : 1;
    if (b.missingCount !== a.missingCount) return b.missingCount - a.missingCount;
    return a.ticker.localeCompare(b.ticker);
  });

  // 6. Thesis vs price (and target crossings since previous-day snapshot)
  const thesisComparisons: DigestThesisComparison[] = [];
  for (const ticker of universe) {
    const note = noteByTicker.get(ticker);
    if (!note || note.target_price === null) continue;

    const metrics = metricsByTicker.get(ticker);
    const latest = latestByTicker.get(ticker) ?? null;
    const previous = previousByTicker.get(ticker) ?? null;

    const currentPrice = metrics?.['Current Price'] ?? latest?.price ?? null;
    const previousPrice = previous?.price ?? null;
    const cmp = comparePriceToTarget(currentPrice, note.target_price);
    const crossed = detectTargetCrossing(previousPrice, currentPrice, note.target_price);

    thesisComparisons.push({
      ticker,
      companyName: companyNameFor(ticker),
      conviction: note.conviction,
      targetPrice: note.target_price,
      currentPrice,
      previousPrice,
      pctVsTarget: cmp?.pctVsTarget ?? null,
      crossed,
      tags: note.tags,
      updatedAt: note.updated_at,
    });
  }

  thesisComparisons.sort((a, b) => {
    const aCrossed = a.crossed !== null ? 1 : 0;
    const bCrossed = b.crossed !== null ? 1 : 0;
    if (bCrossed !== aCrossed) return bCrossed - aCrossed;
    if (a.pctVsTarget === null && b.pctVsTarget !== null) return 1;
    if (a.pctVsTarget !== null && b.pctVsTarget === null) return -1;
    if (a.pctVsTarget !== null && b.pctVsTarget !== null && a.pctVsTarget !== b.pctVsTarget) {
      return a.pctVsTarget - b.pctVsTarget; // most below target first
    }
    return a.ticker.localeCompare(b.ticker);
  });

  const targetCrossings = thesisComparisons.filter((t) => t.crossed !== null).length;

  return {
    digestDate: today,
    latestSnapshotDate,
    previousSnapshotDate,
    todaySnapshotSaved,
    watchlistCount: uniqueWatchlist.length,
    thesisCount: noteByTicker.size,
    universeCount: universe.length,
    hasPreviousSnapshot,
    earningsStatus,
    thresholds: {
      highLowTolerancePct: HIGH_LOW_TOLERANCE_PCT,
      bigMoveThresholdPct: BIG_MOVE_THRESHOLD_PCT,
      yahooStaleDays: YAHOO_STALE_DAYS,
      missingMetricsThreshold: MISSING_METRICS_FLAG_THRESHOLD,
    },
    counts: {
      scoreChanges: scoreChanges.length,
      fiftyTwoWeekExtremes: fiftyTwoWeekExtremes.length,
      bigMoves: bigMoves.length,
      upcomingEarnings: upcomingEarnings.length,
      dataFlags: dataFlags.length,
      thesisComparisons: thesisComparisons.length,
      targetCrossings,
    },
    scoreChanges,
    fiftyTwoWeekExtremes,
    bigMoves,
    upcomingEarnings,
    dataFlags,
    thesisComparisons,
  };
}
