import { buildPeers, isEquity, scoreFactors } from '@/lib/factors';
import type {
  FactorDeltas,
  FactorKey,
  ScoreSnapshot,
  ScreenerResult,
  StockMetrics,
} from '@/types';

/** Returns a YYYY-MM-DD UTC date string. */
export function getSnapshotDate(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Computes daily score snapshots for all provided stocks using the same M2
 * sector-relative factor scoring engine that powers the screener and stock pages.
 * Missing values remain `null`, never `0`.
 */
export function buildScoreSnapshots(
  allMetrics: StockMetrics[],
  snapshotDate: string = getSnapshotDate()
): ScoreSnapshot[] {
  const deduped: StockMetrics[] = [];
  const seen = new Set<string>();
  for (const m of allMetrics) {
    if (seen.has(m.Ticker)) continue;
    seen.add(m.Ticker);
    deduped.push(m);
  }

  const equities = deduped.filter(isEquity);
  const peers = buildPeers(equities);

  return deduped.map((m) => {
    const summary = isEquity(m) ? scoreFactors(m, peers).summary : null;
    return {
      ticker: m.Ticker,
      snapshot_date: snapshotDate,
      price: m['Current Price'],
      w52_high: m['52W High'],
      w52_low: m['52W Low'],
      overall_score: summary?.composite ?? null,
      value_score: summary?.scores.value ?? null,
      growth_score: summary?.scores.growth ?? null,
      quality_score: summary?.scores.quality ?? null,
      momentum_score: summary?.scores.momentum ?? null,
      health_score: summary?.scores.health ?? null,
    };
  });
}

/**
 * Builds score snapshots directly from `/api/stocks/process` screener results
 * (which already carry the M2 sector-relative factor scores).
 * Missing values remain `null`, never `0`.
 */
export function buildSnapshotsFromScreenerResults(
  results: ScreenerResult[],
  snapshotDate: string = getSnapshotDate()
): ScoreSnapshot[] {
  const out: ScoreSnapshot[] = [];
  const seen = new Set<string>();
  for (const row of results) {
    const ticker = row.metrics.Ticker.trim().toUpperCase();
    if (!ticker || seen.has(ticker)) continue;
    seen.add(ticker);
    out.push({
      ticker,
      snapshot_date: snapshotDate,
      price: row.metrics['Current Price'],
      w52_high: row.metrics['52W High'],
      w52_low: row.metrics['52W Low'],
      overall_score: row.factors.composite,
      value_score: row.factors.scores.value,
      growth_score: row.factors.scores.growth,
      quality_score: row.factors.scores.quality,
      momentum_score: row.factors.scores.momentum,
      health_score: row.factors.scores.health,
    });
  }
  return out;
}

/** Selects the latest and previous distinct snapshot dates (descending ISO strings). */
export function selectSnapshotDates(snapshots: ScoreSnapshot[]): {
  latestDate: string | null;
  previousDate: string | null;
} {
  const uniqueDates = [...new Set(snapshots.map((s) => s.snapshot_date.slice(0, 10)))]
    .filter((d) => d.length > 0)
    .sort((a, b) => b.localeCompare(a));

  return {
    latestDate: uniqueDates[0] ?? null,
    previousDate: uniqueDates[1] ?? null,
  };
}

/**
 * Selects the most recent snapshot date strictly earlier than `todayIso`,
 * explicitly ignoring today's snapshot (and any future dates).
 */
export function selectPreviousSnapshotDate(
  snapshotsOrDates: ScoreSnapshot[] | string[],
  todayIso: string
): string | null {
  const today = todayIso.slice(0, 10);
  const dates = snapshotsOrDates.map((item) =>
    typeof item === 'string' ? item.slice(0, 10) : item.snapshot_date.slice(0, 10)
  );
  const earlier = [...new Set(dates)]
    .filter((d) => d.length === 10 && d < today)
    .sort((a, b) => b.localeCompare(a));
  return earlier[0] ?? null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function subtractNullable(a: number | null, b: number | null): number | null {
  if (a === null || b === null || !Number.isFinite(a) || !Number.isFinite(b)) {
    return null;
  }
  return round1(a - b);
}

export function computePriceChangePct(
  current: number | null,
  previous: number | null
): number | null {
  if (
    current === null ||
    previous === null ||
    !Number.isFinite(current) ||
    !Number.isFinite(previous) ||
    previous <= 0
  ) {
    return null;
  }
  return Math.round(((current - previous) / previous) * 10000) / 100;
}

export interface SnapshotDiff {
  ticker: string;
  latestDate: string;
  previousDate: string | null;
  latestOverall: number | null;
  previousOverall: number | null;
  overallDelta: number | null;
  latestFactors: Record<FactorKey, number | null>;
  factorDeltas: FactorDeltas;
  priceChangePct: number | null;
}

/**
 * Computes score and price deltas between a stock's latest snapshot and its
 * previous snapshot. Any missing score produces a `null` delta rather than 0.
 */
export function diffScoreSnapshots(
  latest: ScoreSnapshot,
  previous: ScoreSnapshot | null
): SnapshotDiff {
  const latestFactors: Record<FactorKey, number | null> = {
    value: latest.value_score,
    growth: latest.growth_score,
    quality: latest.quality_score,
    momentum: latest.momentum_score,
    health: latest.health_score,
  };

  if (!previous) {
    return {
      ticker: latest.ticker,
      latestDate: latest.snapshot_date,
      previousDate: null,
      latestOverall: latest.overall_score,
      previousOverall: null,
      overallDelta: null,
      latestFactors,
      factorDeltas: {
        value: null,
        growth: null,
        quality: null,
        momentum: null,
        health: null,
      },
      priceChangePct: null,
    };
  }

  return {
    ticker: latest.ticker,
    latestDate: latest.snapshot_date,
    previousDate: previous.snapshot_date,
    latestOverall: latest.overall_score,
    previousOverall: previous.overall_score,
    overallDelta: subtractNullable(latest.overall_score, previous.overall_score),
    latestFactors,
    factorDeltas: {
      value: subtractNullable(latest.value_score, previous.value_score),
      growth: subtractNullable(latest.growth_score, previous.growth_score),
      quality: subtractNullable(latest.quality_score, previous.quality_score),
      momentum: subtractNullable(latest.momentum_score, previous.momentum_score),
      health: subtractNullable(latest.health_score, previous.health_score),
    },
    priceChangePct: computePriceChangePct(latest.price, previous.price),
  };
}
