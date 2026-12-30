import { describe, expect, it } from 'vitest';
import {
  CONDITIONS,
  DEFAULT_METRICS,
  FLAG_NAMES,
  PRESETS,
  getCapCategory,
  getMetricScore,
  getNullableNumber,
  processStock,
} from '@/lib/processor';
import type { StockMetrics } from '@/types';
import { LOSS_MAKING_STOCK, STRONG_STOCK, makeMetrics } from './fixtures';

// Mirrors ALL_METRICS in builder/page.tsx.
const BUILDER_METRICS = [
  'P/E', 'ROE', 'D/E', 'P/B', 'PEG',
  'Gross Margin', 'Net Profit Margin',
  'FCF % EV TTM', 'EBITDA % EV TTM',
  'Beta', 'Dividend Yield', 'Average Volume',
  'RSI', 'Revenue Growth', 'Earnings Growth', 'Forward P/E',
];

describe('getNullableNumber', () => {
  it.each([null, undefined, 'N/A', '', NaN, Infinity])('returns null for %s', (value) => {
    const metrics = { ...makeMetrics(), 'P/E': value } as unknown as StockMetrics;
    expect(getNullableNumber(metrics, 'P/E')).toBeNull();
  });

  it('keeps real zeros and negatives', () => {
    expect(getNullableNumber(makeMetrics({ ROE: 0 }), 'ROE')).toBe(0);
    expect(getNullableNumber(makeMetrics({ ROE: -5 }), 'ROE')).toBe(-5);
  });
});

describe('stock with no data', () => {
  const result = processStock(makeMetrics());

  it('scores zero with no flags or factor boosts', () => {
    expect(result.base_score).toBe(0);
    expect(result.final_score).toBe(0);
    expect(result.flags).toEqual([]);
    expect(result.factor_boosts).toEqual({ value: 0, momentum: 0, quality: 0, growth: 0 });
  });

  it('reports limited data rather than low risk', () => {
    expect(result.data_coverage).toEqual({ available: 0, total: 8 });
    expect(result.risks).toBe('Limited fundamental data available.');
    expect(result.positives).toEqual(['Limited fundamental data available.']);
    expect(result.cap_category).toBe('Unknown');
  });
});

describe('metric scores', () => {
  it.each(BUILDER_METRICS)('%s: null has no score, a good value scores 1–100', (metric) => {
    expect(getMetricScore(makeMetrics(), metric)).toBeNull();
    const score = getMetricScore(STRONG_STOCK, metric);
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThanOrEqual(100);
  });

  it.each(['P/E', 'Forward P/E', 'P/B', 'PEG'])('%s: zero and negative are not scored', (metric) => {
    expect(getMetricScore(makeMetrics({ [metric]: 0 }), metric)).toBeNull();
    expect(getMetricScore(makeMetrics({ [metric]: -5 }), metric)).toBeNull();
  });

  it('accepts zero but not negative D/E', () => {
    expect(getMetricScore(makeMetrics({ 'D/E': 0 }), 'D/E')).toBe(100);
    expect(getMetricScore(makeMetrics({ 'D/E': -1 }), 'D/E')).toBeNull();
  });

  it.each([
    ['Forward P/E', 20, 60],
    ['Revenue Growth', 10, 40],
    ['Earnings Growth', 20, 50],
    ['Dividend Yield', 2, 40],
    ['Beta', 1, 50],
    ['RSI', 60, 100],
    ['RSI', 80, 50],
    ['Average Volume', 1e6, 50],
  ])('%s of %d scores %d', (metric, value, expected) => {
    expect(getMetricScore(makeMetrics({ [metric]: value }), metric)).toBeCloseTo(expected);
  });
});

