'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  ShieldCheck,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  EDGAR_STALE_MONTHS,
  YAHOO_STALE_DAYS,
} from '@/lib/data-health';
import { VERIFICATION_TOLERANCE } from '@/lib/fundamentals';
import {
  EMPTY,
  formatCurrencyLarge,
  formatIsoDate,
  formatLarge,
  formatMoney,
  formatNumber,
  formatPercent,
} from '@/lib/format';
import type { DataHealthMetric, MetricUnit, StockDataHealth } from '@/types';

type FilterMode = 'all' | 'issues' | 'edgar' | 'yahoo';

function formatMetricValue(value: number | null, unit: MetricUnit): string {
  if (value === null || !Number.isFinite(value)) return EMPTY;
  switch (unit) {
    case 'currency':
      return formatCurrencyLarge(value);
    case 'eps':
      return value < 0 ? `-${formatMoney(Math.abs(value))}` : formatMoney(value);
    case 'shares':
      return formatLarge(value);
    case 'percent':
      return formatPercent(value, 1);
    case 'ratio':
    case 'number':
      return formatNumber(value, 2);
  }
}

function StatusBadges({ metric }: { metric: DataHealthMetric }) {
  if (metric.missing) {
    return (
      <Badge variant="outline" className="gap-1 text-[10px] font-normal text-muted-foreground">
        <HelpCircle className="h-2.5 w-2.5" />
        Missing
      </Badge>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-1">
      {metric.stale && (
        <Badge variant="warning" className="gap-1 text-[10px] font-normal">
          <Clock className="h-2.5 w-2.5" />
          Stale
        </Badge>
      )}
      {metric.verification === 'differs' && (
        <Badge
          variant="warning"
          className="gap-1 text-[10px] font-normal"
          title={
            metric.yahooValue != null
              ? `Yahoo Finance reports ${formatMetricValue(metric.yahooValue, metric.unit)}`
              : undefined
          }
        >
          <AlertTriangle className="h-2.5 w-2.5" />
          Differs from Yahoo
          {metric.yahooValue != null && (
            <span className="opacity-80">
              ({formatMetricValue(metric.yahooValue, metric.unit)})
            </span>
          )}
        </Badge>
      )}
      {metric.verification === 'match' && !metric.stale && (
        <Badge variant="success" className="gap-1 text-[10px] font-normal">
          <CheckCircle2 className="h-2.5 w-2.5" />
          Verified
        </Badge>
      )}
      {!metric.stale && !metric.verification && (
        <span className="text-[10px] text-emerald-400/80">OK</span>
      )}
    </div>
  );
}

export function DataHealthPanel({
  health,
  loading,
}: {
  health: StockDataHealth;
  loading: boolean;
}) {
  const [filter, setFilter] = useState<FilterMode>('all');

  const coveragePct =
    health.total > 0 ? Math.round((health.available / health.total) * 100) : 0;

  const filtered = health.metrics.filter((m) => {
    if (filter === 'issues') {
      return m.missing || m.stale || m.verification === 'differs';
    }
    if (filter === 'edgar') return m.source === 'SEC EDGAR';
    if (filter === 'yahoo') return m.source === 'Yahoo Finance';
    return true;
  });

  const issueCount = health.metrics.filter(
    (m) => m.missing || m.stale || m.verification === 'differs'
  ).length;

  return (
    <Card className="border-border/30 bg-card/30">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <ShieldCheck className="h-4 w-4 text-primary" /> Data Health
          </CardTitle>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant={health.edgarAvailable ? 'success' : 'outline'}
              className="text-[10px] font-normal"
            >
              {loading
                ? 'Loading SEC EDGAR…'
                : health.edgarAvailable
                  ? 'SEC EDGAR connected'
                  : 'SEC EDGAR unavailable'}
            </Badge>
            <Badge variant="secondary" className="text-[10px] font-semibold tabular-nums">
              {health.available}/{health.total} metrics available ({coveragePct}%)
            </Badge>
          </div>
        </div>

        {/* Coverage Bar */}
        <div className="mt-2 space-y-2">
          <div className="h-2 w-full rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${coveragePct}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
              <span>Missing: <strong className="text-foreground">{health.missingCount}</strong></span>
              <span>·</span>
              <span>
                Stale:{' '}
                <strong className={health.staleCount > 0 ? 'text-amber-400' : 'text-foreground'}>
                  {health.staleCount}
                </strong>
              </span>
              <span>·</span>
              <span>
                Differs from Yahoo:{' '}
                <strong className={health.differsCount > 0 ? 'text-amber-400' : 'text-foreground'}>
                  {health.differsCount}
                </strong>
              </span>
            </div>

            <div className="flex flex-wrap gap-1">
              {(
                [
                  ['all', `All (${health.total})`],
                  ['issues', `Flags (${issueCount})`],
                  ['edgar', 'SEC EDGAR'],
                  ['yahoo', 'Yahoo'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setFilter(mode)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    filter === mode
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
        {loading ? (
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">
            No metrics match this filter.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border/30 text-left text-muted-foreground">
                  <th className="pb-2 pr-3 font-medium">Metric</th>
                  <th className="px-3 pb-2 text-right font-medium">Value</th>
                  <th className="px-3 pb-2 font-medium">Source</th>
                  <th className="px-3 pb-2 font-medium">As-of Date</th>
                  <th className="pb-2 pl-3 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((m) => (
                  <tr
                    key={m.key}
                    className="border-b border-border/20 last:border-0"
                  >
                    <td className="py-2 pr-3">
                      <div className="font-medium text-foreground">{m.label}</div>
                      {m.tag && (
                        <div className="truncate max-w-[220px] text-[10px] text-muted-foreground" title={m.tag}>
                          {m.tag}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums">
                      {formatMetricValue(m.value, m.unit)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      {m.source === 'SEC EDGAR' ? (
                        <Badge
                          variant="outline"
                          className="border-primary/40 bg-primary/10 text-[10px] font-normal text-primary"
                        >
                          SEC EDGAR
                        </Badge>
                      ) : m.source === 'Yahoo Finance' ? (
                        <Badge
                          variant="secondary"
                          className="text-[10px] font-normal"
                        >
                          Yahoo Finance
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">{EMPTY}</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-muted-foreground tabular-nums">
                      <div>{formatIsoDate(m.asOf)}</div>
                      {m.filed && (
                        <div className="text-[10px] opacity-75">
                          Filed {formatIsoDate(m.filed)}
                        </div>
                      )}
                    </td>
                    <td className="py-2 pl-3 text-right">
                      <StatusBadges metric={m} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <p className="mt-4 border-t border-border/20 pt-3 text-[11px] text-muted-foreground">
          Thresholds: SEC EDGAR filings older than {EDGAR_STALE_MONTHS} months and
          Yahoo Finance snapshots older than {YAHOO_STALE_DAYS} days are flagged stale.
          Cross-source differences above {Math.round(VERIFICATION_TOLERANCE * 100)}% are
          flagged against Yahoo Finance.
        </p>
      </CardContent>
    </Card>
  );
}
