import { describe, expect, it } from 'vitest';
import { processStock } from '@/lib/processor';
import {
  DATASETS,
  countActiveMetricFilters,
  matchesDataset,
  meetsMetricFilters,
  meetsMinScores,
} from '@/lib/screener';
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

describe('meetsMetricFilters', () => {
  it('passes everything when no filters are set, even when all metrics are null', () => {
    expect(meetsMetricFilters(makeMetrics(), {})).toBe(true);
    expect(meetsMetricFilters(makeMetrics(), { 'P/E': {} })).toBe(true);
  });

  it('supports min-only bounds inclusively', () => {
    expect(meetsMetricFilters(makeMetrics({ ROE: 15 }), { ROE: { min: 15 } })).toBe(true);
    expect(meetsMetricFilters(makeMetrics({ ROE: 20 }), { ROE: { min: 15 } })).toBe(true);
    expect(meetsMetricFilters(makeMetrics({ ROE: 14.9 }), { ROE: { min: 15 } })).toBe(false);
  });

  it('supports max-only bounds inclusively', () => {
    expect(meetsMetricFilters(makeMetrics({ 'P/E': 25 }), { 'P/E': { max: 25 } })).toBe(true);
    expect(meetsMetricFilters(makeMetrics({ 'P/E': 10 }), { 'P/E': { max: 25 } })).toBe(true);
    expect(meetsMetricFilters(makeMetrics({ 'P/E': 25.1 }), { 'P/E': { max: 25 } })).toBe(false);
  });

  it('supports both min and max bounds inclusively, including negative values', () => {
    const filter = { 'Revenue Growth': { min: -5, max: 20 } };
    expect(meetsMetricFilters(makeMetrics({ 'Revenue Growth': -5 }), filter)).toBe(true);
    expect(meetsMetricFilters(makeMetrics({ 'Revenue Growth': 20 }), filter)).toBe(true);
    expect(meetsMetricFilters(makeMetrics({ 'Revenue Growth': 7.5 }), filter)).toBe(true);
    expect(meetsMetricFilters(makeMetrics({ 'Revenue Growth': -5.1 }), filter)).toBe(false);
    expect(meetsMetricFilters(makeMetrics({ 'Revenue Growth': 20.1 }), filter)).toBe(false);
  });

  it('excludes stocks whose filtered metric is null/missing', () => {
    expect(meetsMetricFilters(makeMetrics({ 'P/E': null }), { 'P/E': { min: 0 } })).toBe(false);
    expect(meetsMetricFilters(makeMetrics({ 'P/E': null }), { 'P/E': { max: 100 } })).toBe(false);
    expect(
      meetsMetricFilters(makeMetrics({ 'Dividend Yield': null }), {
        'Dividend Yield': { min: 0, max: 10 },
      })
    ).toBe(false);
  });

  it('scales Market Cap bounds from billions ($B) to dollars', () => {
    const filter = { 'Market Cap': { min: 10, max: 50 } };
    expect(meetsMetricFilters(makeMetrics({ 'Market Cap': 10e9 }), filter)).toBe(true);
    expect(meetsMetricFilters(makeMetrics({ 'Market Cap': 25e9 }), filter)).toBe(true);
    expect(meetsMetricFilters(makeMetrics({ 'Market Cap': 50e9 }), filter)).toBe(true);
    expect(meetsMetricFilters(makeMetrics({ 'Market Cap': 9.99e9 }), filter)).toBe(false);
    expect(meetsMetricFilters(makeMetrics({ 'Market Cap': 50.01e9 }), filter)).toBe(false);
    expect(meetsMetricFilters(makeMetrics({ 'Market Cap': null }), filter)).toBe(false);
  });

  it('ignores non-finite bounds', () => {
    expect(
      meetsMetricFilters(makeMetrics({ 'P/E': null }), {
        'P/E': { min: Number.NaN, max: Number.POSITIVE_INFINITY },
      })
    ).toBe(true);
    expect(
      meetsMetricFilters(makeMetrics({ 'P/E': 15 }), {
        'P/E': { min: Number.NaN, max: 20 },
      })
    ).toBe(true);
    expect(
      meetsMetricFilters(makeMetrics({ 'P/E': 25 }), {
        'P/E': { min: Number.NEGATIVE_INFINITY, max: 20 },
      })
    ).toBe(false);
  });

  it('requires every active metric filter to pass', () => {
    const stock = makeMetrics({ 'P/E': 18, ROE: 22, Beta: 1.1 });
    expect(
      meetsMetricFilters(stock, {
        'P/E': { max: 20 },
        ROE: { min: 15 },
        Beta: { max: 1.2 },
      })
    ).toBe(true);
    expect(
      meetsMetricFilters(stock, {
        'P/E': { max: 20 },
        ROE: { min: 25 },
        Beta: { max: 1.2 },
      })
    ).toBe(false);
  });
});

describe('countActiveMetricFilters', () => {
  it('counts only metrics with at least one finite bound', () => {
    expect(countActiveMetricFilters({})).toBe(0);
    expect(
      countActiveMetricFilters({
        'P/E': { min: Number.NaN },
        ROE: { min: 15, max: 40 },
        'Market Cap': { min: 10 },
        Beta: {},
      })
    ).toBe(2);
  });
});
