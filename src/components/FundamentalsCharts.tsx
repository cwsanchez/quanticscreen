'use client';

import { FileSpreadsheet } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  EMPTY,
  formatAxisCurrency,
  formatCurrencyLarge,
  formatIsoDate,
  formatMoney,
  formatNumber,
  formatPercent,
} from '@/lib/format';
import type { AnnualFundamentalsRow, StockFundamentals } from '@/types';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

interface FundamentalsChartsProps {
  fundamentals: StockFundamentals | null;
  loading: boolean;
}

interface ChartDatum {
  label: string;
  periodEnd: string | null;
  filed: string | null;
  isTtm: boolean;
  revenue: number | null;
  netIncome: number | null;
  dilutedEps: number | null;
  operatingCashFlow: number | null;
  freeCashFlow: number | null;
  stockholdersEquity: number | null;
  totalDebt: number | null;
  cash: number | null;
}

function buildChartSeries(fundamentals: StockFundamentals): {
  flowPoints: ChartDatum[];
  balancePoints: ChartDatum[];
  hasInterimTtm: boolean;
} {
  const recentAnnual: AnnualFundamentalsRow[] = fundamentals.annual.slice(-5);
  const lastFyEnd =
    recentAnnual.length > 0
      ? recentAnnual[recentAnnual.length - 1].periodEnd
      : null;

  const annualPoints: ChartDatum[] = recentAnnual.map((row) => ({
    label: row.label,
    periodEnd: row.periodEnd,
    filed:
      row.revenue.filed ??
      row.netIncome.filed ??
      row.operatingCashFlow.filed ??
      null,
    isTtm: false,
    revenue: row.revenue.value,
    netIncome: row.netIncome.value,
    dilutedEps: row.dilutedEps.value,
    operatingCashFlow: row.operatingCashFlow.value,
    freeCashFlow: row.freeCashFlow.value,
    stockholdersEquity: row.stockholdersEquity.value,
    totalDebt: row.totalDebt.value,
    cash: row.cash.value,
  }));

  const ttm = fundamentals.ttm;

  // Include a TTM bar for flow charts only if Yahoo's TTM is strictly newer than the last fiscal year.
  const flowTtmDates = [
    ttm.revenue.source === 'Yahoo Finance' ? ttm.revenue.asOf : null,
    ttm.netIncome.source === 'Yahoo Finance' ? ttm.netIncome.asOf : null,
    ttm.dilutedEps.source === 'Yahoo Finance' ? ttm.dilutedEps.asOf : null,
    ttm.operatingCashFlow.source === 'Yahoo Finance'
      ? ttm.operatingCashFlow.asOf
      : null,
  ].filter((d): d is string => Boolean(d));
  const latestFlowTtmEnd =
    flowTtmDates.length > 0
      ? flowTtmDates.reduce((a, b) => (b > a ? b : a))
      : null;

  const hasFlowTtm =
    latestFlowTtmEnd !== null &&
    (lastFyEnd === null || latestFlowTtmEnd > lastFyEnd);

  const flowPoints = [...annualPoints];
  if (hasFlowTtm) {
    flowPoints.push({
      label: 'TTM',
      periodEnd: latestFlowTtmEnd,
      filed:
        ttm.revenue.filed ??
        ttm.netIncome.filed ??
        ttm.operatingCashFlow.filed ??
        null,
      isTtm: true,
      revenue: ttm.revenue.source === 'Yahoo Finance' ? ttm.revenue.value : null,
      netIncome:
        ttm.netIncome.source === 'Yahoo Finance' ? ttm.netIncome.value : null,
      dilutedEps:
        ttm.dilutedEps.source === 'Yahoo Finance' ? ttm.dilutedEps.value : null,
      operatingCashFlow:
        ttm.operatingCashFlow.source === 'Yahoo Finance'
          ? ttm.operatingCashFlow.value
          : null,
      freeCashFlow:
        ttm.freeCashFlow.source === 'Yahoo Finance' ? ttm.freeCashFlow.value : null,
      stockholdersEquity: null,
      totalDebt: null,
      cash: null,
    });
  }

  // Balance sheet series: append "Latest" if the latest balance-sheet values are newer than the last FY.
  const balanceDates = [
    ttm.stockholdersEquity.source === 'Yahoo Finance'
      ? ttm.stockholdersEquity.asOf
      : null,
    ttm.totalDebt.source === 'Yahoo Finance' ? ttm.totalDebt.asOf : null,
    ttm.cash.source === 'Yahoo Finance' ? ttm.cash.asOf : null,
  ].filter((d): d is string => Boolean(d));
  const latestBalanceEnd =
    balanceDates.length > 0
      ? balanceDates.reduce((a, b) => (b > a ? b : a))
      : null;

  const hasLatestBalance =
    latestBalanceEnd !== null &&
    (lastFyEnd === null || latestBalanceEnd > lastFyEnd);

  const balancePoints = [...annualPoints];
  if (hasLatestBalance) {
    balancePoints.push({
      label: 'Latest',
      periodEnd: latestBalanceEnd,
      filed:
        ttm.stockholdersEquity.filed ??
        ttm.cash.filed ??
        ttm.totalDebt.filed ??
        null,
      isTtm: true,
      revenue: null,
      netIncome: null,
      dilutedEps: null,
      operatingCashFlow: null,
      freeCashFlow: null,
      stockholdersEquity:
        ttm.stockholdersEquity.source === 'Yahoo Finance'
          ? ttm.stockholdersEquity.value
          : null,
      totalDebt:
        ttm.totalDebt.source === 'Yahoo Finance' ? ttm.totalDebt.value : null,
      cash: ttm.cash.source === 'Yahoo Finance' ? ttm.cash.value : null,
    });
  }

  return {
    flowPoints,
    balancePoints,
    hasInterimTtm: hasFlowTtm || hasLatestBalance,
  };
}

