import { Activity, ChevronDown } from 'lucide-react';
import { scoreBand } from '@/components/ScorePill';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ALL_STOCKS, FACTOR_KEYS, FACTORS, isEquity, MIN_SECTOR_PEERS } from '@/lib/factors';
import { formatNumber, formatPercent } from '@/lib/format';
import type { FactorBreakdown, FactorMetric, FactorReport, StockMetrics } from '@/types';

function ScoreBar({ label, score }: { label: string; score: number | null }) {
  return (
    <div
      role="img"
      aria-label={score === null ? `${label}: no score` : `${label}: ${score} out of 100`}
      className="h-2 flex-1 rounded-full bg-secondary"
    >
      {score !== null && (
        <div className={`h-full rounded-full score-bar-${scoreBand(score)}`} style={{ width: `${score}%` }} />
      )}
    </div>
  );
}

function formatValue(value: number | null, unit: FactorMetric['unit']): string {
  return unit === 'percent' ? formatPercent(value, 1) : formatNumber(value);
}

function BreakdownTable({ metrics }: { metrics: FactorMetric[] }) {
  return (
    <div className="overflow-x-auto pb-3">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-border/30 text-right text-muted-foreground">
            <th className="py-1.5 pr-3 text-left font-medium">Metric</th>
            <th className="px-3 py-1.5 font-medium">Stock</th>
            <th className="px-3 py-1.5 font-medium">Peer median</th>
            <th className="px-3 py-1.5 font-medium">Percentile</th>
            <th className="py-1.5 pl-3 font-medium">Compared with</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map((m) => (
            <tr key={m.label} className="border-b border-border/20 text-right tabular-nums last:border-0">
              <td className="py-1.5 pr-3 text-left">
                {m.label}
                {m.lower_is_better && (
                  <span className="text-muted-foreground"> · lower is better</span>
                )}
              </td>
              <td className="px-3 py-1.5 font-medium">{formatValue(m.value, m.unit)}</td>
              <td className="px-3 py-1.5">{formatValue(m.median, m.unit)}</td>
              <td className="px-3 py-1.5 font-medium">{formatNumber(m.percentile, 0)}</td>
              <td className="whitespace-nowrap py-1.5 pl-3 text-muted-foreground">
                {m.peer_group} ({m.peer_count})
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FactorRow({ label, score, breakdown }: {
  label: string;
  score: number | null;
  breakdown: FactorBreakdown;
}) {
  const { coverage, metrics } = breakdown;
  return (
    <details className="group border-t border-border/20">
      <summary className="flex cursor-pointer list-none items-center gap-3 py-2.5 text-xs [&::-webkit-details-marker]:hidden">
        <span className="w-20 font-medium">{label}</span>
        <ScoreBar label={label} score={score} />
        <span className="w-10 text-right text-sm font-bold tabular-nums">{formatNumber(score, 1)}</span>
        <span className="hidden w-20 text-right tabular-nums text-muted-foreground sm:inline">
          {coverage.available}/{coverage.total} metrics
        </span>
        <ChevronDown className="h-3 w-3 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <BreakdownTable metrics={metrics} />
    </details>
  );
}

function describePeers(sector: string | null, factors: FactorReport): string {
  const metrics = FACTOR_KEYS.flatMap((key) => factors.breakdown[key].metrics);
  const fallbacks = metrics.filter((m) => m.universe_wide).length;
  if (!sector) return 'Compared with all stocks because this stock has no sector.';
  if (fallbacks === 0) return `Compared with other ${sector} stocks.`;
  const reason = `fewer than ${MIN_SECTOR_PEERS} ${sector} stocks report`;
  if (fallbacks === metrics.length) return `Compared with all stocks because ${reason} each metric.`;
  return `Compared with other ${sector} stocks, or with all stocks where ${reason} a metric (marked “${ALL_STOCKS}”).`;
}

export function FactorPanel({ factors, metrics }: {
  factors: FactorReport | null;
  metrics: StockMetrics;
}) {
  return (
    <Card className="border-border/30 bg-card/30">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Activity className="h-4 w-4 text-primary" /> Factor Scores
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          {factors
            ? `Percentiles from 0 to 100; higher is better. ${describePeers(metrics.Sector, factors)} Select a factor to see why.`
            : isEquity(metrics)
              ? 'Factor scores are temporarily unavailable.'
              : 'Factor scores cover individual companies, not ETFs, funds or indices.'}
        </p>
      </CardHeader>
      {factors && (
        <CardContent>
          <div className="flex items-center gap-3 pb-3 text-xs">
            <span className="w-20 font-semibold">Composite</span>
            <ScoreBar label="Composite" score={factors.summary.composite} />
            <span className="w-10 text-right text-lg font-bold tabular-nums text-primary">
              {formatNumber(factors.summary.composite, 1)}
            </span>
            <span className="w-20 text-right tabular-nums text-muted-foreground">
              {factors.summary.coverage.available}/{factors.summary.coverage.total} factors
            </span>
            <span className="hidden w-3 sm:inline" />
          </div>
          {FACTOR_KEYS.map((key) => (
            <FactorRow
              key={key}
              label={FACTORS[key].label}
              score={factors.summary.scores[key]}
              breakdown={factors.breakdown[key]}
            />
          ))}
        </CardContent>
      )}
    </Card>
  );
}
