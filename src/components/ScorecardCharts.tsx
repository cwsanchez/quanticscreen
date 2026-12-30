'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EMPTY, formatIsoDate } from '@/lib/format';
import type { IndexedGrowthPoint, ScorecardHorizonSummary } from '@/types';

function formatSignedPct(value: number | null, digits = 2): string {
  if (value === null || !Number.isFinite(value)) return EMPTY;
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(digits)}%`;
}

function formatShortDate(iso: string): string {
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

interface GrowthTooltipProps {
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number | null;
    color?: string;
    payload?: IndexedGrowthPoint;
  }>;
  portfolioLabel: string;
}

function GrowthTooltip({ active, payload, portfolioLabel }: GrowthTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  const portRet = point.portfolio !== null ? point.portfolio - 100 : null;
  const spyRet = point.spy !== null ? point.spy - 100 : null;
  const excess =
    portRet !== null && spyRet !== null ? portRet - spyRet : null;

  return (
    <div className="rounded-lg border border-border bg-card p-2.5 text-xs shadow-lg">
      <div className="font-semibold text-foreground">
        {formatIsoDate(point.date)}
      </div>
      <div className="mt-1.5 space-y-1 tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
            {portfolioLabel}
          </span>
          <span className="font-medium text-foreground">
            {point.portfolio !== null
              ? `${point.portfolio.toFixed(1)} (${formatSignedPct(portRet, 1)})`
              : EMPTY}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span className="inline-block h-2 w-2 rounded-full bg-slate-400" />
            SPY
          </span>
          <span className="font-medium text-foreground">
            {point.spy !== null
              ? `${point.spy.toFixed(1)} (${formatSignedPct(spyRet, 1)})`
              : EMPTY}
          </span>
        </div>
        {excess !== null && (
          <div className="flex items-center justify-between gap-4 border-t border-border/40 pt-1">
            <span className="text-muted-foreground">Excess</span>
            <span
              className={`font-semibold ${
                excess > 0
                  ? 'text-emerald-400'
                  : excess < 0
                    ? 'text-red-400'
                    : 'text-muted-foreground'
              }`}
            >
              {excess > 0 ? '+' : ''}
              {excess.toFixed(1)} pp
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

interface HorizonTooltipProps {
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number | null;
    color?: string;
    payload?: ScorecardHorizonSummary;
  }>;
  portfolioLabel: string;
}

function HorizonTooltip({ active, payload, portfolioLabel }: HorizonTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;

  return (
    <div className="rounded-lg border border-border bg-card p-2.5 text-xs shadow-lg">
      <div className="font-semibold text-foreground">{row.horizon} Price Return</div>
      <div className="mt-1.5 space-y-1 tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
            {portfolioLabel}
          </span>
          <span className="font-medium text-foreground">
            {formatSignedPct(row.topDecileReturn)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span className="inline-block h-2 w-2 rounded-full bg-slate-400" />
            SPY
          </span>
          <span className="font-medium text-foreground">
            {formatSignedPct(row.spyReturn)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4 border-t border-border/40 pt-1">
          <span className="text-muted-foreground">Excess</span>
          <span
            className={`font-semibold ${
              (row.excessReturn ?? 0) > 0
                ? 'text-emerald-400'
                : (row.excessReturn ?? 0) < 0
                  ? 'text-red-400'
                  : 'text-muted-foreground'
            }`}
          >
            {row.excessReturn !== null
              ? `${row.excessReturn > 0 ? '+' : ''}${row.excessReturn.toFixed(2)} pp`
              : EMPTY}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4 text-[11px] text-muted-foreground">
          <span>Coverage</span>
          <span>
            {row.coveredCount}/{row.totalCount}
          </span>
        </div>
      </div>
    </div>
  );
}

interface ScorecardChartsProps {
  portfolioLabel: string;
  growthSeries: IndexedGrowthPoint[];
  horizonSummary: ScorecardHorizonSummary[];
}

export function ScorecardCharts({
  portfolioLabel,
  growthSeries,
  horizonSummary,
}: ScorecardChartsProps) {
  const hasGrowth = growthSeries.some((p) => p.portfolio !== null || p.spy !== null);
  const hasHorizons = horizonSummary.some(
    (h) => h.topDecileReturn !== null || h.spyReturn !== null
  );

  if (!hasGrowth && !hasHorizons) {
    return (
      <Card className="border-border/30 bg-card/30">
        <CardContent className="py-10 text-center text-xs text-muted-foreground">
          Price history is currently unavailable to render comparison charts.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* 1Y Indexed Growth Curve (Base = 100) */}
      <Card className="border-border/30 bg-card/30">
        <CardHeader className="pb-2">
          <div className="flex items-baseline justify-between gap-2">
            <CardTitle className="text-sm">1Y Indexed Growth (Base = 100)</CardTitle>
            <span className="text-[11px] text-muted-foreground">
              Equal-weight vs SPY
            </span>
          </div>
        </CardHeader>
        <CardContent>
          {hasGrowth ? (
            <div className="h-[250px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={growthSeries}
                  margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="hsl(var(--border))"
                    opacity={0.2}
                    vertical={false}
                  />
                  <XAxis
                    dataKey="date"
                    tickFormatter={formatShortDate}
                    minTickGap={36}
                    tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    domain={['auto', 'auto']}
                    tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                    tickFormatter={(v: number) => `${Math.round(v)}`}
                    width={42}
                    axisLine={false}
                    tickLine={false}
                  />
                  <ReferenceLine
                    y={100}
                    stroke="hsl(var(--border))"
                    strokeDasharray="3 3"
                    opacity={0.6}
                  />
                  <Tooltip
                    content={<GrowthTooltip portfolioLabel={portfolioLabel} />}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }}
                    iconType="line"
                  />
                  <Line
                    type="monotone"
                    dataKey="portfolio"
                    name={portfolioLabel}
                    stroke="#10b981"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                  />
                  <Line
                    type="monotone"
                    dataKey="spy"
                    name="SPY"
                    stroke="#94a3b8"
                    strokeWidth={1.75}
                    strokeDasharray="4 3"
                    dot={false}
                    connectNulls
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex h-[250px] items-center justify-center text-xs text-muted-foreground">
              Insufficient 1Y price history to plot indexed growth.
            </div>
          )}
        </CardContent>
      </Card>

      {/* Horizon Return Comparison Bar Chart */}
      <Card className="border-border/30 bg-card/30">
        <CardHeader className="pb-2">
          <div className="flex items-baseline justify-between gap-2">
            <CardTitle className="text-sm">Returns by Horizon</CardTitle>
            <span className="text-[11px] text-muted-foreground">
              Price return (%)
            </span>
          </div>
        </CardHeader>
        <CardContent>
          {hasHorizons ? (
            <div className="h-[250px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={horizonSummary}
                  margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="hsl(var(--border))"
                    opacity={0.2}
                    vertical={false}
                  />
                  <XAxis
                    dataKey="horizon"
                    tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                    tickFormatter={(v: number) => `${v}%`}
                    width={44}
                    axisLine={false}
                    tickLine={false}
                  />
                  <ReferenceLine y={0} stroke="hsl(var(--border))" opacity={0.6} />
                  <Tooltip
                    content={<HorizonTooltip portfolioLabel={portfolioLabel} />}
                    cursor={{ fill: 'hsl(var(--accent))', opacity: 0.25 }}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }}
                    iconType="circle"
                    iconSize={8}
                  />
                  <Bar
                    dataKey="topDecileReturn"
                    name={portfolioLabel}
                    fill="#10b981"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={32}
                  />
                  <Bar
                    dataKey="spyReturn"
                    name="SPY"
                    fill="#94a3b8"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={32}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex h-[250px] items-center justify-center text-xs text-muted-foreground">
              No horizon return data available yet.
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
