'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Bookmark,
  Camera,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trophy,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ScorecardCharts } from '@/components/ScorecardCharts';
import {
  EMPTY,
  formatDateTime,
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
import {
  HORIZON_TRADING_DAYS,
  SCORECARD_HORIZONS,
  buildBacktestSummary,
  buildIndexedGrowthSeries,
  computeAllHorizonReturns,
  evaluateForwardSnapshots,
  selectTopDecile,
} from '@/lib/scorecard';
import { buildSnapshotsFromScreenerResults } from '@/lib/snapshots';
import { useLocalStore } from '@/lib/useLocalStore';
import type {
  ForwardHorizonEvaluation,
  ForwardSnapshotEvaluation,
  ScorecardApiResponse,
  ScorecardHorizon,
  ScorecardHorizonSummary,
  ScreenerResult,
} from '@/types';

const MAX_EXTRA_TICKERS = 30;

function formatSignedPct(value: number | null, digits = 2): string {
  if (value === null || !Number.isFinite(value)) return EMPTY;
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(digits)}%`;
}

function formatExcessPp(value: number | null, digits = 2): string {
  if (value === null || !Number.isFinite(value)) return EMPTY;
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(digits)} pp`;
}

function returnTone(value: number | null): string {
  if (value === null || value === 0) return 'text-muted-foreground';
  return value > 0 ? 'text-emerald-400' : 'text-red-400';
}

