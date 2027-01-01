'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Loader2,
  Scale,
  X,
  TrendingUp,
  Target,
  Shield,
  Zap,
  BarChart3,
  AlertCircle,
  HeartPulse,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { EMPTY, formatLarge, formatMoney, formatNumber, formatPercent } from '@/lib/format';
import { FACTOR_KEYS, FACTORS } from '@/lib/factors';
import { computeRankings, getRankingCategories, RANKING_PRESETS } from '@/lib/rankings';
import { useLocalStorageList } from '@/lib/useLocalStorageList';
import { DataFreshness } from '@/components/DataFreshness';
import { GlobalSearch } from '@/components/GlobalSearch';
import type {
  FactorKey,
  FactorSummary,
  ProcessedResult,
  Rankings,
  StockFetchResponse,
  StockMetrics,
} from '@/types';

// --------------------------------------------------------------------------------------------
// Data types + persistence
// --------------------------------------------------------------------------------------------

/** A finished load. Symbols without an entry are still loading. */
interface CompareData {
  processed: ProcessedResult | null;
  factors: FactorSummary | null;
  stale: boolean;
  error: string | null;
}

const MAX_COMPARE = 4;
const STORAGE_KEY = 'qs_compare_symbols';

const FACTOR_ICONS: Record<FactorKey, React.ElementType> = {
  value: Target,
  growth: Zap,
  quality: Shield,
  momentum: TrendingUp,
  health: HeartPulse,
};

// --------------------------------------------------------------------------------------------
// Metric row definitions
// --------------------------------------------------------------------------------------------

interface MetricDef {
  label: string;
  title?: string;
  format: (metrics: StockMetrics) => string;
  /** Numerical extractor so we can highlight best/worst across the comparison. */
  value?: (metrics: StockMetrics) => number | null;
  /** +1 = higher is better, -1 = lower is better */
  direction?: 1 | -1;
}

/** Zero or negative valuation multiples aren't comparable, so leave them unranked. */
const positive = (v: number | null) => (v !== null && v > 0 ? v : null);

const metricDefs: MetricDef[] = [
  { label: 'Price', format: (m) => formatMoney(m['Current Price']) },
  { label: 'Volume', format: (m) => formatLarge(m['Average Volume']) },
  {
    label: 'P/E',
    format: (m) => formatNumber(m['P/E'], 1),
    value: (m) => positive(m['P/E']),
    direction: -1,
  },
  {
    label: 'Fwd P/E',
    format: (m) => formatNumber(m['Forward P/E'], 1),
    value: (m) => positive(m['Forward P/E']),
    direction: -1,
  },
  {
    label: 'PEG',
    format: (m) => formatNumber(m.PEG),
    value: (m) => positive(m.PEG),
    direction: -1,
  },
  {
    label: 'Revenue Growth (Q YoY)',
    title: 'Latest quarter vs. same quarter last year',
    format: (m) => formatPercent(m['Revenue Growth']),
    value: (m) => m['Revenue Growth'],
    direction: 1,
  },
  {
    label: 'Earnings Growth',
    format: (m) => formatPercent(m['Earnings Growth']),
    value: (m) => m['Earnings Growth'],
    direction: 1,
  },
  {
    label: 'Div Yield',
    format: (m) => formatPercent(m['Dividend Yield']),
    value: (m) => m['Dividend Yield'],
    direction: 1,
  },
  { label: 'Beta', format: (m) => formatNumber(m.Beta) },
  { label: 'EV', format: (m) => formatLarge(m.EV) },
];

// --------------------------------------------------------------------------------------------
// Helpers
// --------------------------------------------------------------------------------------------

function sentimentStyle(s: string | null | undefined): string {
  const v = (s ?? '').toLowerCase();
  if (v === 'bullish') return 'text-emerald-400';
  if (v === 'bearish') return 'text-red-400';
  return 'text-muted-foreground';
}

async function fetchCompareData(symbol: string): Promise<CompareData> {
  try {
    const res = await fetch(`/api/stocks/fetch?ticker=${encodeURIComponent(symbol)}`);
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) {
      return { processed: null, factors: null, stale: false, error: body?.error ?? `Failed to load ${symbol}` };
    }
    const { processed, factors, stale } = body as StockFetchResponse;
    return { processed, factors: factors?.summary ?? null, stale, error: null };
  } catch {
    return { processed: null, factors: null, stale: false, error: `Network error loading ${symbol}` };
  }
}

