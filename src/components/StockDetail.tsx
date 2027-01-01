'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  TrendingUp,
  TrendingDown,
  RefreshCw,
  Loader2,
  AlertTriangle,
  BarChart3,
  ArrowUpRight,
  ArrowDownRight,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Skeleton } from '@/components/ui/skeleton';
import { NEGATIVE_FLAGS } from '@/lib/processor';
import { computeRankings, getRankingCategories, RANKING_PRESETS } from '@/lib/rankings';
import { EMPTY, formatLarge, formatMoney, formatNumber, formatPercent } from '@/lib/format';
import { DataFreshness } from '@/components/DataFreshness';
import { DataHealthPanel } from '@/components/DataHealthPanel';
import { FactorPanel } from '@/components/FactorPanel';
import { FundamentalsCharts } from '@/components/FundamentalsCharts';
import { ThesisCard } from '@/components/ThesisCard';
import { PinButton } from '@/components/WatchlistSidebar';
import { buildStockDataHealth } from '@/lib/data-health';
import type {
  ProcessedResult,
  PriceHistoryPoint,
  Rankings,
  StockFetchResponse,
  StockFundamentals,
  StockFundamentalsResponse,
} from '@/types';
import { toast } from 'sonner';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';

const TIME_RANGES = ['1D', '1W', '1M', '3M', '6M', '1Y', '5Y', 'Max'] as const;
type TimeRange = typeof TIME_RANGES[number];
const INTRADAY_RANGES = new Set<TimeRange>(['1D', '1W']);

/** Ranges that can be cut from the 1Y daily history already on the page. */
const DAILY_RANGE_MONTHS: Partial<Record<TimeRange, number>> = { '1M': 1, '3M': 3, '6M': 6, '1Y': 12 };

function trimToMonths(data: PriceHistoryPoint[], months: number): PriceHistoryPoint[] {
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - months);
  return data.filter((d) => new Date(d.date) >= cutoff);
}