function HorizonSummaryGrid({
  summary,
  portfolioLabel,
}: {
  summary: ScorecardHorizonSummary[];
  portfolioLabel: string;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {summary.map((item) => (
        <Card key={item.horizon} className="border-border/30 bg-card/30">
          <CardContent className="p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {item.horizon}
                <span className="ml-1 font-normal normal-case">
                  (~{HORIZON_TRADING_DAYS[item.horizon]}d)
                </span>
              </span>
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {item.coveredCount}/{item.totalCount} covered
              </span>
            </div>

            <div className="mt-2 flex items-baseline justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">Excess vs SPY</span>
              <span
                className={`text-xl font-bold tabular-nums ${returnTone(item.excessReturn)}`}
              >
                {formatExcessPp(item.excessReturn)}
              </span>
            </div>

            <div className="mt-2.5 grid grid-cols-2 gap-2 border-t border-border/30 pt-2.5 text-xs tabular-nums">
              <div>
                <p className="text-[10px] text-muted-foreground">{portfolioLabel}</p>
                <p className={`font-semibold ${returnTone(item.topDecileReturn)}`}>
                  {formatSignedPct(item.topDecileReturn)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[10px] text-muted-foreground">SPY</p>
                <p className={`font-semibold ${returnTone(item.spyReturn)}`}>
                  {formatSignedPct(item.spyReturn)}
                </p>
              </div>
            </div>

            <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
              <span>Hit rate (beat SPY)</span>
              <span className="font-medium text-foreground">
                {item.hitRate !== null ? `${item.hitRate.toFixed(1)}%` : EMPTY}
              </span>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function ForwardHorizonCell({ cell }: { cell: ForwardHorizonEvaluation }) {
  if (cell.status === 'pending') {
    return (
      <Badge
        variant="outline"
        className="gap-1 text-[10px] font-normal text-muted-foreground whitespace-nowrap"
      >
        <Clock className="h-2.5 w-2.5" />
        Pending ({cell.daysRemaining}d left)
      </Badge>
    );
  }

  if (cell.portfolioReturn === null) {
    return <span className="text-muted-foreground">{EMPTY}</span>;
  }

  return (
    <div className="tabular-nums">
      <div className={`font-semibold ${returnTone(cell.excessReturn)}`}>
        {formatExcessPp(cell.excessReturn, 1)}
      </div>
      <div className="text-[10px] text-muted-foreground">
        {formatSignedPct(cell.portfolioReturn, 1)} vs {formatSignedPct(cell.spyReturn, 1)}
      </div>
    </div>
  );
}

interface FetchState {
  key: string;
  data: ScorecardApiResponse | null;
  error: string | null;
}

export default function ScorecardPage() {
  const store = useLocalStore();
  const [reloadCount, setReloadCount] = useState(0);
  const [fetchState, setFetchState] = useState<FetchState | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [captureFeedback, setCaptureFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [selectedSnapshotDate, setSelectedSnapshotDate] = useState<string | null>(null);

  const today = getLocalCalendarDate();

  // Collect extra tickers needed for client-side Watchlist + Forward Snapshot tracking
  const { extraTickers, extraTickersTruncated } = useMemo(() => {
    if (!store) return { extraTickers: [] as string[], extraTickersTruncated: false };

    const ordered: string[] = [];
    const seen = new Set<string>();
    const add = (ticker: string) => {
      const normalized = ticker.trim().toUpperCase();
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        ordered.push(normalized);
      }
    };

    // Prioritize current watchlist tickers first
    for (const ticker of store.watchlist) {
      add(ticker);
    }

    // Then add recorded top-decile tickers from each saved snapshot (newest first)
    const snapshotDates = Object.keys(store.snapshots).sort((a, b) =>
      b.localeCompare(a)
    );
    for (const date of snapshotDates) {
      const dayMap = store.snapshots[date];
      if (!dayMap) continue;
      const top = selectTopDecile(
        Object.entries(dayMap).map(([symbol, entry]) => ({
          symbol,
          compositeScore: entry.overall,
        }))
      );
      for (const item of top) {
        add(item.symbol);
      }
    }

    return {
      extraTickers: ordered.slice(0, MAX_EXTRA_TICKERS),
      extraTickersTruncated: ordered.length > MAX_EXTRA_TICKERS,
    };
  }, [store]);

  const extraTickersKey = extraTickers.join(',');
  const requestKey = `${extraTickersKey}|${reloadCount}`;
  const storeReady = store !== null;

  useEffect(() => {
    if (!storeReady) return;
    let cancelled = false;
    const key = requestKey;
    const qs = extraTickersKey
      ? `?tickers=${encodeURIComponent(extraTickersKey)}`
      : '';

    fetch(`/api/scorecard${qs}`)
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          throw new Error(body?.error ?? `Failed to load scorecard (${res.status})`);
        }
        return (await res.json()) as ScorecardApiResponse;
      })
      .then((data) => {
        if (!cancelled) {
          setFetchState({ key, data, error: null });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setFetchState((prev) => ({
            key,
            data: prev?.data ?? null,
            error:
              err instanceof Error ? err.message : 'Could not load scorecard data.',
          }));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [storeReady, extraTickersKey, requestKey]);

  const loading = !storeReady || fetchState?.key !== requestKey;
  const data = fetchState?.data ?? null;
  const error = loading ? null : (fetchState?.error ?? null);

  // Backtest indexed growth curve (1Y)
  const backtestGrowthSeries = useMemo(() => {
    if (!data) return [];
    return buildIndexedGrowthSeries(
      data.topDecile.map((s) => s.symbol),
      data.tickerHistories,
      data.spyHistory
    );
  }, [data]);

  // Forward tracking evaluations from localStorage snapshots
  const forwardEvaluations: ForwardSnapshotEvaluation[] = useMemo(() => {
    if (!store || !data) return [];
    const flatSnapshots = storedSnapshotsToList(store.snapshots);
    if (flatSnapshots.length === 0) return [];

    return evaluateForwardSnapshots({
      snapshots: flatSnapshots,
      historiesByTicker: data.tickerHistories,
      spyHistory: data.spyHistory,
      asOfDate: data.priceAsOf ?? today,
    });
  }, [store, data, today]);

  const activeForwardSnapshot = useMemo(() => {
    if (forwardEvaluations.length === 0) return null;
    if (selectedSnapshotDate) {
      const found = forwardEvaluations.find(
        (ev) => ev.snapshotDate === selectedSnapshotDate
      );
      if (found) return found;
    }
    return forwardEvaluations[0];
  }, [forwardEvaluations, selectedSnapshotDate]);

  const hasTodaySnapshot = Boolean(
    store?.snapshots[today] && Object.keys(store.snapshots[today]).length > 0
  );

  // Watchlist vs SPY (retrospective price history for current watchlist)
  const watchlistData = useMemo(() => {
    if (!store || !data || store.watchlist.length === 0) {
      return null;
    }
    const tickers = store.watchlist;
    const summary = buildBacktestSummary(
      tickers,
      data.tickerHistories,
      data.spyHistory,
      data.priceAsOf ?? undefined
    );
    const growthSeries = buildIndexedGrowthSeries(
      tickers,
      data.tickerHistories,
      data.spyHistory
    );
    const rows = tickers.map((symbol) => {
      const history = data.tickerHistories[symbol] ?? [];
      const latestClose = history.length > 0 ? history[history.length - 1].close : null;
      const topMatch = data.topDecile.find((t) => t.symbol === symbol);
      return {
        symbol,
        name: topMatch?.name ?? null,
        latestClose,
        returns: computeAllHorizonReturns(history, data.priceAsOf ?? undefined),
      };
    });

    return { summary, growthSeries, rows };
  }, [store, data]);

  // Capture today's snapshot into localStorage immediately
  const handleCaptureSnapshot = async () => {
    setCapturing(true);
    setCaptureFeedback(null);
    try {
      const res = await fetch('/api/stocks/process?preset=Overall');
      if (!res.ok) {
        throw new Error(`Failed to fetch universe scores (${res.status})`);
      }
      const body = (await res.json()) as { results?: ScreenerResult[] };
      const results = Array.isArray(body.results) ? body.results : [];
      if (results.length === 0) {
        throw new Error('No scored stocks were returned to snapshot.');
      }
      const snapshotDate = getLocalCalendarDate();
      const snapshots = buildSnapshotsFromScreenerResults(results, snapshotDate);
      const outcome = recordDailySnapshot(snapshots, snapshotDate);
      if (outcome.saved) {
        setCaptureFeedback({
          type: 'success',
          message: `Recorded snapshot for ${formatIsoDate(outcome.date)} (${outcome.count} stocks). Forward tracking is now active.`,
        });
        setSelectedSnapshotDate(outcome.date);
      } else {
        setCaptureFeedback({
          type: 'success',
          message: `Snapshot for ${formatIsoDate(snapshotDate)} is already recorded.`,
        });
      }
    } catch (err) {
      setCaptureFeedback({
        type: 'error',
        message:
          err instanceof Error ? err.message : 'Could not capture snapshot right now.',
      });
    } finally {
      setCapturing(false);
    }
  };

  const backtestSummaryByHorizon = useMemo(() => {
    const map = {} as Record<ScorecardHorizon, ScorecardHorizonSummary | undefined>;
    if (!data) return map;
    for (const item of data.backtest) {
      map[item.horizon] = item;
    }
    return map;
  }, [data]);

  const watchlistSummaryByHorizon = useMemo(() => {
    const map = {} as Record<ScorecardHorizon, ScorecardHorizonSummary | undefined>;
    if (!watchlistData) return map;
    for (const item of watchlistData.summary) {
      map[item.horizon] = item;
    }
    return map;
  }, [watchlistData]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Trophy className="h-6 w-6 text-primary" /> Scorecard vs SPY
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Evaluate QuanticScreen&apos;s top-decile factor picks, recorded forward snapshots,
            and your watchlist against the S&amp;P 500 (SPY).
          </p>
          {data && (
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span>
                Scores as of:{' '}
                <strong className="text-foreground" title={formatDateTime(data.asOf)}>
                  {formatRelativeTime(data.asOf)}
                </strong>
              </span>
              {data.priceAsOf && (
                <span>
                  Prices through:{' '}
                  <strong className="text-foreground">{formatIsoDate(data.priceAsOf)}</strong>
                </span>
              )}
              <span>
                Universe:{' '}
                <strong className="text-foreground tabular-nums">{data.universeSize}</strong>
                {' · '}Top decile:{' '}
                <strong className="text-foreground tabular-nums">{data.topDecileCount}</strong>
                {' · '}Benchmark:{' '}
                <strong className="text-foreground">SPY</strong>
              </span>
            </div>
          )}
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => setReloadCount((n) => n + 1)}
          disabled={loading}
        >
          {loading ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
          )}
          Refresh
        </Button>
      </div>

      {error && (
        <Card className="border-amber-500/40 bg-amber-500/5">
          <CardContent className="flex items-center gap-2 p-4 text-sm text-amber-400">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </CardContent>
        </Card>
      )}

      {extraTickersTruncated && (
        <Card className="border-border/30 bg-card/30">
          <CardContent className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
            <Info className="h-4 w-4 shrink-0 text-primary" />
            <span>
              Your watchlist and historical snapshots span more than {MAX_EXTRA_TICKERS} extra
              tickers; the first {MAX_EXTRA_TICKERS} unique tickers are loaded per request.
            </span>
          </CardContent>
        </Card>
      )}

      {loading && !data ? (
        <div className="space-y-4">
          <Skeleton className="h-10 w-full max-w-xl" />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-32 w-full" />
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-72 w-full" />
            <Skeleton className="h-72 w-full" />
          </div>
          <Skeleton className="h-64 w-full" />
        </div>
      ) : data ? (
        <Tabs defaultValue="backtest" className="space-y-4">
          <TabsList className="h-auto flex-wrap justify-start gap-1">
            <TabsTrigger value="backtest" className="gap-1.5">
              <span>Top Decile vs SPY</span>
              <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                Backtest
              </Badge>
            </TabsTrigger>
            <TabsTrigger value="forward" className="gap-1.5">
              <span>Local Snapshots vs SPY</span>
              <Badge variant="success" className="px-1.5 py-0 text-[10px]">
                Forward Tracking
              </Badge>
            </TabsTrigger>
            <TabsTrigger value="watchlist" className="gap-1.5">
              <Bookmark className="h-3.5 w-3.5" />
              <span>Watchlist vs SPY</span>
              {store && store.watchlist.length > 0 && (
                <Badge variant="secondary" className="px-1.5 py-0 text-[10px] tabular-nums">
                  {store.watchlist.length}
                </Badge>
              )}
            </TabsTrigger>
          </TabsList>

          {/* ================================================================
              TAB 1: RETROSPECTIVE BACKTEST (CURRENT TOP DECILE VS SPY)
             ================================================================ */}
          <TabsContent value="backtest" className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="warning">Backtest</Badge>
                <span className="text-xs text-muted-foreground">
                  Equal-weight top decile (top 10%, min 5 stocks) ranked by today&apos;s
                  sector-relative composite factor score against SPY.
                </span>
              </div>
            </div>

            {/* Plain-English Caveats Banner */}
            <Card className="border-amber-500/40 bg-amber-500/5">
              <CardContent className="flex items-start gap-3 p-4 text-xs">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div className="space-y-1.5">
                  <p className="font-semibold text-amber-300">
                    Retrospective Backtest Caveats
                  </p>
                  <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
                    <li>
                      <strong className="text-foreground">Look-ahead bias:</strong> Current
                      factor scores are applied retrospectively to past 12-month prices. Stocks
                      that ranked in the top decile a year ago would have differed.
                    </li>
                    <li>
                      <strong className="text-foreground">Survivorship bias:</strong> The
                      curated universe reflects current large-cap constituents and excludes
                      delisted, acquired, or demoted companies.
                    </li>
                    <li>
                      <strong className="text-foreground">Price return only:</strong> Returns
                      are computed from daily closing prices and exclude dividends, taxes,
                      fees, and slippage.
                    </li>
                  </ul>
                  <p className="pt-0.5 text-[11px] text-muted-foreground">
                    For bias-free evaluation going forward, record daily snapshots in the{' '}
                    <strong className="text-foreground">Forward Tracking</strong> tab.
                  </p>
                </div>
              </CardContent>
            </Card>

            {/* 1M / 3M / 6M / 12M Summary Cards */}
            <HorizonSummaryGrid
              summary={data.backtest}
              portfolioLabel="Top Decile"
            />

            {/* Comparison Charts */}
            <ScorecardCharts
              portfolioLabel="Top Decile"
              growthSeries={backtestGrowthSeries}
              horizonSummary={data.backtest}
            />

            {/* Per-Stock Breakdown Table */}
            <Card className="border-border/30 bg-card/30">
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-sm">
                    Current Top Decile Breakdown ({data.topDecile.length} stocks)
                  </CardTitle>
                  <Badge variant="warning" className="text-[10px]">
                    Backtest · Equal-Weight
                  </Badge>
                </div>
              </CardHeader>
              <CardContent>
                {data.topDecile.length === 0 ? (
                  <p className="py-8 text-center text-xs text-muted-foreground">
                    No scored equities are available to build the top decile.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border/30 text-right text-muted-foreground">
                          <th className="pb-2 pr-2 text-left font-medium">#</th>
                          <th className="pb-2 pr-3 text-left font-medium">Stock</th>
                          <th className="px-2 pb-2 text-left font-medium">Sector</th>
                          <th className="px-2 pb-2 font-medium">Composite</th>
                          <th className="px-2 pb-2 font-medium">Price</th>
                          {SCORECARD_HORIZONS.map((h) => (
                            <th key={h} className="px-2 pb-2 font-medium">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {data.topDecile.map((stock, idx) => (
                          <tr
                            key={stock.symbol}
                            className="border-b border-border/20 text-right tabular-nums hover:bg-accent/20"
                          >
                            <td className="py-2.5 pr-2 text-left text-muted-foreground">
                              {idx + 1}
                            </td>
                            <td className="py-2.5 pr-3 text-left">
                              <Link
                                href={`/ticker/${encodeURIComponent(stock.symbol)}`}
                                className="font-semibold text-primary hover:underline"
                              >
                                {stock.symbol}
                              </Link>
                              {stock.name && (
                                <div className="max-w-[200px] truncate text-[11px] text-muted-foreground">
                                  {stock.name}
                                </div>
                              )}
                            </td>
                            <td className="px-2 py-2.5 text-left text-muted-foreground">
                              {stock.sector ?? EMPTY}
                            </td>
                            <td className="px-2 py-2.5 font-semibold text-foreground">
                              {formatNumber(stock.compositeScore, 1)}
                            </td>
                            <td className="px-2 py-2.5 text-muted-foreground">
                              {formatMoney(stock.price)}
                            </td>
                            {SCORECARD_HORIZONS.map((h) => {
                              const ret = stock.returns[h];
                              const spyRet = backtestSummaryByHorizon[h]?.spyReturn ?? null;
                              const beat =
                                ret !== null && spyRet !== null && ret > spyRet;
                              return (
                                <td
                                  key={h}
                                  className={`px-2 py-2.5 font-medium ${returnTone(ret)}`}
                                  title={
                                    beat
                                      ? `Beat SPY (${formatSignedPct(spyRet)})`
                                      : undefined
                                  }
                                >
                                  {formatSignedPct(ret)}
                                </td>
                              );
                            })}
                          </tr>
                        ))}

                        {/* Summary rows */}
                        <tr className="border-t border-border/50 bg-accent/10 text-right font-semibold tabular-nums">
                          <td className="py-2.5 pr-2 text-left" colSpan={5}>
                            Top Decile (Equal-Weight)
                          </td>
                          {SCORECARD_HORIZONS.map((h) => {
                            const val = backtestSummaryByHorizon[h]?.topDecileReturn ?? null;
                            return (
                              <td key={h} className={`px-2 py-2.5 ${returnTone(val)}`}>
                                {formatSignedPct(val)}
                              </td>
                            );
                          })}
                        </tr>
                        <tr className="border-t border-border/20 text-right tabular-nums text-muted-foreground">
                          <td className="py-2 pr-2 text-left font-medium text-foreground" colSpan={5}>
                            SPY (S&amp;P 500 Benchmark)
                          </td>
                          {SCORECARD_HORIZONS.map((h) => {
                            const val = backtestSummaryByHorizon[h]?.spyReturn ?? null;
                            return (
                              <td key={h} className="px-2 py-2 font-medium">
                                {formatSignedPct(val)}
                              </td>
                            );
                          })}
                        </tr>
                        <tr className="border-t border-border/20 text-right font-semibold tabular-nums">
                          <td className="py-2 pr-2 text-left" colSpan={5}>
                            Excess Return (Top Decile − SPY)
                          </td>
                          {SCORECARD_HORIZONS.map((h) => {
                            const val = backtestSummaryByHorizon[h]?.excessReturn ?? null;
                            return (
                              <td key={h} className={`px-2 py-2 ${returnTone(val)}`}>
                                {formatExcessPp(val)}
                              </td>
                            );
                          })}
                        </tr>
                        <tr className="border-t border-border/20 text-right tabular-nums text-muted-foreground">
                          <td className="py-2 pr-2 text-left" colSpan={5}>
                            Hit Rate (% beating SPY)
                          </td>
                          {SCORECARD_HORIZONS.map((h) => {
                            const s = backtestSummaryByHorizon[h];
                            return (
                              <td key={h} className="px-2 py-2">
                                {s && s.hitRate !== null
                                  ? `${s.hitRate.toFixed(1)}% (${s.coveredCount}/${s.totalCount})`
                                  : EMPTY}
                              </td>
                            );
                          })}
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ================================================================
              TAB 2: FORWARD TRACKING (LOCAL SNAPSHOTS VS SPY)
             ================================================================ */}
          <TabsContent value="forward" className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="success">Forward Tracking</Badge>
                <span className="text-xs text-muted-foreground">
                  No look-ahead bias once recorded — tracks the exact top-decile picks frozen
                  in your browser&apos;s local snapshots (<code className="text-[11px]">quanticscreen.v1</code>).
                </span>
              </div>

              <div className="flex items-center gap-2">
                {hasTodaySnapshot ? (
                  <Badge variant="success" className="gap-1 py-1 text-xs font-normal">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Today&apos;s snapshot recorded
                  </Badge>
                ) : (
                  <Button
                    size="sm"
                    onClick={handleCaptureSnapshot}
                    disabled={capturing}
                  >
                    {capturing ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Camera className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Capture Snapshot Now
                  </Button>
                )}
              </div>
            </div>

            {captureFeedback && (
              <Card
                className={
                  captureFeedback.type === 'success'
                    ? 'border-emerald-500/40 bg-emerald-500/5'
                    : 'border-amber-500/40 bg-amber-500/5'
                }
              >
                <CardContent
                  className={`flex items-center gap-2 p-3 text-xs ${
                    captureFeedback.type === 'success'
                      ? 'text-emerald-400'
                      : 'text-amber-400'
                  }`}
                >
                  {captureFeedback.type === 'success' ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{captureFeedback.message}</span>
                </CardContent>
              </Card>
            )}

            {/* Explanation banner */}
            <Card className="border-emerald-500/30 bg-emerald-500/5">
              <CardContent className="flex items-start gap-2.5 p-3.5 text-xs text-muted-foreground">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <div>
                  <p className="font-medium text-emerald-300">
                    Point-in-Time Forward Verification
                  </p>
                  <p className="mt-0.5">
                    Each snapshot locks in the universe&apos;s factor scores on that date.
                    Live <strong className="text-foreground">Since Snapshot</strong> returns
                    update daily against SPY, while 1M (30d), 3M (91d), 6M (182d), and 12M
                    (365d) forward buckets remain marked <strong className="text-foreground">Pending</strong>{' '}
                    until their full calendar window has elapsed. Price return only (dividends
                    and fees excluded).
                  </p>
                </div>
              </CardContent>
            </Card>

            {forwardEvaluations.length === 0 ? (
              <Card className="border-border/30 bg-card/30">
                <CardContent className="flex flex-col items-center justify-center py-14 text-center">
                  <Camera className="h-10 w-10 text-muted-foreground" />
                  <h2 className="mt-4 text-lg font-semibold">
                    No local snapshots recorded yet
                  </h2>
                  <p className="mt-1.5 max-w-md text-sm text-muted-foreground">
                    Capture a snapshot of today&apos;s factor scores to start bias-free forward
                    tracking against SPY. Snapshots are stored privately in your browser
                    (up to 60 days) and can be backed up from the Daily Digest page.
                  </p>
                  <Button
                    className="mt-5"
                    size="sm"
                    onClick={handleCaptureSnapshot}
                    disabled={capturing}
                  >
                    {capturing ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Camera className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Capture First Snapshot Now
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <>
                {/* Recorded Snapshots Table */}
                <Card className="border-border/30 bg-card/30">
                  <CardHeader className="pb-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle className="text-sm">
                        Recorded Snapshots ({forwardEvaluations.length})
                      </CardTitle>
                      <span className="text-[11px] text-muted-foreground">
                        Click a row to inspect its recorded top-decile picks
                      </span>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border/30 text-right text-muted-foreground">
                            <th className="pb-2 pr-3 text-left font-medium">Snapshot Date</th>
                            <th className="px-2 pb-2 font-medium">Elapsed</th>
                            <th className="px-2 pb-2 text-left font-medium">Top Decile</th>
                            <th className="px-2 pb-2 font-medium">Since Snapshot</th>
                            <th className="px-2 pb-2 font-medium">Hit Rate</th>
                            {SCORECARD_HORIZONS.map((h) => (
                              <th key={h} className="px-2 pb-2 font-medium">
                                {h} Fwd
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {forwardEvaluations.map((ev) => {
                            const isSelected =
                              activeForwardSnapshot?.snapshotDate === ev.snapshotDate;
                            return (
                              <tr
                                key={ev.snapshotDate}
                                onClick={() => setSelectedSnapshotDate(ev.snapshotDate)}
                                className={`cursor-pointer border-b border-border/20 text-right tabular-nums last:border-0 transition-colors ${
                                  isSelected ? 'bg-primary/10' : 'hover:bg-accent/20'
                                }`}
                              >
                                <td className="py-2.5 pr-3 text-left whitespace-nowrap">
                                  <div className="font-semibold text-foreground">
                                    {formatIsoDate(ev.snapshotDate)}
                                  </div>
                                  <div className="text-[10px] text-muted-foreground">
                                    {ev.universeCount} scored
                                  </div>
                                </td>
                                <td className="px-2 py-2.5 whitespace-nowrap text-muted-foreground">
                                  {ev.elapsedDays}d
                                </td>
                                <td className="px-2 py-2.5 text-left">
                                  <div className="flex max-w-[200px] flex-wrap gap-1">
                                    {ev.topDecileTickers.map((sym) => (
                                      <Badge
                                        key={sym}
                                        variant="secondary"
                                        className="px-1.5 py-0 text-[10px] font-medium"
                                      >
                                        {sym}
                                      </Badge>
                                    ))}
                                  </div>
                                </td>
                                <td className="px-2 py-2.5 whitespace-nowrap">
                                  <div
                                    className={`font-bold ${returnTone(ev.sinceSnapshot.excessReturn)}`}
                                  >
                                    {formatExcessPp(ev.sinceSnapshot.excessReturn)}
                                  </div>
                                  <div className="text-[10px] text-muted-foreground">
                                    {formatSignedPct(ev.sinceSnapshot.portfolioReturn, 1)} vs{' '}
                                    {formatSignedPct(ev.sinceSnapshot.spyReturn, 1)} (
                                    {ev.sinceSnapshot.coveredCount}/{ev.sinceSnapshot.totalCount})
                                  </div>
                                </td>
                                <td className="px-2 py-2.5 whitespace-nowrap">
                                  {ev.sinceSnapshot.hitRate !== null
                                    ? `${ev.sinceSnapshot.hitRate.toFixed(1)}%`
                                    : EMPTY}
                                </td>
                                {SCORECARD_HORIZONS.map((h) => (
                                  <td key={h} className="px-2 py-2.5">
                                    <ForwardHorizonCell cell={ev.horizons[h]} />
                                  </td>
                                ))}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>

                {/* Selected Snapshot Per-Stock Detail */}
                {activeForwardSnapshot && (
                  <Card className="border-border/30 bg-card/30">
                    <CardHeader className="pb-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <CardTitle className="text-sm">
                          Snapshot Detail — {formatIsoDate(activeForwardSnapshot.snapshotDate)}
                        </CardTitle>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span>
                            {activeForwardSnapshot.elapsedDays}d elapsed (through{' '}
                            {formatIsoDate(activeForwardSnapshot.asOfDate)})
                          </span>
                          <Badge variant="success" className="text-[10px]">
                            Forward Tracking
                          </Badge>
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-border/30 text-right text-muted-foreground">
                              <th className="pb-2 pr-3 text-left font-medium">Stock</th>
                              <th className="px-2 pb-2 font-medium">Score on Snapshot Date</th>
                              <th className="px-2 pb-2 font-medium">Return Since Snapshot</th>
                              <th className="px-2 pb-2 font-medium">SPY Since Snapshot</th>
                              <th className="pl-2 pb-2 font-medium">Excess vs SPY</th>
                            </tr>
                          </thead>
                          <tbody>
                            {activeForwardSnapshot.perStockSinceSnapshot.map((item) => (
                              <tr
                                key={item.symbol}
                                className="border-b border-border/20 text-right tabular-nums last:border-0 hover:bg-accent/20"
                              >
                                <td className="py-2 pr-3 text-left">
                                  <Link
                                    href={`/ticker/${encodeURIComponent(item.symbol)}`}
                                    className="font-semibold text-primary hover:underline"
                                  >
                                    {item.symbol}
                                  </Link>
                                </td>
                                <td className="px-2 py-2 text-muted-foreground">
                                  {formatNumber(item.snapshotScore, 1)}
                                </td>
                                <td
                                  className={`px-2 py-2 font-medium ${returnTone(item.stockReturn)}`}
                                >
                                  {formatSignedPct(item.stockReturn)}
                                </td>
                                <td className="px-2 py-2 text-muted-foreground">
                                  {formatSignedPct(activeForwardSnapshot.sinceSnapshot.spyReturn)}
                                </td>
                                <td
                                  className={`pl-2 py-2 font-semibold ${returnTone(item.excessReturn)}`}
                                >
                                  {formatExcessPp(item.excessReturn)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </CardContent>
                  </Card>
                )}
              </>
            )}
          </TabsContent>

          {/* ================================================================
              TAB 3: WATCHLIST VS SPY (RETROSPECTIVE CURRENT WATCHLIST)
             ================================================================ */}
          <TabsContent value="watchlist" className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">Retrospective · Current Watchlist</Badge>
              <span className="text-xs text-muted-foreground">
                Historical 1M / 3M / 6M / 12M price performance for the stocks currently
                pinned to your watchlist compared against SPY (price return only; excludes
                dividends, fees, and actual entry dates).
              </span>
            </div>

            {!watchlistData ? (
              <Card className="border-border/30 bg-card/30">
                <CardContent className="flex flex-col items-center justify-center py-14 text-center">
                  <Bookmark className="h-10 w-10 text-muted-foreground" />
                  <h2 className="mt-4 text-lg font-semibold">Your watchlist is empty</h2>
                  <p className="mt-1.5 max-w-md text-sm text-muted-foreground">
                    Pin stocks to your watchlist from the Screener or any stock page to compare
                    their historical performance against SPY here.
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
            ) : (
              <>
                <HorizonSummaryGrid
                  summary={watchlistData.summary}
                  portfolioLabel="Watchlist"
                />

                <ScorecardCharts
                  portfolioLabel="Watchlist"
                  growthSeries={watchlistData.growthSeries}
                  horizonSummary={watchlistData.summary}
                />

                <Card className="border-border/30 bg-card/30">
                  <CardHeader className="pb-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle className="text-sm">
                        Watchlist Breakdown ({watchlistData.rows.length} stocks)
                      </CardTitle>
                      <Badge variant="secondary" className="text-[10px]">
                        Retrospective · Equal-Weight
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border/30 text-right text-muted-foreground">
                            <th className="pb-2 pr-3 text-left font-medium">Stock</th>
                            <th className="px-2 pb-2 font-medium">Latest Close</th>
                            {SCORECARD_HORIZONS.map((h) => (
                              <th key={h} className="px-2 pb-2 font-medium">
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {watchlistData.rows.map((row) => (
                            <tr
                              key={row.symbol}
                              className="border-b border-border/20 text-right tabular-nums hover:bg-accent/20"
                            >
                              <td className="py-2.5 pr-3 text-left">
                                <Link
                                  href={`/ticker/${encodeURIComponent(row.symbol)}`}
                                  className="font-semibold text-primary hover:underline"
                                >
                                  {row.symbol}
                                </Link>
                                {row.name && (
                                  <div className="max-w-[200px] truncate text-[11px] text-muted-foreground">
                                    {row.name}
                                  </div>
                                )}
                              </td>
                              <td className="px-2 py-2.5 text-muted-foreground">
                                {formatMoney(row.latestClose)}
                              </td>
                              {SCORECARD_HORIZONS.map((h) => (
                                <td
                                  key={h}
                                  className={`px-2 py-2.5 font-medium ${returnTone(row.returns[h])}`}
                                >
                                  {formatSignedPct(row.returns[h])}
                                </td>
                              ))}
                            </tr>
                          ))}

                          <tr className="border-t border-border/50 bg-accent/10 text-right font-semibold tabular-nums">
                            <td className="py-2.5 pr-2 text-left" colSpan={2}>
                              Watchlist (Equal-Weight)
                            </td>
                            {SCORECARD_HORIZONS.map((h) => {
                              const val =
                                watchlistSummaryByHorizon[h]?.topDecileReturn ?? null;
                              return (
                                <td key={h} className={`px-2 py-2.5 ${returnTone(val)}`}>
                                  {formatSignedPct(val)}
                                </td>
                              );
                            })}
                          </tr>
                          <tr className="border-t border-border/20 text-right tabular-nums text-muted-foreground">
                            <td
                              className="py-2 pr-2 text-left font-medium text-foreground"
                              colSpan={2}
                            >
                              SPY (S&amp;P 500 Benchmark)
                            </td>
                            {SCORECARD_HORIZONS.map((h) => {
                              const val = watchlistSummaryByHorizon[h]?.spyReturn ?? null;
                              return (
                                <td key={h} className="px-2 py-2 font-medium">
                                  {formatSignedPct(val)}
                                </td>
                              );
                            })}
                          </tr>
                          <tr className="border-t border-border/20 text-right font-semibold tabular-nums">
                            <td className="py-2 pr-2 text-left" colSpan={2}>
                              Excess Return (Watchlist − SPY)
                            </td>
                            {SCORECARD_HORIZONS.map((h) => {
                              const val = watchlistSummaryByHorizon[h]?.excessReturn ?? null;
                              return (
                                <td key={h} className={`px-2 py-2 ${returnTone(val)}`}>
                                  {formatExcessPp(val)}
                                </td>
                              );
                            })}
                          </tr>
                          <tr className="border-t border-border/20 text-right tabular-nums text-muted-foreground">
                            <td className="py-2 pr-2 text-left" colSpan={2}>
                              Hit Rate (% beating SPY)
                            </td>
                            {SCORECARD_HORIZONS.map((h) => {
                              const s = watchlistSummaryByHorizon[h];
                              return (
                                <td key={h} className="px-2 py-2">
                                  {s && s.hitRate !== null
                                    ? `${s.hitRate.toFixed(1)}% (${s.coveredCount}/${s.totalCount})`
                                    : EMPTY}
                                </td>
                              );
                            })}
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>
              </>
            )}
          </TabsContent>
        </Tabs>
      ) : null}
    </div>
  );
}
