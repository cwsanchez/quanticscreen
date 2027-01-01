import { getNullableNumber } from '@/lib/processor';
import type {
  FactorSummary,
  MetricFilterKey,
  MetricFilters,
  MetricRange,
  MinScores,
  ProcessedResult,
  ScoreKey,
  ScreenerDataset,
  ScreenerFilterState,
  StockMetrics,
} from '@/types';

export const DATASETS: readonly ScreenerDataset[] = [
  'All',
  'Large Cap',
  'Mid Cap',
  'Small Cap',
  'Value',
  'Growth',
  'Sector',
] as const;

export type Dataset = ScreenerDataset;
export type { MetricFilterKey, MetricFilters, MetricRange, MinScores, ScoreKey, ScreenerFilterState };

export interface MetricFilterDef {
  key: MetricFilterKey;
  label: string;
  /** Multiplier applied to user-entered bounds before comparing with StockMetrics. */
  scale?: number;
  title?: string;
}

export const METRIC_FILTERS: readonly MetricFilterDef[] = [
  { key: 'P/E', label: 'P/E' },
  { key: 'Forward P/E', label: 'Forward P/E' },
  { key: 'PEG', label: 'PEG' },
  { key: 'P/B', label: 'P/B' },
  { key: 'ROE', label: 'ROE (%)' },
  { key: 'Gross Margin', label: 'Gross Margin (%)' },
  { key: 'Net Profit Margin', label: 'Net Profit Margin (%)' },
  {
    key: 'Revenue Growth',
    label: 'Rev Growth Q YoY (%)',
    title: 'Latest quarter vs. same quarter last year',
  },
  { key: 'Earnings Growth', label: 'Earnings Growth (%)' },
  { key: 'D/E', label: 'D/E' },
  { key: 'FCF % EV TTM', label: 'FCF % EV TTM (%)' },
  { key: 'Dividend Yield', label: 'Dividend Yield (%)' },
  { key: 'Beta', label: 'Beta' },
  { key: 'RSI', label: 'RSI' },
  { key: 'Market Cap', label: 'Market Cap ($B)', scale: 1e9 },
];

export const METRIC_FILTER_KEYS: readonly MetricFilterKey[] = METRIC_FILTERS.map((d) => d.key);

const METRIC_FILTER_BY_KEY = new Map<MetricFilterKey, MetricFilterDef>(
  METRIC_FILTERS.map((d) => [d.key, d])
);

export const DEFAULT_SCREENER_STATE: ScreenerFilterState = {
  preset: 'Overall',
  dataset: 'All',
  selectedSector: '',
  search: '',
  excludeNegative: false,
  requireFlags: [],
  flagMatch: 'Any',
  minScores: {},
  metricFilters: {},
};

/** Whether a result belongs to a dataset. Missing metrics never match a threshold. */
export function matchesDataset(result: ProcessedResult, dataset: Dataset, sector = ''): boolean {
  const { metrics, flags } = result;
  const marketCap = getNullableNumber(metrics, 'Market Cap');

  switch (dataset) {
    case 'All':
      return true;
    case 'Large Cap':
      return marketCap !== null && marketCap > 10e9;
    case 'Mid Cap':
      return marketCap !== null && marketCap >= 2e9 && marketCap <= 10e9;
    case 'Small Cap':
      return marketCap !== null && marketCap < 2e9;
    case 'Value': {
      const pb = getNullableNumber(metrics, 'P/B');
      return flags.includes('Undervalued') || (pb !== null && pb > 0 && pb < 2);
    }
    case 'Growth': {
      const peg = getNullableNumber(metrics, 'PEG');
      return flags.includes('GARP') || (peg !== null && peg > 0 && peg < 1);
    }
    case 'Sector':
      return !sector || metrics.Sector === sector;
  }
}

export function getScore(factors: FactorSummary, key: ScoreKey): number | null {
  return key === 'composite' ? factors.composite : factors.scores[key];
}

/** Whether every minimum is met. A missing score never meets one. */
export function meetsMinScores(factors: FactorSummary, minimums: MinScores): boolean {
  return (Object.keys(minimums) as ScoreKey[]).every((key) => {
    const minimum = minimums[key];
    if (typeof minimum !== 'number' || !Number.isFinite(minimum)) return true;
    const score = getScore(factors, key);
    return score !== null && score >= minimum;
  });
}

function isFiniteBound(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Counts how many metric filters have at least one finite min or max bound. */
export function countActiveMetricFilters(filters: MetricFilters): number {
  let count = 0;
  for (const def of METRIC_FILTERS) {
    const range = filters[def.key];
    if (!range) continue;
    if (isFiniteBound(range.min) || isFiniteBound(range.max)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Whether a stock's metrics pass all active min/max bounds (inclusive).
 * A stock whose metric is null/missing never passes a filter with a finite bound.
 * Non-finite bounds are ignored. Market Cap bounds are in billions ($B).
 */
export function meetsMetricFilters(metrics: StockMetrics, filters: MetricFilters): boolean {
  for (const [rawKey, range] of Object.entries(filters)) {
    if (!range) continue;
    const def = METRIC_FILTER_BY_KEY.get(rawKey as MetricFilterKey);
    if (!def) continue;

    const hasMin = isFiniteBound(range.min);
    const hasMax = isFiniteBound(range.max);
    if (!hasMin && !hasMax) continue;

    const value = getNullableNumber(metrics, def.key);
    if (value === null) return false;

    const scale = def.scale ?? 1;
    if (hasMin && value < range.min! * scale) return false;
    if (hasMax && value > range.max! * scale) return false;
  }
  return true;
}
