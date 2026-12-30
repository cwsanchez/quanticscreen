import { processStock, PRESETS, DEFAULT_WEIGHTS, DEFAULT_METRICS } from '@/lib/processor';
import type { ProcessedResult, Rankings } from '@/types';

export const RANKING_PRESETS = ['Value', 'Growth', 'Momentum', 'Quality'] as const;

/**
 * Ranks a stock against every screened stock, its market-cap group and its
 * sector. Keys look like `Value_All` or `Growth_Large Cap`; values like `3/120`.
 */
export function computeRankings(target: ProcessedResult, universe: ProcessedResult[]): Rankings {
  const { Ticker: ticker, Sector: sector } = target.metrics;
  const cap = target.cap_category;
  const rankings: Rankings = {};

  for (const preset of RANKING_PRESETS) {
    const ranked = universe
      .map((r) => processStock(r.metrics, DEFAULT_WEIGHTS, DEFAULT_METRICS, PRESETS[preset]))
      .sort((a, b) => b.final_score - a.final_score);

    const addRank = (label: string, group: ProcessedResult[]) => {
      const rank = group.findIndex((r) => r.metrics.Ticker === ticker) + 1;
      if (rank > 0) rankings[`${preset}_${label}`] = `${rank}/${group.length}`;
    };

    addRank('All', ranked);
    addRank(cap, ranked.filter((r) => r.cap_category === cap));
    if (sector) addRank(sector, ranked.filter((r) => r.metrics.Sector === sector));
  }

  return rankings;
}

export function getRankingCategories(rankings: Rankings): string[] {
  return [...new Set(Object.keys(rankings).map((key) => key.split('_').slice(1).join('_')))];
}