describe('weight re-normalization', () => {
  const weights = { 'P/E': 0.5, ROE: 0.3, 'Gross Margin': 0.2 };

  it('averages over all metrics when everything is available', () => {
    // P/E 25 -> 50, ROE 10 -> 40, Gross Margin 80 -> 80
    const metrics = makeMetrics({ 'P/E': 25, ROE: 10, 'Gross Margin': 80 });
    expect(processStock(metrics, weights).base_score).toBeCloseTo(50 * 0.5 + 40 * 0.3 + 80 * 0.2);
  });

  it.each([null, -8])('drops a P/E of %s and its weight', (pe) => {
    const result = processStock(makeMetrics({ 'P/E': pe, ROE: 10, 'Gross Margin': 80 }), weights);
    expect(result.base_score).toBeCloseTo((40 * 0.3 + 80 * 0.2) / 0.5);
    expect(result.data_coverage).toEqual({ available: 2, total: 3 });
  });

  it('counts a selected metric without a normalizer as unavailable', () => {
    const result = processStock(makeMetrics({ ROE: 10 }), { ROE: 0.5, Bogus: 0.5 });
    expect(result.base_score).toBeCloseTo(40);
    expect(result.data_coverage).toEqual({ available: 1, total: 2 });
  });
});

describe('flags', () => {
  // Values that trip each flag; removing any one of them must clear it.
  const TRIGGERS: Record<string, Partial<StockMetrics>> = {
    Undervalued: { 'P/E': 10, ROE: 20 },
    'Strong Balance Sheet': { 'D/E': 0.5, 'Total Cash': 10, 'Total Debt': 5 },
    'Quality Moat': { 'Gross Margin': 50, 'Net Profit Margin': 20, 'FCF % EV TTM': 6 },
    GARP: { PEG: 1, 'P/E': 15 },
    'High-Risk Growth': { 'P/E': 40, PEG: 0.5 },
    'Value Trap': { 'P/B': 1, ROE: 2 },
    'Momentum Building': { 'Current Price': 95, '52W High': 100, 'EBITDA % EV TTM': 6 },
    'Debt Burden': { 'D/E': 3, 'FCF % EV TTM': 0.5 },
  };

  it('covers every flag', () => {
    expect(Object.keys(TRIGGERS).sort()).toEqual([...FLAG_NAMES].sort());
  });

  it.each(Object.entries(TRIGGERS))('%s needs all of its metrics', (flag, trigger) => {
    expect(CONDITIONS[flag](makeMetrics(trigger))).toBe(true);
    for (const key of Object.keys(trigger)) {
      expect(CONDITIONS[flag](makeMetrics({ ...trigger, [key]: null }))).toBe(false);
    }
  });

  it('ignores negative valuation multiples', () => {
    expect(CONDITIONS.Undervalued(makeMetrics({ 'P/E': -5, ROE: 20 }))).toBe(false);
    expect(CONDITIONS.GARP(makeMetrics({ 'P/E': 10, PEG: -1 }))).toBe(false);
    expect(CONDITIONS['High-Risk Growth'](makeMetrics({ 'P/E': 40, PEG: -1 }))).toBe(false);
    expect(CONDITIONS['Value Trap'](makeMetrics({ 'P/B': -2, ROE: 2 }))).toBe(false);
  });

  it('lists penalizing flags as risks, not positives', () => {
    const result = processStock(makeMetrics(TRIGGERS['Debt Burden']));
    expect(result.flags).toEqual(['Debt Burden']);
    expect(result.risks).toBe('Debt Burden (-15%)');
    expect(result.positives.join()).not.toContain('Debt');
  });
});

describe('loss-making stock', () => {
  const result = processStock(LOSS_MAKING_STOCK);

  it('gets no valuation flags or growth/value boosts', () => {
    expect(result.flags).not.toContain('GARP');
    expect(result.flags).not.toContain('Undervalued');
    expect(result.factor_boosts.value).toBe(0);
    expect(result.factor_boosts.growth).toBe(0);
  });

  it('is scored only on what it reports', () => {
    // Only P/B 3 -> 40 (weight 0.1) is above zero; P/E and PEG (0.35) are excluded.
    expect(result.base_score).toBeCloseTo((40 * 0.1) / 0.65);
    expect(result.data_coverage).toEqual({ available: 6, total: 8 });
  });
});