interface TooltipPayloadItem {
  name?: string;
  value?: number | null;
  color?: string;
  payload?: ChartDatum;
}

function CustomTooltip({
  active,
  payload,
  formatter,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  formatter: (v: number) => string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const datum = payload[0]?.payload;
  if (!datum) return null;

  return (
    <div className="rounded-lg border border-border bg-card p-2.5 text-xs shadow-lg">
      <div className="font-semibold text-foreground">
        {datum.label}
        {datum.periodEnd && (
          <span className="ml-1.5 font-normal text-muted-foreground">
            · Ended {formatIsoDate(datum.periodEnd)}
          </span>
        )}
      </div>
      <div className="mt-1.5 space-y-1">
        {payload.map((entry) => (
          <div
            key={entry.name}
            className="flex items-center justify-between gap-4 tabular-nums"
          >
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <span
                className="inline-block h-2 w-2 rounded-full"
                style={{ backgroundColor: entry.color }}
              />
              {entry.name}
            </span>
            <span className="font-medium text-foreground">
              {typeof entry.value === 'number' && Number.isFinite(entry.value)
                ? formatter(entry.value)
                : EMPTY}
            </span>
          </div>
        ))}
      </div>
      {datum.filed && (
        <div className="mt-1.5 border-t border-border/40 pt-1 text-[10px] text-muted-foreground">
          Filed {formatIsoDate(datum.filed)}
        </div>
      )}
    </div>
  );
}

function MiniDerivedStat({
  label,
  value,
  title,
}: {
  label: string;
  value: string;
  title?: string;
}) {
  return (
    <div
      className="rounded-md border border-border/30 bg-background/40 px-2.5 py-2 text-center"
      title={title}
    >
      <p
        className={`text-[10px] uppercase tracking-wider text-muted-foreground ${
          title ? 'cursor-help underline decoration-dotted underline-offset-2' : ''
        }`}
      >
        {label}
      </p>
      <p className="mt-0.5 text-xs font-semibold tabular-nums text-foreground">
        {value}
      </p>
    </div>
  );
}

function ChartCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border/30 bg-background/30 p-3">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h4 className="text-xs font-semibold text-foreground">{title}</h4>
        {subtitle && (
          <span className="text-[10px] text-muted-foreground">{subtitle}</span>
        )}
      </div>
      {children}
    </div>
  );
}

