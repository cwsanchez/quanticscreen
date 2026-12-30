'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpDown,
  Clock,
  Info,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  EMPTY,
  formatDateTime,
  formatIsoDate,
  formatRelativeTime,
} from '@/lib/format';
import type {
  EdgarCacheStatus,
  OverallDataHealthResponse,
  OverallStockHealthRow,
} from '@/types';

type SortKey =
  | 'ticker'
  | 'sector'
  | 'coveragePct'
  | 'missingCount'
  | 'staleCount'
  | 'edgarStatus'
  | 'lastFetch';

type QuickFilter = 'all' | 'stale' | 'incomplete' | 'edgar_cached';

const EDGAR_ORDER: Record<EdgarCacheStatus, number> = {
  cached: 0,
  unavailable: 1,
  not_loaded: 2,
};

function SummaryCard({
  label,
  value,
  sub,
  highlight,
}: {
  label: string;
  value: string;
  sub?: string;
  highlight?: 'warning' | 'success';
}) {
  return (
    <Card className="border-border/30 bg-card/30">
      <CardContent className="p-4">
        <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          {label}
        </p>
        <p
          className={`mt-1 text-2xl font-bold tabular-nums ${
            highlight === 'warning'
              ? 'text-amber-400'
              : highlight === 'success'
                ? 'text-emerald-400'
                : 'text-foreground'
          }`}
        >
          {value}
        </p>
        {sub && <p className="mt-0.5 text-[11px] text-muted-foreground">{sub}</p>}
      </CardContent>
    </Card>
  );
}

function EdgarBadge({
  status,
  asOf,
  stale,
}: {
  status: EdgarCacheStatus;
  asOf: string | null;
  stale: boolean;
}) {
  if (status === 'cached') {
    return (
      <div className="flex flex-col items-start gap-0.5">
        <Badge
          variant={stale ? 'warning' : 'success'}
          className="text-[10px] font-normal"
        >
          {stale ? 'Cached (stale)' : 'Cached'}
        </Badge>
        {asOf && (
          <span className="text-[10px] text-muted-foreground tabular-nums">
            As of {formatIsoDate(asOf)}
          </span>
        )}
      </div>
    );
  }
  if (status === 'unavailable') {
    return (
      <Badge variant="outline" className="text-[10px] font-normal text-muted-foreground">
        Unavailable
      </Badge>
    );
  }
  return (
    <span className="text-[11px] text-muted-foreground">Not loaded yet</span>
  );
}