describe('factor boosts', () => {
  const boosts = (overrides: Partial<StockMetrics>) =>
    processStock(makeMetrics(overrides)).factor_boosts;

  it('gives full marks to a strong stock', () => {
    expect(processStock(STRONG_STOCK).factor_boosts).toEqual({
      value: 20, momentum: 20, quality: 20, growth: 20,
    });
  });

  it('value: missing or negative multiples earn nothing', () => {
    expect(boosts({ 'P/B': null, ROE: 30 }).value).toBe(0);
    expect(boosts({ 'P/B': -1, ROE: 30 }).value).toBe(0);
    expect(boosts({ 'P/FCF': -4 }).value).toBe(0);
    expect(boosts({ 'P/B': 1, ROE: 30 }).value).toBe(20);
    expect(boosts({ 'P/FCF': 18 }).value).toBe(10);
  });

  it('momentum: needs both price and 52-week high', () => {
    expect(boosts({ 'Current Price': 50 }).momentum).toBe(0);
    expect(boosts({ 'Current Price': 85, '52W High': 100 }).momentum).toBe(10);
  });

  it('quality: missing D/E or beta is not treated as low', () => {
    expect(boosts({ ROE: 30 }).quality).toBe(0);
    expect(processStock({ ...STRONG_STOCK, Beta: null }).factor_boosts.quality).toBe(10);
  });

  it('growth: missing PEG, forward P/E or D/E is not treated as low', () => {
    expect(boosts({ 'Revenue Growth': 50, 'Earnings Growth': 50 }).growth).toBe(0);
    expect(processStock({ ...STRONG_STOCK, 'Forward P/E': null }).factor_boosts.growth).toBe(10);
    expect(processStock({ ...STRONG_STOCK, 'Forward P/E': -9 }).factor_boosts.growth).toBe(10);
    expect(processStock({ ...STRONG_STOCK, 'D/E': null }).factor_boosts.growth).toBe(10);
  });
});

describe('data coverage message', () => {
  it('reports low risk at exactly half coverage', () => {
    const half = makeMetrics({ ROE: 10, 'P/B': 4, 'Gross Margin': 20, 'Net Profit Margin': 5 });
    const result = processStock(half);
    expect(result.data_coverage).toEqual({ available: 4, total: 8 });
    expect(result.risks).toBe('Low risks based on available metrics.');
  });
});

describe('presets', () => {
  it('has the five built-in presets', () => {
    expect(Object.keys(PRESETS)).toEqual(['Overall', 'Value', 'Growth', 'Momentum', 'Quality']);
  });

  it.each(Object.entries(PRESETS))('%s applies its flag boosts', (_name, logic) => {
    const result = processStock(STRONG_STOCK, null, DEFAULT_METRICS, logic);
    expect(result.flags.sort()).toEqual(
      ['GARP', 'Momentum Building', 'Quality Moat', 'Strong Balance Sheet', 'Undervalued']
    );
    const boost = result.flags.reduce((sum, flag) => sum + logic[flag].boost, 0);
    expect(result.final_score).toBeCloseTo(result.base_score * (1 + boost / 100) + 80);
  });

  it('ignores disabled flags', () => {
    const logic = { Undervalued: { enabled: false, boost: 50 } };
    expect(processStock(STRONG_STOCK, null, null, logic).flags).toEqual([]);
  });
});

describe('getCapCategory', () => {
  it.each([
    [null, 'Unknown'],
    [250e9, 'Mega Cap'],
    [10e9, 'Large Cap'],
    [2e9, 'Mid Cap'],
    [300e6, 'Small Cap'],
    [50e6, 'Micro Cap'],
    [1e6, 'Nano Cap'],
  ])('%s -> %s', (cap, expected) => {
    expect(getCapCategory(cap)).toBe(expected);
  });
});