function hasAnyValue(
  points: ChartDatum[],
  key: keyof Pick<
    ChartDatum,
    | 'revenue'
    | 'netIncome'
    | 'dilutedEps'
    | 'operatingCashFlow'
    | 'freeCashFlow'
    | 'stockholdersEquity'
    | 'totalDebt'
    | 'cash'
  >
): boolean {
  return points.some((p) => p[key] !== null);
}

export function FundamentalsCharts({
  fundamentals,
  loading,
}: FundamentalsChartsProps) {
  if (loading) {
    return (
      <Card className="border-border/30 bg-card/30">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <FileSpreadsheet className="h-4 w-4 text-primary" /> 5-Year Fundamentals
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-56 w-full" />
            ))}
          </div>
        </CardContent>
      </Card>
    );
  }

  if (
    !fundamentals ||
    fundamentals.annual.length === 0
  ) {
    return (
      <Card className="border-border/30 bg-card/30">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <FileSpreadsheet className="h-4 w-4 text-primary" /> 5-Year Fundamentals
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="rounded-lg border border-dashed border-border/50 bg-background/20 px-4 py-8 text-center">
            <p className="text-xs font-medium text-foreground">
              Yahoo Finance has no annual fundamentals for this ticker
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Annual statements aren&apos;t reported for ETFs, indices, or some
              foreign issuers. Missing values show as &quot;—&quot;.

            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  const { flowPoints, balancePoints, hasInterimTtm } =
    buildChartSeries(fundamentals);
  const ttm = fundamentals.ttm;

  const hasRevOrNi =
    hasAnyValue(flowPoints, 'revenue') || hasAnyValue(flowPoints, 'netIncome');
  const hasEps = hasAnyValue(flowPoints, 'dilutedEps');
  const hasOcf = hasAnyValue(flowPoints, 'operatingCashFlow');
  const hasFcf = hasAnyValue(flowPoints, 'freeCashFlow');
  const hasBalance =
    hasAnyValue(balancePoints, 'stockholdersEquity') ||
    hasAnyValue(balancePoints, 'totalDebt') ||
    hasAnyValue(balancePoints, 'cash');

  const sourceLabel = 'Source: Yahoo Finance';

  return (
    <Card className="border-border/30 bg-card/30">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <FileSpreadsheet className="h-4 w-4 text-primary" /> 5-Year Fundamentals
          </CardTitle>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant="secondary"
              className="text-[10px] font-normal text-muted-foreground"
            >
              {sourceLabel}
            </Badge>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Annual fiscal-year figures from Yahoo Finance
          {hasInterimTtm ? ', plus trailing twelve months (TTM).' : '.'}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Derived TTM Ratios & Quarterly Growth */}
        <div className="space-y-1.5">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            <MiniDerivedStat
              label="Rev Growth (Q YoY)"
              value={formatPercent(ttm.revenueGrowthYoY.value, 1)}
              title="Latest quarter vs. same quarter last year"
            />
            <MiniDerivedStat
              label="Net Margin (TTM)"
              value={formatPercent(ttm.netMargin.value, 1)}
            />
            <MiniDerivedStat
              label="FCF Margin (TTM)"
              value={formatPercent(ttm.fcfMargin.value, 1)}
            />
            <MiniDerivedStat
              label="ROE (TTM)"
              value={formatPercent(ttm.roe.value, 1)}
            />
            <MiniDerivedStat
              label="Debt / Equity"
              value={formatNumber(ttm.debtToEquity.value, 2)}
            />
          </div>
          <p className="text-[10px] text-muted-foreground">
            Rev Growth (Q YoY) compares the latest quarter vs. same quarter last year.
          </p>
        </div>

        {/* 2x2 Responsive Charts Grid */}
        <div className="grid gap-4 md:grid-cols-2">
          {/* Revenue & Net Income */}
          {hasRevOrNi && (
            <ChartCard title="Revenue & Net Income" subtitle="USD">
              <div className="h-[210px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={flowPoints}
                    margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="hsl(var(--border))"
                      opacity={0.2}
                      vertical={false}
                    />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                      tickFormatter={formatAxisCurrency}
                      width={52}
                      axisLine={false}
                      tickLine={false}
                    />
                    <ReferenceLine y={0} stroke="hsl(var(--border))" opacity={0.6} />
                    <Tooltip
                      content={
                        <CustomTooltip formatter={formatCurrencyLarge} />
                      }
                      cursor={{ fill: 'hsl(var(--accent))', opacity: 0.25 }}
                    />
                    <Legend
                      wrapperStyle={{ fontSize: '10px', paddingTop: '4px' }}
                      iconType="circle"
                      iconSize={8}
                    />
                    <Bar
                      dataKey="revenue"
                      name="Revenue"
                      fill="#4c9df5"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={28}
                    >
                      {flowPoints.map((entry) => (
                        <Cell
                          key={`rev-${entry.label}`}
                          fill="#4c9df5"
                          fillOpacity={entry.isTtm ? 0.65 : 1}
                        />
                      ))}
                    </Bar>
                    <Bar
                      dataKey="netIncome"
                      name="Net Income"
                      fill="#1fd1a8"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={28}
                    >
                      {flowPoints.map((entry) => (
                        <Cell
                          key={`ni-${entry.label}`}
                          fill={
                            (entry.netIncome ?? 0) < 0 ? '#f4703f' : '#1fd1a8'
                          }
                          fillOpacity={entry.isTtm ? 0.65 : 1}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>
          )}

          {/* Diluted EPS */}
          {hasEps && (
            <ChartCard title="Diluted EPS" subtitle="USD / share">
              <div className="h-[210px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={flowPoints}
                    margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="hsl(var(--border))"
                      opacity={0.2}
                      vertical={false}
                    />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                      tickFormatter={(v) =>
                        v < 0 ? `-$${Math.abs(v)}` : `$${v}`
                      }
                      width={48}
                      axisLine={false}
                      tickLine={false}
                    />
                    <ReferenceLine y={0} stroke="hsl(var(--border))" opacity={0.6} />
                    <Tooltip
                      content={
                        <CustomTooltip
                          formatter={(v) =>
                            v < 0 ? `-${formatMoney(Math.abs(v))}` : formatMoney(v)
                          }
                        />
                      }
                      cursor={{ fill: 'hsl(var(--accent))', opacity: 0.25 }}
                    />
                    <Legend
                      wrapperStyle={{ fontSize: '10px', paddingTop: '4px' }}
                      iconType="circle"
                      iconSize={8}
                    />
                    <Bar
                      dataKey="dilutedEps"
                      name="Diluted EPS"
                      fill="#1fd1a8"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={32}
                    >
                      {flowPoints.map((entry) => (
                        <Cell
                          key={`eps-${entry.label}`}
                          fill={
                            (entry.dilutedEps ?? 0) < 0 ? '#f4703f' : '#1fd1a8'
                          }
                          fillOpacity={entry.isTtm ? 0.65 : 1}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>
          )}

          {/* Cash Flow (OCF & FCF) */}
          {(hasOcf || hasFcf) && (
            <ChartCard
              title={hasFcf ? 'Operating & Free Cash Flow' : 'Operating Cash Flow'}
              subtitle="USD"
            >
              <div className="h-[210px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={flowPoints}
                    margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="hsl(var(--border))"
                      opacity={0.2}
                      vertical={false}
                    />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                      tickFormatter={formatAxisCurrency}
                      width={52}
                      axisLine={false}
                      tickLine={false}
                    />
                    <ReferenceLine y={0} stroke="hsl(var(--border))" opacity={0.6} />
                    <Tooltip
                      content={
                        <CustomTooltip formatter={formatCurrencyLarge} />
                      }
                      cursor={{ fill: 'hsl(var(--accent))', opacity: 0.25 }}
                    />
                    <Legend
                      wrapperStyle={{ fontSize: '10px', paddingTop: '4px' }}
                      iconType="circle"
                      iconSize={8}
                    />
                    {hasOcf && (
                      <Bar
                        dataKey="operatingCashFlow"
                        name="Operating CF"
                        fill="#e08ac0"
                        radius={[3, 3, 0, 0]}
                        maxBarSize={28}
                      >
                        {flowPoints.map((entry) => (
                          <Cell
                            key={`ocf-${entry.label}`}
                            fill="#e08ac0"
                            fillOpacity={entry.isTtm ? 0.65 : 1}
                          />
                        ))}
                      </Bar>
                    )}
                    {hasFcf && (
                      <Bar
                        dataKey="freeCashFlow"
                        name="Free Cash Flow"
                        fill="#56c7d6"
                        radius={[3, 3, 0, 0]}
                        maxBarSize={28}
                      >
                        {flowPoints.map((entry) => (
                          <Cell
                            key={`fcf-${entry.label}`}
                            fill={
                              (entry.freeCashFlow ?? 0) < 0
                                ? '#f4703f'
                                : '#56c7d6'
                            }
                            fillOpacity={entry.isTtm ? 0.65 : 1}
                          />
                        ))}
                      </Bar>
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>
          )}

          {/* Balance Sheet: Equity, Debt, Cash */}
          {hasBalance && (
            <ChartCard title="Equity, Total Debt & Cash" subtitle="Period-end USD">
              <div className="h-[210px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={balancePoints}
                    margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="hsl(var(--border))"
                      opacity={0.2}
                      vertical={false}
                    />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                      tickFormatter={formatAxisCurrency}
                      width={52}
                      axisLine={false}
                      tickLine={false}
                    />
                    <ReferenceLine y={0} stroke="hsl(var(--border))" opacity={0.6} />
                    <Tooltip
                      content={
                        <CustomTooltip formatter={formatCurrencyLarge} />
                      }
                      cursor={{ fill: 'hsl(var(--accent))', opacity: 0.25 }}
                    />
                    <Legend
                      wrapperStyle={{ fontSize: '10px', paddingTop: '4px' }}
                      iconType="circle"
                      iconSize={8}
                    />
                    <Bar
                      dataKey="stockholdersEquity"
                      name="Equity"
                      fill="#1fd1a8"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={20}
                    >
                      {balancePoints.map((entry) => (
                        <Cell
                          key={`eq-${entry.label}`}
                          fill="#1fd1a8"
                          fillOpacity={entry.isTtm ? 0.65 : 1}
                        />
                      ))}
                    </Bar>
                    <Bar
                      dataKey="totalDebt"
                      name="Total Debt"
                      fill="#f59e0b"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={20}
                    >
                      {balancePoints.map((entry) => (
                        <Cell
                          key={`debt-${entry.label}`}
                          fill="#f59e0b"
                          fillOpacity={entry.isTtm ? 0.65 : 1}
                        />
                      ))}
                    </Bar>
                    <Bar
                      dataKey="cash"
                      name="Cash"
                      fill="#4c9df5"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={20}
                    >
                      {balancePoints.map((entry) => (
                        <Cell
                          key={`cash-${entry.label}`}
                          fill="#4c9df5"
                          fillOpacity={entry.isTtm ? 0.65 : 1}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