export default function DataHealthPage() {
  const [report, setReport] = useState<OverallDataHealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('ticker');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const fetchReport = useCallback(async (): Promise<OverallDataHealthResponse> => {
    const res = await fetch('/api/data-health');
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(body?.error ?? `Request failed (${res.status})`);
    }
    return res.json();
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchReport()
      .then((data) => {
        if (!cancelled) {
          setReport(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load data health');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchReport]);

  const loadReport = async () => {
    setLoading(true);
    setError(null);
    try {
      setReport(await fetchReport());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load data health');
    } finally {
      setLoading(false);
    }
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'ticker' || key === 'sector' ? 'asc' : 'desc');
    }
  };

  const rows = useMemo(() => {
    if (!report) return [];
    const q = query.trim().toLowerCase();
    const filtered = report.stocks.filter((s) => {
      if (
        q &&
        !s.ticker.toLowerCase().includes(q) &&
        !(s.companyName ?? '').toLowerCase().includes(q) &&
        !(s.sector ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      if (quickFilter === 'stale') return s.yahooStale || s.edgarStale;
      if (quickFilter === 'incomplete') return s.missingCount > 0;
      if (quickFilter === 'edgar_cached') return s.edgarStatus === 'cached';
      return true;
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a: OverallStockHealthRow, b: OverallStockHealthRow) => {
      switch (sortKey) {
        case 'ticker':
          return a.ticker.localeCompare(b.ticker) * dir;
        case 'sector':
          return (a.sector ?? '').localeCompare(b.sector ?? '') * dir;
        case 'coveragePct':
          return (a.coveragePct - b.coveragePct) * dir;
        case 'missingCount':
          return (a.missingCount - b.missingCount) * dir;
        case 'staleCount':
          return (a.staleCount - b.staleCount) * dir;
        case 'edgarStatus':
          return (EDGAR_ORDER[a.edgarStatus] - EDGAR_ORDER[b.edgarStatus]) * dir;
        case 'lastFetch':
          return (a.lastFetch ?? '').localeCompare(b.lastFetch ?? '') * dir;
      }
    });
  }, [report, query, quickFilter, sortKey, sortDir]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <ShieldCheck className="h-6 w-6 text-primary" /> Data Health
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Coverage, freshness, and source provenance across all tracked stocks.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={loadReport}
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

      {loading && !report ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-24 w-full" />
            ))}
          </div>
          <Skeleton className="h-96 w-full" />
        </div>
      ) : report ? (
        <>
          {/* Summary Stats */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <SummaryCard
              label="Tracked Stocks"
              value={String(report.summary.totalStocks)}
              sub={`Generated ${formatRelativeTime(report.generatedAt)}`}
            />
            <SummaryCard
              label="Average Coverage"
              value={`${report.summary.avgCoveragePct}%`}
              sub="Non-null metrics per stock"
              highlight={report.summary.avgCoveragePct >= 80 ? 'success' : undefined}
            />
            <SummaryCard
              label="Stale Stocks"
              value={String(report.summary.staleStocksCount)}
              sub={`Yahoo > ${report.thresholds.yahooStaleDays}d or EDGAR > ${report.thresholds.edgarStaleMonths}m`}
              highlight={report.summary.staleStocksCount > 0 ? 'warning' : 'success'}
            />
            <SummaryCard
              label="Missing Metrics"
              value={String(report.summary.totalMissingMetrics)}
              sub="Across active sources"
            />
            <SummaryCard
              label="SEC EDGAR"
              value={
                report.edgarService?.status === 'degraded'
                  ? 'Degraded'
                  : report.edgarService?.status === 'live'
                    ? `Live (${report.summary.edgarCachedCount}/${report.summary.totalStocks})`
                    : `${report.summary.edgarCachedCount}/${report.summary.totalStocks}`
              }
              sub={
                report.edgarService?.status === 'degraded'
                  ? 'Yahoo-only fallback active'
                  : report.summary.edgarUnavailableCount > 0
                    ? `${report.summary.edgarUnavailableCount} unavailable · Yahoo fallback`
                    : report.summary.edgarDiffersCount > 0
                      ? `${report.summary.edgarDiffersCount} values differ from Yahoo`
                      : 'Fetched lazily per stock'
              }
              highlight={
                report.edgarService?.status === 'degraded'
                  ? 'warning'
                  : report.edgarService?.status === 'live'
                    ? 'success'
                    : undefined
              }
            />
          </div>

          {report.edgarService?.status === 'degraded' && (
            <Card className="border-amber-500/40 bg-amber-500/5">
              <CardContent className="flex items-start gap-2.5 p-3.5 text-xs text-amber-400">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-medium">
                    SEC EDGAR is currently degraded — running in Yahoo-only fallback mode.
                  </p>
                  <p className="mt-0.5 text-amber-300/80">
                    {report.edgarService.lastErrorReason
                      ? `Last error: ${report.edgarService.lastErrorReason}. `
                      : ''}
                    {!report.edgarService.userAgentConfigured
                      ? 'Set SEC_USER_AGENT ("AppName contact@example.com") in your environment so SEC accepts requests.'
                      : 'Yahoo Finance metrics remain live and unaffected.'}
                  </p>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Explanation Banner */}
          <Card className="border-border/30 bg-card/30">
            <CardContent className="flex items-start gap-2.5 p-3.5 text-xs text-muted-foreground">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <div>
                <p>{report.note}</p>
                <p className="mt-1">
                  Stale thresholds: Yahoo Finance snapshots older than{' '}
                  <strong className="text-foreground">
                    {report.thresholds.yahooStaleDays} days
                  </strong>
                  ; SEC EDGAR period ends older than{' '}
                  <strong className="text-foreground">
                    {report.thresholds.edgarStaleMonths} months
                  </strong>
                  . Cross-source verification tolerance:{' '}
                  <strong className="text-foreground">
                    ±{report.thresholds.verificationTolerancePct}%
                  </strong>
                  .
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Filter & Table */}
          <Card className="border-border/30 bg-card/30">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <CardTitle className="text-sm">
                  Per-Stock Health ({rows.length})
                </CardTitle>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-56">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Filter ticker, name, sector..."
                      className="h-8 pl-8 text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        ['all', 'All'],
                        ['stale', 'Stale'],
                        ['incomplete', 'Has Missing'],
                        ['edgar_cached', 'EDGAR Cached'],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setQuickFilter(mode)}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                          quickFilter === mode
                            ? 'bg-primary/15 text-primary'
                            : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </CardHeader>

            <CardContent>
              {rows.length === 0 ? (
                <div className="py-12 text-center text-sm text-muted-foreground">
                  {report.stocks.length === 0
                    ? 'No universe stocks are cached yet. Refresh to load market data.'
                    : 'No stocks match the current filter.'}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border/30 text-left text-muted-foreground">
                        <SortableTh
                          label="Ticker"
                          sortKey="ticker"
                          activeKey={sortKey}
                          onSort={toggleSort}
                        />
                        <SortableTh
                          label="Sector"
                          sortKey="sector"
                          activeKey={sortKey}
                          onSort={toggleSort}
                        />
                        <SortableTh
                          label="Coverage"
                          sortKey="coveragePct"
                          activeKey={sortKey}
                          onSort={toggleSort}
                          align="right"
                        />
                        <SortableTh
                          label="Missing"
                          sortKey="missingCount"
                          activeKey={sortKey}
                          onSort={toggleSort}
                          align="right"
                        />
                        <SortableTh
                          label="Stale"
                          sortKey="staleCount"
                          activeKey={sortKey}
                          onSort={toggleSort}
                          align="right"
                        />
                        <SortableTh
                          label="SEC EDGAR"
                          sortKey="edgarStatus"
                          activeKey={sortKey}
                          onSort={toggleSort}
                        />
                        <SortableTh
                          label="Last Yahoo Fetch"
                          sortKey="lastFetch"
                          activeKey={sortKey}
                          onSort={toggleSort}
                          align="right"
                        />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((s) => (
                        <tr
                          key={s.ticker}
                          className="border-b border-border/20 hover:bg-accent/30 last:border-0"
                        >
                          <td className="py-2.5 pr-3">
                            <Link
                              href={`/ticker/${encodeURIComponent(s.ticker)}`}
                              className="font-semibold text-primary hover:underline"
                            >
                              {s.ticker}
                            </Link>
                            {s.companyName && (
                              <div className="max-w-[200px] truncate text-[11px] text-muted-foreground">
                                {s.companyName}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-muted-foreground">
                            {s.sector ?? EMPTY}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            <div className="font-semibold text-foreground">
                              {s.available}/{s.total} ({s.coveragePct}%)
                            </div>
                            <div className="ml-auto mt-1 h-1.5 w-20 rounded-full bg-secondary">
                              <div
                                className={`h-full rounded-full ${
                                  s.coveragePct >= 80
                                    ? 'bg-emerald-500'
                                    : s.coveragePct >= 50
                                      ? 'bg-amber-500'
                                      : 'bg-red-500'
                                }`}
                                style={{ width: `${s.coveragePct}%` }}
                              />
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            <span
                              className={
                                s.missingCount > 0
                                  ? 'text-foreground'
                                  : 'text-muted-foreground'
                              }
                            >
                              {s.missingCount}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            {s.staleCount > 0 ? (
                              <Badge
                                variant="warning"
                                className="gap-1 text-[10px] font-normal"
                              >
                                <Clock className="h-2.5 w-2.5" />
                                {s.staleCount}
                              </Badge>
                            ) : (
                              <span className="text-muted-foreground">0</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <EdgarBadge
                              status={s.edgarStatus}
                              asOf={s.edgarAsOf}
                              stale={s.edgarStale}
                            />
                            {s.differsCount > 0 && (
                              <div className="mt-0.5 text-[10px] text-amber-400">
                                {s.differsCount} differ from Yahoo
                              </div>
                            )}
                          </td>
                          <td className="whitespace-nowrap py-2.5 pl-3 text-right tabular-nums">
                            <div className="text-foreground">
                              {formatRelativeTime(s.lastFetch)}
                            </div>
                            <div className="text-[10px] text-muted-foreground">
                              {formatDateTime(s.lastFetch)}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}

function SortableTh({
  label,
  sortKey,
  activeKey,
  onSort,
  align = 'left',
}: {
  label: string;
  sortKey: SortKey;
  activeKey: SortKey;
  onSort: (key: SortKey) => void;
  align?: 'left' | 'right';
}) {
  const active = sortKey === activeKey;
  return (
    <th
      className={`pb-2.5 font-medium ${
        align === 'right' ? 'px-3 text-right last:pl-3 last:pr-0' : 'px-3 first:pl-0'
      }`}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1 transition-colors hover:text-foreground ${
          active ? 'text-foreground' : ''
        }`}
      >
        {label}
        <ArrowUpDown className="h-3 w-3 opacity-60" />
      </button>
    </th>
  );
}
