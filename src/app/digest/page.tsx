'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  Loader2,
  Newspaper,
  RefreshCw,
  ShieldAlert,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { DataBackupCard } from '@/components/DataBackupCard';
import { buildDailyDigest, comparePriceToTarget } from '@/lib/digest';
import type { UpcomingEarningsInfo } from '@/lib/earnings';
import {
  EMPTY,
  formatIsoDate,
  formatMoney,
  formatNumber,
  formatRelativeTime,
} from '@/lib/format';
import {
  getLocalCalendarDate,
  recordDailySnapshot,
  storedSnapshotsToList,
} from '@/lib/local-store';
import { buildSnapshotsFromScreenerResults } from '@/lib/snapshots';
import { useLocalStore } from '@/lib/useLocalStore';
import type {
  ConvictionLevel,
  EarningsAvailability,
  FactorKey,
  ScreenerResult,
  StockMetrics,
} from '@/types';

const FACTOR_COLUMNS: Array<{ key: FactorKey; short: string }> = [
  { key: 'value', short: 'Val' },
  { key: 'growth', short: 'Gro' },
  { key: 'quality', short: 'Qual' },
  { key: 'momentum', short: 'Mom' },
  { key: 'health', short: 'Hlth' },
];

const EARNINGS_CHUNK_SIZE = 50;

function formatDelta(value: number | null, digits = 1): string {
  if (value === null || !Number.isFinite(value)) return EMPTY;
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(digits)}`;
}

function deltaTone(value: number | null): string {
  if (value === null || value === 0) return 'text-muted-foreground';
  return value > 0 ? 'text-emerald-400' : 'text-red-400';
}

function convictionVariant(c: ConvictionLevel): 'success' | 'warning' | 'secondary' {
  if (c === 'high') return 'success';
  if (c === 'medium') return 'warning';
  return 'secondary';
}

function formatDaysUntil(days: number): string {
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return `in ${days}d`;
}

function SummaryTile({
  label,
  value,
  sub,
  href,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  href: string;
  tone?: 'warning' | 'success' | 'primary';
}) {
  return (
    <a href={href} className="block group">
      <Card className="border-border/30 bg-card/30 transition-colors group-hover:border-primary/40">
        <CardContent className="p-3.5">
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            {label}
          </p>
          <p
            className={`mt-1 text-xl font-bold tabular-nums ${
              tone === 'warning'
                ? 'text-amber-400'
                : tone === 'success'
                  ? 'text-emerald-400'
                  : tone === 'primary'
                    ? 'text-primary'
                    : 'text-foreground'
            }`}
          >
            {value}
          </p>
          {sub && <p className="mt-0.5 text-[11px] text-muted-foreground">{sub}</p>}
        </CardContent>
      </Card>
    </a>
  );
}

function TickerCell({
  ticker,
  companyName,
}: {
  ticker: string;
  companyName: string | null;
}) {
  return (
    <div>
      <Link
        href={`/ticker/${encodeURIComponent(ticker)}`}
        className="font-semibold text-primary hover:underline"
      >
        {ticker}
      </Link>
      {companyName && (
        <div className="max-w-[180px] truncate text-[11px] text-muted-foreground">
          {companyName}
        </div>
      )}
    </div>
  );
}

async function fetchEarningsForUniverse(
  tickers: string[],
  fromDate: string
): Promise<{
  status: EarningsAvailability;
  byTicker: Map<string, UpcomingEarningsInfo | null>;
}> {
  const byTicker = new Map<string, UpcomingEarningsInfo | null>();
  if (tickers.length === 0) return { status: 'ok', byTicker };

  let okChunks = 0;
  let failedChunks = 0;
  let anyPartial = false;

  for (let i = 0; i < tickers.length; i += EARNINGS_CHUNK_SIZE) {
    const chunk = tickers.slice(i, i + EARNINGS_CHUNK_SIZE);
    try {
      const qs = new URLSearchParams({
        tickers: chunk.join(','),
        from: fromDate,
      });
      const res = await fetch(`/api/earnings?${qs.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as {
        status?: EarningsAvailability;
        earnings?: Record<string, UpcomingEarningsInfo | null>;
      };
      if (body.earnings) {
        for (const [ticker, info] of Object.entries(body.earnings)) {
          byTicker.set(ticker.toUpperCase(), info);
        }
      }
      if (body.status === 'unavailable') {
        failedChunks += 1;
      } else {
        okChunks += 1;
        if (body.status === 'partial') anyPartial = true;
      }
    } catch {
      failedChunks += 1;
    }
  }

  const status: EarningsAvailability =
    failedChunks === 0 && !anyPartial
      ? 'ok'
      : okChunks === 0
        ? 'unavailable'
        : 'partial';

  return { status, byTicker };
}