// --------------------------------------------------------------------------------------------
// Sub-components
// --------------------------------------------------------------------------------------------

function PriceRangeBar({ price, high, low }: { price: number | null; high: number | null; low: number | null }) {
  if (price === null || high === null || low === null || high <= low) {
    return null;
  }
  const pct = Math.max(2, Math.min(98, ((price - low) / (high - low)) * 100));
  return (
    <div className="w-full">
      <div className="flex items-center justify-between text-[10px] text-muted-foreground">
        <span>${low.toFixed(2)}</span>
        <span className="uppercase tracking-wide">52W</span>
        <span>${high.toFixed(2)}</span>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-secondary">
        <div
          className="relative h-full rounded-full bg-gradient-to-r from-red-500 via-amber-500 to-emerald-500"
          style={{ width: `${pct}%` }}
        >
          <div className="absolute -right-1 -top-0.5 h-3 w-3 rounded-full border-2 border-background bg-white" />
        </div>
      </div>
    </div>
  );
}

function FactorScoreTile({
  label,
  score,
  icon: Icon,
  composite,
}: {
  label: string;
  score: number | null;
  icon: React.ElementType;
  composite?: boolean;
}) {
  const bg = composite
    ? 'border-primary/30 bg-primary/5 text-primary'
    : score !== null && score >= 70
      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
      : score !== null && score >= 40
        ? 'border-amber-500/30 bg-amber-500/10 text-amber-400'
        : 'border-border/30 bg-muted/30 text-muted-foreground';
  return (
    <div className={`flex items-center justify-between rounded-lg border px-2.5 py-2 ${bg}`}>
      <div className="flex items-center gap-1.5 text-[11px] font-medium">
        <Icon className="h-3 w-3" />
        {label}
      </div>
      <span className="text-sm font-bold tabular-nums">
        {formatNumber(score, 1)}
      </span>
    </div>
  );
}

// --------------------------------------------------------------------------------------------
// Main page component
// --------------------------------------------------------------------------------------------

