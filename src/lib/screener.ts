import { getNullableNumber } from '@/lib/processor';
import type { FactorKey, FactorSummary, ProcessedResult } from '@/types';

export const DATASETS = [
  'All',
  'Large Cap',
  'Mid Cap',
  'Small Cap',
  'Value',
  'Growth',
  'Sector',
] as const;

export type Dataset = (typeof DATASETS)[number];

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

export type ScoreKey = 'composite' | FactorKey;

export type MinScores = Partial<Record<ScoreKey, number>>;

export function getScore(factors: FactorSummary, key: ScoreKey): number | null {
  return key === 'composite' ? factors.composite : factors.scores[key];
}

/** Whether every minimum is met. A missing score never meets one. */
export function meetsMinScores(factors: FactorSummary, minimums: MinScores): boolean {
  return (Object.keys(minimums) as ScoreKey[]).every((key) => {
    const minimum = minimums[key];
    const score = getScore(factors, key);
    return minimum === undefined || (score !== null && score >= minimum);
  });
}
