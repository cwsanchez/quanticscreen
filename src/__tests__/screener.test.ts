import { describe, expect, it } from 'vitest';
import { processStock } from '@/lib/processor';
import { DATASETS, matchesDataset, meetsMinScores } from '@/lib/screener';
import type { FactorSummary, StockMetrics } from '@/types';
import { makeMetrics } from './fixtures';

const result = (overrides: Partial<StockMetrics> = {}) => processStock(makeMetrics(overrides));

describe('matchesDataset', () => {
  it.each(DATASETS.filter((d) => d !== 'All' && d !== 'Sector'))(
    '%s never matches a stock with missing data',
    (dataset) => {
      expect(matchesDataset(result(), dataset)).toBe(false);
    }
  );

  it('splits by market cap', () => {
    expect(matchesDataset(result({ 'Market Cap': 1e9 }), 'Small Cap')).toBe(true);
    expect(matchesDataset(result({ 'Market Cap': 5e9 }), 'Mid Cap')).toBe(true);
    expect(matchesDataset(result({ 'Market Cap': 50e9 }), 'Large Cap')).toBe(true);
    expect(matchesDataset(result({ 'Market Cap': 50e9 }), 'Small Cap')).toBe(false);
  });

  it('requires positive multiples for Value and Growth', () => {
    expect(matchesDataset(result({ 'P/B': 1.8 }), 'Value')).toBe(true);
    expect(matchesDataset(result({ 'P/B': -3 }), 'Value')).toBe(false);
    expect(matchesDataset(result({ PEG: 0.8 }), 'Growth')).toBe(true);
    expect(matchesDataset(result({ PEG: -0.8 }), 'Growth')).toBe(false);
  });

  it('filters by sector once one is chosen', () => {
    const tech = result({ Sector: 'Technology' });
    expect(matchesDataset(tech, 'Sector', 'Technology')).toBe(true);
    expect(matchesDataset(tech, 'Sector', 'Energy')).toBe(false);
    expect(matchesDataset(tech, 'Sector', '')).toBe(true);
  });
});

describe('meetsMinScores', () => {
  const factors: FactorSummary = {
    scores: { value: 80, growth: 40, quality: null, momentum: 60, health: 50 },
    composite: 57.5,
    coverage: { available: 4, total: 5 },
  };

  it('requires every minimum, inclusively', () => {
    expect(meetsMinScores(factors, { composite: 57.5, value: 80 })).toBe(true);
    expect(meetsMinScores(factors, { composite: 50, growth: 41 })).toBe(false);
  });

  it('never matches a missing score, even with a minimum of 0', () => {
    expect(meetsMinScores(factors, { quality: 0 })).toBe(false);
  });

  it('ignores minimums that are not set', () => {
    expect(meetsMinScores(factors, {})).toBe(true);
    expect(meetsMinScores(factors, { quality: undefined })).toBe(true);
  });
});