function formatRangeLabel(range: TimeRange, iso: string): string {
  const d = new Date(iso);
  if (INTRADAY_RANGES.has(range)) {
    if (range === '1D') {
      return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    }
    return d.toLocaleDateString('en-US', { weekday: 'short', hour: 'numeric' });
  }
  // Daily closes are date-only (UTC midnight), so format in UTC to keep the day.
  if (range === '5Y' || range === 'Max') {
    return d.toLocaleDateString('en-US', { year: '2-digit', month: 'short', timeZone: 'UTC' });
  }
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function formatTooltipLabel(range: TimeRange, iso: string): string {
  const d = new Date(iso);
  if (INTRADAY_RANGES.has(range)) {
    return d.toLocaleString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }
  return d.toLocaleDateString('en-US', { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function PriceChart({ data, range }: { data: PriceHistoryPoint[]; range: TimeRange }) {
  if (!data || data.length === 0) {
    return <div className="flex h-[380px] items-center justify-center text-muted-foreground">No price data available</div>;
  }
  const isPositive = data[data.length - 1].close >= data[0].close;
  const color = isPositive ? '#1fd1a8' : '#f4703f';

  return (
    <ResponsiveContainer width="100%" height={380}>
      <AreaChart data={data} margin={{ top: 5, right: 5, bottom: 5, left: 5 }}>
        <defs>
          <linearGradient id="chartGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={color} stopOpacity={0.2} />
            <stop offset="95%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" opacity={0.2} />
        <XAxis
          dataKey="date"
          tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
          tickFormatter={(v) => formatRangeLabel(range, v)}
          interval="preserveStartEnd"
          minTickGap={60}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
          tickFormatter={(v) => `$${v}`}
          domain={['auto', 'auto']}
          width={55}
          axisLine={false}
          tickLine={false}
        />
        <Tooltip
          contentStyle={{
            background: 'hsl(var(--card))',
            border: '1px solid hsl(var(--border))',
            borderRadius: '8px',
            fontSize: '12px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
          }}
          formatter={(val) => [`$${Number(val).toFixed(2)}`, 'Price']}
          labelFormatter={(l) => formatTooltipLabel(range, l)}
        />
        <Area
          type="monotone"
          dataKey="close"
          stroke={color}
          fillOpacity={1}
          fill="url(#chartGradient)"
          strokeWidth={2}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

function StatCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-border/30 bg-card/30 p-3 text-center">
      <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-bold tabular-nums text-foreground">{value}</p>
      {sub && <p className="text-[10px] text-muted-foreground">{sub}</p>}
    </div>
  );
}

function MetricRow({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div
      className="flex items-center justify-between py-2 border-b border-border/20 last:border-0"
      title={title}
    >
      <span
        className={`text-xs text-muted-foreground ${
          title ? 'cursor-help underline decoration-dotted underline-offset-2' : ''
        }`}
      >
        {label}
      </span>
      <span className="text-xs font-medium tabular-nums">{value}</span>
    </div>
  );
}

function RankingsGrid({ rankings }: { rankings: Rankings }) {
  const categories = getRankingCategories(rankings);

  return (
    <div className="table-scroll">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-border/30">
            <th className="pb-2 text-left font-medium text-muted-foreground">Preset</th>
            {categories.map((c) => (
              <th key={c} className="pb-2 text-center font-medium text-muted-foreground">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {RANKING_PRESETS.map((preset) => (
            <tr key={preset} className="border-b border-border/20">
              <td className="py-2 font-medium">{preset}</td>
              {categories.map((cat) => (
                <td key={cat} className="py-2 text-center tabular-nums">
                  {rankings[`${preset}_${cat}`] ?? EMPTY}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

async function fetchStock(symbol: string, refresh = false): Promise<StockFetchResponse> {
  const params = new URLSearchParams({ ticker: symbol });
  if (refresh) params.set('refresh', 'true');
  const res = await fetch(`/api/stocks/fetch?${params}`);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? `Request failed (${res.status})`);
  }
  return res.json();
}

async function fetchHistory(symbol: string, range: TimeRange): Promise<PriceHistoryPoint[]> {
  const res = await fetch(`/api/stocks/history?${new URLSearchParams({ ticker: symbol, range })}`);
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return (await res.json()).history ?? [];
}

async function fetchFundamentals(symbol: string): Promise<StockFundamentals | null> {
  const res = await fetch(`/api/stocks/fundamentals?${new URLSearchParams({ ticker: symbol })}`);
  if (!res.ok) return null;
  const body: StockFundamentalsResponse = await res.json();
  return body.fundamentals ?? null;
}

interface StockDetailProps {
  symbol: string;
  onBack?: () => void;
}

/** Render with `key={symbol}` so state resets when navigating between tickers. */
export default function StockDetail({ symbol, onBack }: StockDetailProps) {
  const [data, setData] = useState<StockFetchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [universe, setUniverse] = useState<ProcessedResult[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [timeRange, setTimeRange] = useState<TimeRange>('1Y');
  const [rangeHistory, setRangeHistory] = useState<Partial<Record<TimeRange, PriceHistoryPoint[]>>>({});
  const [fundamentals, setFundamentals] = useState<StockFundamentals | null>(null);
  const [fundamentalsLoading, setFundamentalsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('overview');

  useEffect(() => {
    let cancelled = false;
    fetchStock(symbol)
      .then((res) => { if (!cancelled) setData(res); })
      .catch((err: Error) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [symbol]);

  useEffect(() => {
    let cancelled = false;
    fetchFundamentals(symbol)
      .catch(() => null)
      .then((res) => {
        if (!cancelled) {
          setFundamentals(res);
          setFundamentalsLoading(false);
        }
      });
    return () => { cancelled = true; };
  }, [symbol]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      const [res, nextFundamentals] = await Promise.all([
        fetchStock(symbol, true),
        fetchFundamentals(symbol).catch(() => fundamentals),
      ]);
      setData(res);
      setFundamentals(nextFundamentals);
      setRangeHistory({});
      if (res.cooldown) toast.info('Already up to date — refreshed within the last 15 minutes.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Refresh failed');
    } finally {
      setRefreshing(false);
    }
  };

  // Load every screened stock to rank this one against.
  useEffect(() => {
    if (!data) return;
    let cancelled = false;
    fetch('/api/stocks/process?preset=Overall')
      .then(async (res) => (res.ok ? (await res.json()).results : []))
      .catch(() => [])
      .then((results: ProcessedResult[]) => { if (!cancelled) setUniverse(results); });
    return () => { cancelled = true; };
  }, [data]);

  const rankings = useMemo(
    () => (data && universe ? computeRankings(data.processed, universe) : null),
    [data, universe]
  );

  const dataHealth = useMemo(
    () => (data ? buildStockDataHealth(data.processed.metrics, fundamentals) : null),
    [data, fundamentals]
  );

  // 1M–1Y are cut from the 1Y history that came with the stock. Everything else
  // is fetched the first time it is selected.
  const months = DAILY_RANGE_MONTHS[timeRange];
  const chartData = months && data && data.history.length > 0
    ? trimToMonths(data.history, months)
    : rangeHistory[timeRange];
  const needsHistory = data !== null && chartData === undefined;

  useEffect(() => {
    if (!needsHistory) return;
    let cancelled = false;
    fetchHistory(symbol, timeRange)
      .catch(() => [])
      .then((history) => {
        if (!cancelled) setRangeHistory((prev) => ({ ...prev, [timeRange]: history }));
      });
    return () => { cancelled = true; };
  }, [symbol, timeRange, needsHistory]);

  if (!data && !error) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-96 w-full" />
        <div className="grid gap-4 grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-16" />)}
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex flex-col items-center justify-center py-20">
        <p className="text-lg text-muted-foreground">Could not load data for {symbol}</p>
        <p className="mt-1 text-sm text-muted-foreground/70">{error}</p>
        {onBack && (
          <Button variant="outline" className="mt-4" onClick={onBack}>Go Back</Button>
        )}
      </div>
    );
  }

  const { processed } = data;
  const m = processed.metrics;
  const price = m['Current Price'];
  const high52 = m['52W High'];
  const low52 = m['52W Low'];
  const target = m['Target Price'];
  const rangePct = price !== null && high52 !== null && low52 !== null && high52 > low52
    ? ((price - low52) / (high52 - low52)) * 100
    : null;
  const pctFromHigh = price !== null && high52 !== null && high52 > 0
    ? ((price - high52) / high52) * 100
    : null;
  const upside = target !== null && price !== null && price > 0
    ? ((target - price) / price) * 100
    : null;

  return (
    <div className="space-y-6">
      {/* Sticky Header */}
      <div className="sticky top-14 z-40 -mx-4 px-4 py-3 bg-background/90 backdrop-blur-xl border-b border-border/30 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-2xl font-bold tracking-tight">{m.Ticker}</h1>
                <span className="text-lg text-muted-foreground font-medium truncate max-w-[250px]">{m['Company Name'] ?? EMPTY}</span>
              </div>
              <div className="flex items-center gap-2 mt-1 flex-wrap">
                <span className="text-2xl font-bold tabular-nums">{formatMoney(price)}</span>
                {pctFromHigh !== null && (
                  <span className={`flex items-center text-sm font-semibold ${pctFromHigh >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                    {pctFromHigh >= 0 ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownRight className="h-4 w-4" />}
                    {Math.abs(pctFromHigh).toFixed(2)}% {pctFromHigh >= 0 ? 'above' : 'below'} 52w high
                  </span>
                )}
              </div>
              <div className="mt-1.5">
                <DataFreshness timestamp={m.fetch_timestamp} stale={data.stale} />
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant="secondary" className="text-xs">{processed.cap_category}</Badge>
            {m.Sector && <Badge variant="outline" className="text-xs">{m.Sector}</Badge>}
            {m.Industry && <Badge variant="outline" className="text-xs opacity-70">{m.Industry}</Badge>}
            <span className="text-xs text-muted-foreground">MC: {formatLarge(m['Market Cap'])}</span>
            <PinButton symbol={m.Ticker} size="sm" />
            <Button variant="outline" size="sm" onClick={refresh} disabled={refreshing}>
              {refreshing ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1 h-3 w-3" />}
              Refresh
            </Button>
          </div>
        </div>
      </div>

      {/* Price Chart */}
      <Card className="border-border/30 bg-card/30">
        <CardContent className="p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-muted-foreground flex items-center gap-2">
              Price History
              {needsHistory && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
            </h2>
            <div className="flex flex-wrap gap-1">
              {TIME_RANGES.map((r) => (
                <button
                  key={r}
                  onClick={() => setTimeRange(r)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    timeRange === r
                      ? 'bg-primary/15 text-primary'
                      : 'text-muted-foreground hover:text-foreground hover:bg-accent'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>
          {chartData
            ? <PriceChart data={chartData} range={timeRange} />
            : <Skeleton className="h-[380px] w-full" />}
        </CardContent>
      </Card>

      {/* Key Stats Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 xl:grid-cols-10 gap-2">
        <StatCard label="Price" value={formatMoney(price)} />
        <StatCard label="Volume" value={formatLarge(m['Average Volume'])} />
        <StatCard label="52w High" value={formatMoney(high52)} />
        <StatCard label="52w Low" value={formatMoney(low52)} />
        <StatCard label="P/E" value={formatNumber(m['P/E'], 1)} />
        <StatCard label="Fwd P/E" value={formatNumber(m['Forward P/E'], 1)} />
        <StatCard label="PEG" value={formatNumber(m.PEG)} />
        <StatCard label="Div Yield" value={formatPercent(m['Dividend Yield'])} />
        <StatCard label="Beta" value={formatNumber(m.Beta)} />
        <StatCard label="EV" value={formatLarge(m.EV)} />
      </div>

      {/* Two-Column Layout */}
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        {/* Left Column - Tabs */}
        <div className="min-w-0">
          <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
            <TabsList className="w-full justify-start flex-wrap h-auto gap-1 bg-transparent p-0 border-b border-border/30 rounded-none">
              <TabsTrigger value="overview" className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent">Overview</TabsTrigger>
              <TabsTrigger value="ratios" className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent">Ratios</TabsTrigger>
              <TabsTrigger value="growth" className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent">Growth & Momentum</TabsTrigger>
              <TabsTrigger value="flags" className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent">Flags</TabsTrigger>
              <TabsTrigger value="rankings" className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent">Rankings</TabsTrigger>
              <TabsTrigger value="health" className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent">
                Data Health
                {dataHealth && (
                  <span className="ml-1.5 rounded bg-secondary px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                    {dataHealth.available}/{dataHealth.total}
                  </span>
                )}
              </TabsTrigger>
            </TabsList>

            {/* Overview Tab */}
            <TabsContent value="overview" className="mt-4 space-y-4">
              <Card className="border-border/30 bg-card/30">
                <CardContent className="p-4">
                  <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
                    <span>{formatMoney(low52)}</span>
                    <span>52-Week Range</span>
                    <span>{formatMoney(high52)}</span>
                  </div>
                  <div className="h-2 rounded-full bg-secondary">
                    {rangePct !== null && (
                      <div
                        className="relative h-full rounded-full bg-gradient-to-r from-red-500 via-amber-500 to-emerald-500"
                        style={{ width: `${Math.max(2, Math.min(98, rangePct))}%` }}
                      >
                        <div className="absolute -right-1 -top-0.5 h-3 w-3 rounded-full border-2 border-background bg-white" />
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>

              <Card className="border-border/30 bg-card/30">
                <CardContent className="p-4">
                  <h3 className="text-sm font-semibold mb-2">Analyst Summary</h3>
                  <div className="grid grid-cols-3 gap-4 text-center">
                    <div>
                      <p className="text-xs text-muted-foreground">Rating</p>
                      <p className="text-sm font-bold">{m['Analyst Rating']?.replace(/_/g, ' ').toUpperCase() ?? EMPTY}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Sentiment</p>
                      <p className={`text-sm font-bold ${m.Sentiment === 'Bullish' ? 'text-emerald-400' : m.Sentiment === 'Bearish' ? 'text-red-400' : ''}`}>
                        {m.Sentiment ?? EMPTY}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Target Price</p>
                      <p className="text-sm font-bold tabular-nums">
                        {formatMoney(target)}
                      </p>
                      {upside !== null && (
                        <p className={`text-[10px] ${upside >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                          {Math.abs(upside).toFixed(1)}% {upside >= 0 ? 'upside' : 'downside'}
                        </p>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>

              <ThesisCard symbol={m.Ticker} currentPrice={price} />

              <FactorPanel factors={data.factors} metrics={m} />

              <FundamentalsCharts
                fundamentals={fundamentals}
                loading={fundamentalsLoading}
              />
            </TabsContent>

            {/* Ratios Tab */}
            <TabsContent value="ratios" className="mt-4">
              <div className="grid gap-4 md:grid-cols-2">
                <Card className="border-border/30 bg-card/30">
                  <CardHeader className="pb-2"><CardTitle className="text-sm">Valuation</CardTitle></CardHeader>
                  <CardContent>
                    <MetricRow label="P/E Ratio" value={formatNumber(m['P/E'])} />
                    <MetricRow label="Forward P/E" value={formatNumber(m['Forward P/E'])} />
                    <MetricRow label="P/B Ratio" value={formatNumber(m['P/B'])} />
                    <MetricRow label="PEG Ratio" value={formatNumber(m.PEG)} />
                    <MetricRow label="P/FCF" value={formatNumber(m['P/FCF'])} />
                    <MetricRow label="EV" value={formatLarge(m.EV)} />
                    <MetricRow label="Market Cap" value={formatLarge(m['Market Cap'])} />
                  </CardContent>
                </Card>
                <Card className="border-border/30 bg-card/30">
                  <CardHeader className="pb-2"><CardTitle className="text-sm">Profitability</CardTitle></CardHeader>
                  <CardContent>
                    <MetricRow label="ROE" value={formatPercent(m.ROE)} />
                    <MetricRow label="Gross Margin" value={formatPercent(m['Gross Margin'])} />
                    <MetricRow label="Net Profit Margin" value={formatPercent(m['Net Profit Margin'])} />
                    <MetricRow label="FCF/EV" value={formatPercent(m['FCF % EV TTM'])} />
                    <MetricRow label="EBITDA/EV" value={formatPercent(m['EBITDA % EV TTM'])} />
                  </CardContent>
                </Card>
                <Card className="border-border/30 bg-card/30">
                  <CardHeader className="pb-2"><CardTitle className="text-sm">Balance Sheet</CardTitle></CardHeader>
                  <CardContent>
                    <MetricRow label="D/E Ratio" value={formatNumber(m['D/E'])} />
                    <MetricRow label="Total Cash" value={formatLarge(m['Total Cash'])} />
                    <MetricRow label="Total Debt" value={formatLarge(m['Total Debt'])} />
                    <MetricRow label="FCF" value={formatLarge(m['FCF Actual'])} />
                    <MetricRow label="EBITDA" value={formatLarge(m['EBITDA Actual'])} />
                  </CardContent>
                </Card>
                <Card className="border-border/30 bg-card/30">
                  <CardHeader className="pb-2"><CardTitle className="text-sm">Liquidity & Leverage</CardTitle></CardHeader>
                  <CardContent>
                    <MetricRow label="D/E" value={formatNumber(m['D/E'])} />
                    <MetricRow label="FCF % EV" value={formatPercent(m['FCF % EV TTM'])} />
                    <MetricRow label="EBITDA % EV" value={formatPercent(m['EBITDA % EV TTM'])} />
                    <MetricRow label="Beta" value={formatNumber(m.Beta)} />
                  </CardContent>
                </Card>
              </div>
            </TabsContent>

            {/* Growth & Momentum Tab */}
            <TabsContent value="growth" className="mt-4">
              <div className="grid gap-4 md:grid-cols-2">
                <Card className="border-border/30 bg-card/30">
                  <CardHeader className="pb-2"><CardTitle className="text-sm">Growth Rates</CardTitle></CardHeader>
                  <CardContent>
                    <MetricRow
                      label="Revenue Growth (Q YoY)"
                      value={formatPercent(m['Revenue Growth'])}
                      title="Latest quarter vs. same quarter last year"
                    />
                    <MetricRow label="Earnings Growth" value={formatPercent(m['Earnings Growth'])} />
                    <MetricRow label="PEG Ratio" value={formatNumber(m.PEG)} />
                    <MetricRow label="Forward P/E" value={formatNumber(m['Forward P/E'])} />
                  </CardContent>
                </Card>
                <Card className="border-border/30 bg-card/30">
                  <CardHeader className="pb-2"><CardTitle className="text-sm">Momentum & Technical</CardTitle></CardHeader>
                  <CardContent>
                    <MetricRow label="RSI" value={formatNumber(m.RSI)} />
                    <MetricRow label="Beta" value={formatNumber(m.Beta)} />
                    <MetricRow label="52W High" value={formatMoney(m['52W High'])} />
                    <MetricRow label="52W Low" value={formatMoney(m['52W Low'])} />
                    <MetricRow label="% from 52W High" value={formatPercent(pctFromHigh, 1)} />
                    <MetricRow label="Avg Volume" value={formatLarge(m['Average Volume'])} />
                    <MetricRow label="Dividend Yield" value={formatPercent(m['Dividend Yield'])} />
                  </CardContent>
                </Card>
              </div>
            </TabsContent>

            {/* Flags Tab */}
            <TabsContent value="flags" className="mt-4 space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <Card className="border-border/30 bg-card/30">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <TrendingUp className="h-4 w-4 text-emerald-400" /> Positives
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="space-y-2">
                      {processed.positives.map((p, i) => (
                        <li key={i} className="flex items-start gap-2 text-xs">
                          <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                          {p}
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
                <Card className="border-border/30 bg-card/30">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <TrendingDown className="h-4 w-4 text-red-400" /> Risks
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-xs text-muted-foreground">{processed.risks}</p>
                  </CardContent>
                </Card>
              </div>

              {processed.flags.length > 0 && (
                <Card className="border-border/30 bg-card/30">
                  <CardHeader className="pb-2"><CardTitle className="text-sm">Active Flags</CardTitle></CardHeader>
                  <CardContent>
                    <div className="flex flex-wrap gap-2">
                      {processed.flags.map((flag) => (
                        <Badge
                          key={flag}
                          variant={NEGATIVE_FLAGS.has(flag) ? 'destructive' : 'success'}
                          className="text-xs"
                        >
                          {flag}
                        </Badge>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              )}
            </TabsContent>

            {/* Rankings Tab */}
            <TabsContent value="rankings" className="mt-4">
              <Card className="border-border/30 bg-card/30">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Rankings by Preset Strategy</CardTitle>
                </CardHeader>
                <CardContent>
                  {!rankings ? (
                    <div className="space-y-2">
                      {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}
                    </div>
                  ) : Object.keys(rankings).length > 0 ? (
                    <RankingsGrid rankings={rankings} />
                  ) : (
                    <p className="text-xs text-muted-foreground">No ranking data available. Add more stocks to see rankings.</p>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            {/* Data Health Tab */}
            <TabsContent value="health" className="mt-4">
              {dataHealth && (
                <DataHealthPanel
                  health={dataHealth}
                  loading={fundamentalsLoading}
                />
              )}
            </TabsContent>
          </Tabs>
        </div>

        {/* Right Sidebar */}
        <div className="space-y-4">
          {/* Pin to Watchlist */}
          <Card className="border-border/30 bg-card/30">
            <CardContent className="p-4">
              <PinButton symbol={m.Ticker} size="sm" />
              <p className="text-[10px] text-muted-foreground mt-2">
                Pin to track in your watchlist &amp; daily digest
              </p>
            </CardContent>
          </Card>

          {/* Quick Risk Metrics */}
          <Card className="border-border/30 bg-card/30">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-400" /> Risk Metrics
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              <MetricRow label="Beta" value={formatNumber(m.Beta)} />
              <MetricRow label="D/E Ratio" value={formatNumber(m['D/E'])} />
              <MetricRow label="RSI" value={formatNumber(m.RSI)} />
              <MetricRow label="% from 52w High" value={formatPercent(pctFromHigh, 1)} />
              <MetricRow label="Dividend Yield" value={formatPercent(m['Dividend Yield'])} />
            </CardContent>
          </Card>

          {/* Preset score: threshold-based, separate from the sector-relative factor scores */}
          <Card className="border-border/30 bg-card/30">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-primary" /> Overall Preset Score
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">Metrics Used</span>
                  <span className="font-medium tabular-nums">
                    {processed.data_coverage.available}/{processed.data_coverage.total} metrics
                  </span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">Base Score</span>
                  <span className="font-medium tabular-nums">{processed.base_score.toFixed(1)}</span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">Threshold Bonus</span>
                  <span className="font-medium tabular-nums text-primary">
                    +{Object.values(processed.factor_boosts).reduce((a, b) => a + b, 0)}
                  </span>
                </div>
                <div className="border-t border-border/30 pt-2 flex justify-between text-sm">
                  <span className="font-semibold">Preset Score</span>
                  <span className="font-bold tabular-nums text-primary">{processed.final_score.toFixed(1)}</span>
                </div>
                <p className="text-[10px] text-muted-foreground">
                  Uses the same thresholds for every sector and drives the Rankings tab. It is
                  separate from the sector-relative factor scores and can exceed 100.
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Data Health Sidebar Summary */}
          {dataHealth && (
            <Card className="border-border/30 bg-card/30">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <ShieldCheck className="h-4 w-4 text-primary" /> Data Health
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Coverage</span>
                  <span className="font-semibold tabular-nums">
                    {dataHealth.available}/{dataHealth.total} metrics
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-secondary">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{
                      width: `${Math.round((dataHealth.available / dataHealth.total) * 100)}%`,
                    }}
                  />
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Source</span>
                  <span className="text-foreground">
                    {fundamentalsLoading ? 'Loading…' : 'Yahoo Finance'}
                  </span>
                </div>
                {(dataHealth.staleCount > 0 || dataHealth.differsCount > 0) && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {dataHealth.staleCount > 0 && (
                      <Badge variant="warning" className="text-[10px] font-normal">
                        {dataHealth.staleCount} stale
                      </Badge>
                    )}
                    {dataHealth.differsCount > 0 && (
                      <Badge variant="warning" className="text-[10px] font-normal">
                        {dataHealth.differsCount} differs
                      </Badge>
                    )}
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 flex-1 text-xs"
                    onClick={() => setActiveTab('health')}
                  >
                    Inspect metrics
                  </Button>
                  <Link
                    href="/data-health"
                    className="text-[11px] text-primary hover:underline"
                  >
                    All stocks
                  </Link>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Active Flags Sidebar */}
          {processed.flags.length > 0 && (
            <Card className="border-border/30 bg-card/30">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Flags</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-1.5">
                  {processed.flags.map((flag) => (
                    <Badge
                      key={flag}
                      variant={NEGATIVE_FLAGS.has(flag) ? 'destructive' : 'success'}
                      className="text-[10px]"
                    >
                      {flag}
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