export default function ComparePage() {
  const [storedSymbols, setSymbols] = useLocalStorageList(STORAGE_KEY);
  const symbols = useMemo(() => (storedSymbols ?? []).slice(0, MAX_COMPARE), [storedSymbols]);
  const [dataMap, setDataMap] = useState<Record<string, CompareData>>({});
  const requested = useRef(new Set<string>());
  const [universe, setUniverse] = useState<{ key: string; results: ProcessedResult[] } | null>(null);

  const addSymbol = (sym: string) => {
    const upper = sym.toUpperCase();
    if (symbols.includes(upper) || symbols.length >= MAX_COMPARE) return;
    setSymbols([...symbols, upper]);
  };

  const removeSymbol = (sym: string) => {
    setSymbols(symbols.filter((s) => s !== sym));
    // Forget the result so adding the symbol again retries the request.
    requested.current.delete(sym);
    setDataMap((prev) => {
      const next = { ...prev };
      delete next[sym];
      return next;
    });
  };

  const clearAll = () => {
    setSymbols([]);
    requested.current.clear();
    setDataMap({});
  };

  // Load each newly added symbol once.
  useEffect(() => {
    for (const sym of symbols) {
      if (requested.current.has(sym)) continue;
      requested.current.add(sym);
      fetchCompareData(sym).then((result) => {
        setDataMap((prev) => ({ ...prev, [sym]: result }));
      });
    }
  }, [symbols]);

  // Reload the ranking universe once symbols are loaded so preset rankings
  // reflect the current curated peer universe.
  const loadedKey = symbols.filter((s) => dataMap[s]?.processed).join(',');

  useEffect(() => {
    if (!loadedKey) return;
    let cancelled = false;
    fetch('/api/stocks/process?preset=Overall')
      .then(async (res) => (res.ok ? (await res.json()).results : []))
      .catch(() => [])
      .then((results: ProcessedResult[]) => {
        if (!cancelled) setUniverse({ key: loadedKey, results });
      });
    return () => {
      cancelled = true;
    };
  }, [loadedKey]);

  const rankingsLoading = loadedKey !== '' && universe?.key !== loadedKey;
  const rankings = useMemo(() => {
    const next: Record<string, Rankings> = {};
    for (const sym of symbols) {
      const target = dataMap[sym]?.processed;
      if (target && universe) next[sym] = computeRankings(target, universe.results);
    }
    return next;
  }, [symbols, dataMap, universe]);

  // ------------------------------------------------------------------------
  // Render helpers per-row (metrics) that know about highlighting best/worst
  // ------------------------------------------------------------------------
  const comparisonCols = symbols; // includes placeholders up to MAX_COMPARE

  const gridColsClass = (() => {
    const count = Math.max(1, comparisonCols.length);
    if (count === 1) return 'grid-cols-1 sm:grid-cols-2';
    if (count === 2) return 'grid-cols-1 sm:grid-cols-2';
    if (count === 3) return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3';
    return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';
  })();

  // ------------------------------------------------------------------------
  // Empty state
  // ------------------------------------------------------------------------
  if (storedSymbols === null) {
    return <Skeleton className="h-64 w-full" />;
  }

  if (symbols.length === 0) {
    return (
      <div className="mx-auto max-w-3xl py-12">
        <div className="mb-8 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
            <Scale className="h-7 w-7 text-primary" />
          </div>
          <h1 className="mt-4 text-3xl font-bold tracking-tight">Stock Comparison</h1>
          <p className="mt-2 text-base text-muted-foreground">
            Line up 2 – {MAX_COMPARE} stocks side by side to compare price, valuation,
            growth, factor scores, and rankings.
          </p>
        </div>
        <Card className="border-border/30 bg-card/30">
          <CardContent className="space-y-4 p-6">
            <p className="text-sm font-medium">Add your first stock</p>
            <GlobalSearch
              variant="hero"
              placeholder="Search any stock... (e.g., AAPL, Tesla)"
              onSelect={addSymbol}
              autoFocus
            />
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              Quick picks:
              {['AAPL', 'MSFT', 'GOOGL', 'NVDA', 'TSLA'].map((s) => (
                <button
                  key={s}
                  onClick={() => addSymbol(s)}
                  className="rounded-full border border-border/40 bg-card/40 px-2.5 py-1 text-[11px] font-medium hover:border-primary/40 hover:text-primary"
                >
                  {s}
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ------------------------------------------------------------------------
  // Main compare layout
  // ------------------------------------------------------------------------
  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="sticky top-14 z-40 -mx-4 px-4 py-3 bg-background/90 backdrop-blur-xl border-b border-border/30 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10">
              <Scale className="h-5 w-5 text-primary" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight">Stock Comparison</h1>
              <p className="text-xs text-muted-foreground">
                {symbols.length}/{MAX_COMPARE} selected · Data cached for 24h
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="w-64 max-w-full">
              <GlobalSearch
                variant="navbar"
                placeholder={
                  symbols.length >= MAX_COMPARE ? 'Maximum reached' : 'Add another ticker...'
                }
                onSelect={(s) => {
                  if (symbols.length < MAX_COMPARE) addSymbol(s);
                }}
              />
            </div>
            <Button size="sm" variant="ghost" onClick={clearAll}>
              <X className="mr-1 h-3 w-3" /> Clear all
            </Button>
          </div>
        </div>
      </div>

      {/* Column header row */}
      <div className={`grid gap-4 ${gridColsClass}`}>
        {comparisonCols.map((sym) => {
          const d = dataMap[sym];
          if (!d) {
            return (
              <Card key={sym} className="border-border/30 bg-card/30">
                <CardContent className="p-4 space-y-3">
                  <Skeleton className="h-6 w-24" />
                  <Skeleton className="h-8 w-32" />
                  <Skeleton className="h-8 w-full" />
                </CardContent>
              </Card>
            );
          }
          if (d.error || !d.processed) {
            return (
              <Card key={sym} className="border-red-500/30 bg-red-500/5">
                <CardContent className="space-y-3 p-4 text-center">
                  <AlertCircle className="mx-auto h-6 w-6 text-red-400" />
                  <p className="text-sm font-medium">{sym}</p>
                  <p className="text-xs text-muted-foreground">
                    {d.error ?? 'Could not load data'}
                  </p>
                  <Button size="sm" variant="ghost" onClick={() => removeSymbol(sym)}>
                    Remove
                  </Button>
                </CardContent>
              </Card>
            );
          }
          const m = d.processed.metrics;
          const price = m['Current Price'];
          const high52 = m['52W High'];
          const pctFromHigh =
            price !== null && high52 !== null && high52 > 0
              ? ((price - high52) / high52) * 100
              : null;
          return (
            <Card key={sym} className="border-border/30 bg-card/30">
              <CardContent className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <a
                        href={`/ticker/${sym}`}
                        className="text-lg font-bold tracking-tight hover:text-primary"
                      >
                        {sym}
                      </a>
                      <Badge variant="secondary" className="text-[10px]">
                        {d.processed.cap_category}
                      </Badge>
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {m['Company Name'] ?? EMPTY}
                    </p>
                    {m.Sector && (
                      <p className="truncate text-[10px] text-muted-foreground/70">
                        {m.Sector}
                      </p>
                    )}
                  </div>
                  <button
                    onClick={() => removeSymbol(sym)}
                    className="rounded-md p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    title="Remove"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div>
                  <p className="text-2xl font-bold tabular-nums">{formatMoney(price)}</p>
                  {pctFromHigh !== null && (
                    <p
                      className={`text-xs font-medium ${
                        pctFromHigh >= 0 ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {pctFromHigh.toFixed(2)}% from 52w high
                    </p>
                  )}
                </div>

                <PriceRangeBar price={price} high={high52} low={m['52W Low']} />
                <DataFreshness timestamp={m.fetch_timestamp} stale={d.stale} />
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Analyst Summary */}
      <Card className="border-border/30 bg-card/30">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Analyst Summary</CardTitle>
        </CardHeader>
        <CardContent className={`grid gap-4 ${gridColsClass}`}>
          {symbols.map((sym) => {
            const d = dataMap[sym];
            if (!d) return <Skeleton key={sym} className="h-24 w-full" />;
            if (!d.processed) return <div key={sym} className="text-xs text-muted-foreground">{EMPTY}</div>;
            const m = d.processed.metrics;
            const price = m['Current Price'];
            const target = m['Target Price'];
            const upside =
              target !== null && price !== null && price > 0
                ? ((target - price) / price) * 100
                : null;
            return (
              <div key={sym} className="rounded-lg border border-border/30 bg-card/40 p-3 space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {sym}
                </p>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div>
                    <p className="text-[10px] text-muted-foreground">Rating</p>
                    <p className="text-xs font-bold uppercase">
                      {m['Analyst Rating']?.replace(/_/g, ' ') ?? EMPTY}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] text-muted-foreground">Sentiment</p>
                    <p className={`text-xs font-bold ${sentimentStyle(m.Sentiment)}`}>
                      {m.Sentiment ?? EMPTY}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] text-muted-foreground">Target</p>
                    <p className="text-xs font-bold tabular-nums">
                      {formatMoney(target)}
                    </p>
                    {upside !== null && (
                      <p
                        className={`text-[10px] ${
                          upside >= 0 ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {Math.abs(upside).toFixed(1)}% {upside >= 0 ? 'upside' : 'downside'}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* Primary metrics */}
      <Card className="border-border/30 bg-card/30">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-primary" />
            Primary Metrics
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="table-scroll">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border/30 bg-card/40">
                  <th className="w-32 px-4 py-2 text-left text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Metric
                  </th>
                  {symbols.map((sym) => (
                    <th
                      key={sym}
                      className="px-4 py-2 text-right text-[11px] font-semibold uppercase tracking-wider"
                    >
                      {sym}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {metricDefs.map((def) => {
                  // Compute best/worst for highlight
                  const values: Array<{ sym: string; v: number | null }> = symbols.map((sym) => ({
                    sym,
                    v: dataMap[sym]?.processed
                      ? (def.value ? def.value(dataMap[sym]!.processed!.metrics) : null)
                      : null,
                  }));
                  const numericVals = values.filter((x) => x.v !== null) as Array<{ sym: string; v: number }>;
                  let bestSym: string | null = null;
                  let worstSym: string | null = null;
                  if (def.direction && numericVals.length >= 2) {
                    if (def.direction > 0) {
                      bestSym = numericVals.reduce((a, b) => (b.v > a.v ? b : a)).sym;
                      worstSym = numericVals.reduce((a, b) => (b.v < a.v ? b : a)).sym;
                    } else if (def.direction < 0) {
                      bestSym = numericVals.reduce((a, b) => (b.v < a.v ? b : a)).sym;
                      worstSym = numericVals.reduce((a, b) => (b.v > a.v ? b : a)).sym;
                    }
                  }
                  return (
                    <tr key={def.label} className="border-b border-border/20">
                      <td
                        className="px-4 py-2 text-xs text-muted-foreground"
                        title={def.title}
                      >
                        <span
                          className={
                            def.title
                              ? 'cursor-help underline decoration-dotted underline-offset-2'
                              : undefined
                          }
                        >
                          {def.label}
                        </span>
                      </td>
                      {symbols.map((sym) => {
                        const d = dataMap[sym];
                        const formatted = d?.processed ? def.format(d.processed.metrics) : EMPTY;
                        const highlight =
                          bestSym === sym
                            ? 'text-emerald-400 font-semibold'
                            : worstSym === sym && bestSym !== worstSym
                              ? 'text-red-400'
                              : '';
                        return (
                          <td
                            key={sym}
                            className={`px-4 py-2 text-right text-sm tabular-nums ${highlight}`}
                          >
                            {!d ? <Skeleton className="ml-auto h-4 w-14" /> : formatted}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Factor Scores */}
      <Card className="border-border/30 bg-card/30">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Factor Scores</CardTitle>
          <p className="text-xs text-muted-foreground">
            0–100 percentiles within each stock&apos;s own sector, so scores from different sectors
            show standing among peers rather than a direct comparison.
          </p>
        </CardHeader>
        <CardContent className={`grid gap-3 ${gridColsClass}`}>
          {symbols.map((sym) => {
            const d = dataMap[sym];
            if (!d) return <Skeleton key={sym} className="h-40 w-full" />;
            const { processed, factors } = d;
            if (!processed)
              return (
                <p key={sym} className="text-xs text-muted-foreground">
                  —
                </p>
              );
            return (
              <div
                key={sym}
                className="space-y-1.5 rounded-lg border border-border/30 bg-card/40 p-3"
              >
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {sym}
                </p>
                <FactorScoreTile
                  label="Composite"
                  score={factors?.composite ?? null}
                  icon={BarChart3}
                  composite
                />
                {FACTOR_KEYS.map((key) => (
                  <FactorScoreTile
                    key={key}
                    label={FACTORS[key].label}
                    score={factors?.scores[key] ?? null}
                    icon={FACTOR_ICONS[key]}
                  />
                ))}
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* Rankings */}
      <Card className="border-border/30 bg-card/30">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            Rankings
            {rankingsLoading && (
              <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className={`grid gap-4 ${gridColsClass}`}>
          {symbols.map((sym) => {
            const d = dataMap[sym];
            const ranks = rankings[sym];
            if (!d)
              return <Skeleton key={sym} className="h-40 w-full" />;
            if (!ranks || Object.keys(ranks).length === 0)
              return (
                <div
                  key={sym}
                  className="rounded-lg border border-border/30 bg-card/40 p-3 text-[11px] text-muted-foreground"
                >
                  <p className="mb-2 font-semibold uppercase tracking-wider">{sym}</p>
                  {rankingsLoading ? 'Loading rankings…' : 'Not enough data to rank'}
                </div>
              );
            const categories = getRankingCategories(ranks);
            return (
              <div
                key={sym}
                className="rounded-lg border border-border/30 bg-card/40 p-3"
              >
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {sym}
                </p>
                <div className="table-scroll">
                  <table className="w-full text-[11px]">
                    <thead>
                      <tr className="border-b border-border/30">
                        <th className="pb-1 text-left font-medium text-muted-foreground">
                          Preset
                        </th>
                        {categories.map((c) => (
                          <th
                            key={c}
                            className="pb-1 text-center font-medium text-muted-foreground"
                          >
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {RANKING_PRESETS.map((preset) => (
                        <tr key={preset} className="border-b border-border/20">
                          <td className="py-1 font-medium">{preset}</td>
                          {categories.map((cat) => (
                            <td
                              key={cat}
                              className="py-1 text-center tabular-nums"
                            >
                              {ranks[`${preset}_${cat}`] ?? EMPTY}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}