const EMPTY_RESULTS: ScreenerResult[] = [];
const EMPTY_EARNINGS = new Map<string, UpcomingEarningsInfo | null>();

interface MetricsResponseState {
  key: number;
  results: ScreenerResult[];
  error: string | null;
}

interface EarningsResponseState {
  key: string;
  byTicker: Map<string, UpcomingEarningsInfo | null>;
  status: EarningsAvailability;
}

export default function DigestPage() {
  const store = useLocalStore();
  const [reloadCount, setReloadCount] = useState(0);
  const [metricsResp, setMetricsResp] = useState<MetricsResponseState | null>(null);
  const [earningsResp, setEarningsResp] = useState<EarningsResponseState | null>(null);

  const today = getLocalCalendarDate();

  // Compute sorted digest universe = watchlist ∪ thesis notes
  const universeTickers = useMemo(() => {
    if (!store) return [];
    return [...new Set([...store.watchlist, ...Object.keys(store.notes)])].sort((a, b) =>
      a.localeCompare(b)
    );
  }, [store]);
  const universeKey = universeTickers.join(',');
  const earningsRequestKey = `${universeKey}|${today}|${reloadCount}`;

  // Fetch all stored stocks' current metrics & M2 factor scores and save today's snapshot once per day.
  useEffect(() => {
    let cancelled = false;
    const key = reloadCount;

    fetch('/api/stocks/process?preset=Overall')
      .then(async (res) => {
        if (!res.ok) throw new Error(`Failed to load stock scores (${res.status})`);
        const body = (await res.json()) as { results?: ScreenerResult[] };
        return Array.isArray(body.results) ? body.results : [];
      })
      .then((results) => {
        if (cancelled) return;
        setMetricsResp({ key, results, error: null });
        if (results.length > 0) {
          const snapshotDate = getLocalCalendarDate();
          recordDailySnapshot(
            buildSnapshotsFromScreenerResults(results, snapshotDate),
            snapshotDate
          );
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setMetricsResp((prev) => ({
            key,
            results: prev?.results ?? EMPTY_RESULTS,
            error:
              err instanceof Error
                ? err.message
                : 'Could not load current stock metrics from the server.',
          }));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [reloadCount]);

  // Fetch upcoming earnings (read-only Yahoo proxy) for the digest universe only.
  const storeReady = store !== null;
  useEffect(() => {
    if (!storeReady || !universeKey) return;

    let cancelled = false;
    const tickers = universeKey.split(',');
    const key = earningsRequestKey;

    fetchEarningsForUniverse(tickers, today).then((res) => {
      if (!cancelled) {
        setEarningsResp({ key, byTicker: res.byTicker, status: res.status });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [storeReady, universeKey, today, earningsRequestKey]);

  const metricsLoading = metricsResp?.key !== reloadCount;
  const screenerResults = metricsResp?.results ?? EMPTY_RESULTS;
  const metricsError = metricsLoading ? null : (metricsResp?.error ?? null);

  const earningsLoading = storeReady && Boolean(universeKey) && earningsResp?.key !== earningsRequestKey;
  const earningsByTicker = universeKey ? (earningsResp?.byTicker ?? EMPTY_EARNINGS) : EMPTY_EARNINGS;
  const earningsStatus: EarningsAvailability = universeKey
    ? (earningsResp?.status ?? 'ok')
    : 'ok';

  const digest = useMemo(() => {
    if (!store) return null;
    const metricsByTicker = new Map<string, StockMetrics>();
    for (const row of screenerResults) {
      metricsByTicker.set(row.metrics.Ticker.toUpperCase(), row.metrics);
    }

    const currentSnapshots = buildSnapshotsFromScreenerResults(screenerResults, today);
    const storedSnapshots = storedSnapshotsToList(store.snapshots);

    return buildDailyDigest({
      digestDate: today,
      watchlistTickers: store.watchlist,
      thesisNotes: Object.values(store.notes),
      metricsByTicker,
      currentSnapshots,
      snapshots: storedSnapshots,
      earningsByTicker,
      earningsStatus,
    });
  }, [store, screenerResults, today, earningsByTicker, earningsStatus]);

  const loading = store === null || metricsLoading;
  const refreshing = metricsLoading || earningsLoading;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Newspaper className="h-6 w-6 text-primary" /> Daily Digest
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Deterministic daily briefing across your watchlist and thesis stocks, computed from
            your browser&apos;s local snapshots.
          </p>
          {digest && (
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span>
                Digest date:{' '}
                <strong className="text-foreground">{formatIsoDate(digest.digestDate)}</strong>
              </span>
              <span>
                Compared:{' '}
                <strong className="text-foreground">
                  {digest.previousSnapshotDate
                    ? `${formatIsoDate(digest.previousSnapshotDate)} → ${formatIsoDate(digest.digestDate)}`
                    : digest.todaySnapshotSaved
                      ? 'First snapshot saved today; changes will appear from tomorrow'
                      : 'No previous-day snapshot yet'}
                </strong>
              </span>
              <span>
                Watchlist:{' '}
                <strong className="text-foreground tabular-nums">{digest.watchlistCount}</strong>
                {' · '}Thesis notes:{' '}
                <strong className="text-foreground tabular-nums">{digest.thesisCount}</strong>
                {' · '}Tracked:{' '}
                <strong className="text-foreground tabular-nums">{digest.universeCount}</strong>
              </span>
            </div>
          )}
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => setReloadCount((n) => n + 1)}
          disabled={refreshing}
        >
          {refreshing ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
          )}
          Refresh
        </Button>
      </div>

      {metricsError && (
        <Card className="border-amber-500/40 bg-amber-500/5">
          <CardContent className="flex items-center gap-2 p-4 text-sm text-amber-400">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              {metricsError} — showing your browser-stored watchlist, notes, and snapshots.
            </span>
          </CardContent>
        </Card>
      )}

      {loading && !digest ? (
        <div className="space-y-4">
          <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-20 w-full" />
            ))}
          </div>
          <Skeleton className="h-56 w-full" />
          <Skeleton className="h-56 w-full" />
        </div>
      ) : digest && digest.universeCount === 0 ? (
        <Card className="border-border/30 bg-card/30">
          <CardContent className="flex flex-col items-center justify-center py-14 text-center">
            <Newspaper className="h-10 w-10 text-muted-foreground" />
            <h2 className="mt-4 text-lg font-semibold">No stocks in your digest yet</h2>
            <p className="mt-1.5 max-w-md text-sm text-muted-foreground">
              Pin stocks to your watchlist or add a thesis note on any stock page. Your digest
              tracks the union of your watchlist and stocks with a thesis.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Button size="sm" asChild>
                <Link href="/screener">Browse Screener</Link>
              </Button>
              <Button variant="outline" size="sm" asChild>
                <Link href="/">Search a Ticker</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : digest ? (
        <>
          {!digest.hasPreviousSnapshot && (
            <Card className="border-primary/30 bg-primary/5">
              <CardContent className="flex items-center gap-2.5 p-3.5 text-xs text-muted-foreground">
                <Activity className="h-4 w-4 shrink-0 text-primary" />
                <span>
                  {digest.todaySnapshotSaved
                    ? 'First snapshot saved today; score deltas, big moves, and target crossings will appear from tomorrow.'
                    : 'No previous-day snapshot recorded yet. Visit again tomorrow to compare day-over-day score and price changes.'}
                </span>
              </CardContent>
            </Card>
          )}

          {/* Summary counts */}
          <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
            <SummaryTile
              label="Score Changes"
              value={digest.hasPreviousSnapshot ? String(digest.counts.scoreChanges) : EMPTY}
              sub={digest.hasPreviousSnapshot ? 'Since prev snapshot' : 'Starts tomorrow'}
              href="#score-changes"
              tone={digest.counts.scoreChanges > 0 ? 'primary' : undefined}
            />
            <SummaryTile
              label="52W High / Low"
              value={String(digest.counts.fiftyTwoWeekExtremes)}
              sub={`Within ${digest.thresholds.highLowTolerancePct}%`}
              href="#extremes"
            />
            <SummaryTile
              label="Big Price Moves"
              value={digest.hasPreviousSnapshot ? String(digest.counts.bigMoves) : EMPTY}
              sub={`≥ ${digest.thresholds.bigMoveThresholdPct}% change`}
              href="#big-moves"
              tone={digest.counts.bigMoves > 0 ? 'warning' : undefined}
            />
            <SummaryTile
              label="Thesis vs Price"
              value={String(digest.counts.thesisComparisons)}
              sub={
                digest.counts.targetCrossings > 0
                  ? `${digest.counts.targetCrossings} crossed target`
                  : 'With target price'
              }
              href="#thesis-vs-price"
              tone={digest.counts.targetCrossings > 0 ? 'success' : undefined}
            />
            <SummaryTile
              label="Upcoming Earnings"
              value={
                earningsLoading
                  ? '...'
                  : digest.earningsStatus === 'unavailable'
                    ? EMPTY
                    : String(digest.counts.upcomingEarnings)
              }
              sub={
                earningsLoading
                  ? 'Checking Yahoo...'
                  : digest.earningsStatus === 'unavailable'
                    ? 'Yahoo unavailable'
                    : 'Scheduled dates'
              }
              href="#earnings"
            />
            <SummaryTile
              label="Data Flags"
              value={String(digest.counts.dataFlags)}
              sub={`Stale > ${digest.thresholds.yahooStaleDays}d or missing`}
              href="#data-flags"
              tone={digest.counts.dataFlags > 0 ? 'warning' : 'success'}
            />
          </div>

          {/* 1. Biggest Score Changes */}
          <Card id="score-changes" className="border-border/30 bg-card/30 scroll-mt-20">
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Activity className="h-4 w-4 text-primary" /> Biggest Score Changes
                </CardTitle>
                {digest.previousSnapshotDate && (
                  <span className="text-[11px] text-muted-foreground">
                    {formatIsoDate(digest.previousSnapshotDate)} →{' '}
                    {formatIsoDate(digest.digestDate)}
                  </span>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {!digest.hasPreviousSnapshot ? (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  {digest.todaySnapshotSaved
                    ? 'First snapshot saved today; score changes will appear from tomorrow.'
                    : 'No previous-day snapshot yet. Score deltas will appear once an earlier day snapshot is saved.'}
                </p>
              ) : digest.scoreChanges.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  No score changes across your tracked stocks since the previous snapshot.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border/30 text-right text-muted-foreground">
                        <th className="pb-2 pr-3 text-left font-medium">Stock</th>
                        <th className="px-2 pb-2 font-medium">Prev</th>
                        <th className="px-2 pb-2 font-medium">Current</th>
                        <th className="px-2 pb-2 font-medium">Delta</th>
                        {FACTOR_COLUMNS.map((f) => (
                          <th key={f.key} className="px-2 pb-2 font-medium">
                            {f.short} Δ
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {digest.scoreChanges.map((row) => (
                        <tr
                          key={row.ticker}
                          className="border-b border-border/20 text-right tabular-nums last:border-0 hover:bg-accent/20"
                        >
                          <td className="py-2.5 pr-3 text-left">
                            <TickerCell ticker={row.ticker} companyName={row.companyName} />
                          </td>
                          <td className="px-2 py-2.5 text-muted-foreground">
                            {formatNumber(row.previousOverall, 1)}
                          </td>
                          <td className="px-2 py-2.5 font-semibold">
                            {formatNumber(row.latestOverall, 1)}
                          </td>
                          <td className={`px-2 py-2.5 font-bold ${deltaTone(row.overallDelta)}`}>
                            {formatDelta(row.overallDelta)}
                          </td>
                          {FACTOR_COLUMNS.map((f) => (
                            <td
                              key={f.key}
                              className={`px-2 py-2.5 ${deltaTone(row.factorDeltas[f.key])}`}
                            >
                              {formatDelta(row.factorDeltas[f.key])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* 2 & 3. 52W Highs/Lows + Big Price Moves side by side on lg */}
          <div className="grid gap-6 lg:grid-cols-2">
            {/* 52W Highs & Lows */}
            <Card id="extremes" className="border-border/30 bg-card/30 scroll-mt-20">
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <TrendingUp className="h-4 w-4 text-emerald-400" /> 52-Week Highs &amp; Lows
                  </CardTitle>
                  <span className="text-[11px] text-muted-foreground">
                    Within {digest.thresholds.highLowTolerancePct}% of extreme
                  </span>
                </div>
              </CardHeader>
              <CardContent>
                {digest.fiftyTwoWeekExtremes.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    No tracked stocks are within {digest.thresholds.highLowTolerancePct}% of a
                    52-week high or low.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border/30 text-right text-muted-foreground">
                          <th className="pb-2 pr-3 text-left font-medium">Stock</th>
                          <th className="px-2 pb-2 text-left font-medium">Signal</th>
                          <th className="px-2 pb-2 font-medium">Price</th>
                          <th className="pl-2 pb-2 font-medium">52W Level</th>
                        </tr>
                      </thead>
                      <tbody>
                        {digest.fiftyTwoWeekExtremes.map((item) => (
                          <tr
                            key={`${item.ticker}-${item.kind}`}
                            className="border-b border-border/20 text-right tabular-nums last:border-0 hover:bg-accent/20"
                          >
                            <td className="py-2.5 pr-3 text-left">
                              <TickerCell ticker={item.ticker} companyName={item.companyName} />
                            </td>
                            <td className="px-2 py-2.5 text-left">
                              <div className="flex flex-wrap items-center gap-1">
                                <Badge
                                  variant={item.kind === 'high' ? 'success' : 'destructive'}
                                  className="text-[10px]"
                                >
                                  {item.kind === 'high' ? '52W High' : '52W Low'}
                                </Badge>
                                {item.isNew && (
                                  <Badge variant="default" className="text-[10px]">
                                    New
                                  </Badge>
                                )}
                              </div>
                            </td>
                            <td className="px-2 py-2.5 font-medium">
                              {formatMoney(item.price)}
                            </td>
                            <td className="pl-2 py-2.5 text-muted-foreground">
                              {formatMoney(item.level)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Big Price Moves */}
            <Card id="big-moves" className="border-border/30 bg-card/30 scroll-mt-20">
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <TrendingDown className="h-4 w-4 text-amber-400" /> Big Price Moves
                  </CardTitle>
                  <span className="text-[11px] text-muted-foreground">
                    |Change| ≥ {digest.thresholds.bigMoveThresholdPct}% vs prev snapshot
                  </span>
                </div>
              </CardHeader>
              <CardContent>
                {!digest.hasPreviousSnapshot ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    {digest.todaySnapshotSaved
                      ? 'First snapshot saved today; price moves will appear from tomorrow.'
                      : 'No previous-day snapshot yet. Price moves require an earlier day snapshot.'}
                  </p>
                ) : digest.bigMoves.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    No tracked stocks moved {digest.thresholds.bigMoveThresholdPct}% or more since
                    the previous snapshot.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border/30 text-right text-muted-foreground">
                          <th className="pb-2 pr-3 text-left font-medium">Stock</th>
                          <th className="px-2 pb-2 font-medium">Prev</th>
                          <th className="px-2 pb-2 font-medium">Current</th>
                          <th className="pl-2 pb-2 font-medium">Move</th>
                        </tr>
                      </thead>
                      <tbody>
                        {digest.bigMoves.map((move) => (
                          <tr
                            key={move.ticker}
                            className="border-b border-border/20 text-right tabular-nums last:border-0 hover:bg-accent/20"
                          >
                            <td className="py-2.5 pr-3 text-left">
                              <TickerCell ticker={move.ticker} companyName={move.companyName} />
                            </td>
                            <td className="px-2 py-2.5 text-muted-foreground">
                              {formatMoney(move.previousPrice)}
                            </td>
                            <td className="px-2 py-2.5 font-medium">
                              {formatMoney(move.currentPrice)}
                            </td>
                            <td
                              className={`pl-2 py-2.5 font-bold ${
                                move.changePct >= 0 ? 'text-emerald-400' : 'text-red-400'
                              }`}
                            >
                              <span className="inline-flex items-center justify-end gap-0.5">
                                {move.changePct >= 0 ? (
                                  <ArrowUpRight className="h-3.5 w-3.5" />
                                ) : (
                                  <ArrowDownRight className="h-3.5 w-3.5" />
                                )}
                                {move.changePct >= 0 ? '+' : ''}
                                {move.changePct.toFixed(2)}%
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* 4. Thesis vs Price */}
          <Card id="thesis-vs-price" className="border-border/30 bg-card/30 scroll-mt-20">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Target className="h-4 w-4 text-primary" /> Thesis vs Price
              </CardTitle>
            </CardHeader>
            <CardContent>
              {digest.thesisComparisons.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  No stocks with a thesis target price yet. Set a target price on any stock page to
                  track valuation gap and target crossings.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border/30 text-right text-muted-foreground">
                        <th className="pb-2 pr-3 text-left font-medium">Stock</th>
                        <th className="px-2 pb-2 text-left font-medium">Conviction</th>
                        <th className="px-2 pb-2 font-medium">Price</th>
                        <th className="px-2 pb-2 font-medium">Target</th>
                        <th className="px-2 pb-2 font-medium">Price vs Target</th>
                        <th className="pl-2 pb-2 text-left font-medium">Status / Tags</th>
                      </tr>
                    </thead>
                    <tbody>
                      {digest.thesisComparisons.map((item) => {
                        const cmp = comparePriceToTarget(item.currentPrice, item.targetPrice);
                        return (
                          <tr
                            key={item.ticker}
                            className="border-b border-border/20 text-right tabular-nums last:border-0 hover:bg-accent/20"
                          >
                            <td className="py-2.5 pr-3 text-left">
                              <TickerCell ticker={item.ticker} companyName={item.companyName} />
                            </td>
                            <td className="px-2 py-2.5 text-left">
                              <Badge
                                variant={convictionVariant(item.conviction)}
                                className="text-[10px] capitalize"
                              >
                                {item.conviction}
                              </Badge>
                            </td>
                            <td className="px-2 py-2.5 font-medium">
                              {formatMoney(item.currentPrice)}
                            </td>
                            <td className="px-2 py-2.5 font-medium">
                              {formatMoney(item.targetPrice)}
                            </td>
                            <td
                              className={`px-2 py-2.5 font-semibold ${
                                cmp?.direction === 'below'
                                  ? 'text-emerald-400'
                                  : cmp?.direction === 'above'
                                    ? 'text-amber-400'
                                    : 'text-muted-foreground'
                              }`}
                            >
                              {cmp ? cmp.label : EMPTY}
                            </td>
                            <td className="pl-2 py-2.5 text-left">
                              <div className="flex flex-wrap items-center gap-1">
                                {item.crossed === 'above' && (
                                  <Badge variant="warning" className="text-[10px]">
                                    Crossed above target
                                  </Badge>
                                )}
                                {item.crossed === 'below' && (
                                  <Badge variant="success" className="text-[10px]">
                                    Crossed below target
                                  </Badge>
                                )}
                                {item.tags.slice(0, 3).map((tag) => (
                                  <Badge
                                    key={tag}
                                    variant="outline"
                                    className="text-[10px] font-normal"
                                  >
                                    {tag}
                                  </Badge>
                                ))}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* 5 & 6. Upcoming Earnings + Data Flags side by side on lg */}
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Upcoming Earnings */}
            <Card id="earnings" className="border-border/30 bg-card/30 scroll-mt-20">
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <Calendar className="h-4 w-4 text-primary" /> Upcoming Earnings
                  </CardTitle>
                  {digest.earningsStatus === 'partial' && (
                    <Badge variant="warning" className="text-[10px] font-normal">
                      Partial data
                    </Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                {earningsLoading ? (
                  <div className="space-y-2 py-2">
                    <Skeleton className="h-7 w-full" />
                    <Skeleton className="h-7 w-full" />
                  </div>
                ) : digest.earningsStatus === 'unavailable' ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    Earnings dates are currently unavailable from Yahoo Finance.
                  </p>
                ) : digest.upcomingEarnings.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    No upcoming earnings dates reported for your tracked stocks.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border/30 text-right text-muted-foreground">
                          <th className="pb-2 pr-3 text-left font-medium">Stock</th>
                          <th className="px-2 pb-2 text-left font-medium">Date</th>
                          <th className="pl-2 pb-2 font-medium">Countdown</th>
                        </tr>
                      </thead>
                      <tbody>
                        {digest.upcomingEarnings.map((item) => (
                          <tr
                            key={item.ticker}
                            className="border-b border-border/20 text-right tabular-nums last:border-0 hover:bg-accent/20"
                          >
                            <td className="py-2.5 pr-3 text-left">
                              <TickerCell ticker={item.ticker} companyName={item.companyName} />
                            </td>
                            <td className="px-2 py-2.5 text-left">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span>
                                  {formatIsoDate(item.earningsDate)}
                                  {item.earningsDateEnd
                                    ? ` – ${formatIsoDate(item.earningsDateEnd)}`
                                    : ''}
                                </span>
                                {item.isEstimate && (
                                  <Badge
                                    variant="outline"
                                    className="text-[10px] font-normal text-muted-foreground"
                                  >
                                    Est.
                                  </Badge>
                                )}
                              </div>
                            </td>
                            <td className="pl-2 py-2.5">
                              <Badge
                                variant={item.daysUntil <= 7 ? 'warning' : 'secondary'}
                                className="text-[10px]"
                              >
                                {formatDaysUntil(item.daysUntil)}
                              </Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Stale or Missing Data Flags */}
            <Card id="data-flags" className="border-border/30 bg-card/30 scroll-mt-20">
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <ShieldAlert className="h-4 w-4 text-amber-400" /> Stale or Missing Data
                  </CardTitle>
                  <Link href="/data-health" className="text-xs text-primary hover:underline">
                    Full Data Health →
                  </Link>
                </div>
              </CardHeader>
              <CardContent>
                {digest.dataFlags.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    All tracked stocks have fresh, complete core metrics.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border/30 text-right text-muted-foreground">
                          <th className="pb-2 pr-3 text-left font-medium">Stock</th>
                          <th className="px-2 pb-2 text-left font-medium">Flags</th>
                          <th className="pl-2 pb-2 font-medium">Last Fetch</th>
                        </tr>
                      </thead>
                      <tbody>
                        {digest.dataFlags.map((flag) => (
                          <tr
                            key={flag.ticker}
                            className="border-b border-border/20 text-right tabular-nums last:border-0 hover:bg-accent/20"
                          >
                            <td className="py-2.5 pr-3 text-left">
                              <TickerCell ticker={flag.ticker} companyName={flag.companyName} />
                            </td>
                            <td className="px-2 py-2.5 text-left">
                              <div className="flex flex-wrap gap-1">
                                {flag.reasons.map((reason) => (
                                  <Badge
                                    key={reason}
                                    variant={
                                      flag.noMetrics || flag.missingPrice
                                        ? 'destructive'
                                        : 'warning'
                                    }
                                    className="text-[10px] font-normal"
                                  >
                                    {reason}
                                  </Badge>
                                ))}
                              </div>
                            </td>
                            <td className="whitespace-nowrap pl-2 py-2.5 text-muted-foreground">
                              {flag.lastFetch ? formatRelativeTime(flag.lastFetch) : EMPTY}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      ) : null}

      {/* My Data: JSON backup & restore (always available once hydrated) */}
      {store && <DataBackupCard store={store} />}
    </div>
  );
}
