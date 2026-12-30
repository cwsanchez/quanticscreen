import { describe, expect, it } from 'vitest';
import {
  buildPeers,
  FACTOR_KEYS,
  FACTORS,
  isEquity,
  median,
  MIN_SECTOR_PEERS,
  percentileRank,
  scoreFactors,
} from '@/lib/factors';
import type { FactorKey, StockMetrics } from '@/types';
import { makeMetrics, STRONG_STOCK } from './fixtures';

const score = (stock: StockMetrics, others: StockMetrics[] = []) =>
  scoreFactors(stock, buildPeers([stock, ...others]));

/** `count` stocks whose metrics depend on their 1-based position. */
const stocks = (count: number, build: (n: number) => Partial<StockMetrics>) =>
  Array.from({ length: count }, (_, i) => makeMetrics({ Ticker: `S${i + 1}`, ...build(i + 1) }));

const findMetric = (report: ReturnType<typeof score>, factor: FactorKey, label: string) => {
  const found = report.breakdown[factor].metrics.find((m) => m.label.startsWith(label));
  if (!found) throw new Error(`No metric "${label}" in ${factor}`);
  return found;
};

describe('percentileRank', () => {
  it('rises with the value, from near 0 to near 100', () => {
    const peers = [1, 2, 3, 4, 5];
    expect(peers.map((v) => percentileRank(v, peers))).toEqual([10, 30, 50, 70, 90]);
  });

  it('reverses when lower is better', () => {
    const peers = [1, 2, 3, 4, 5];
    expect(peers.map((v) => percentileRank(v, peers, true))).toEqual([90, 70, 50, 30, 10]);
  });

  it('gives ties their shared midrank in both directions', () => {
    const peers = [1, 2, 2, 3];
    expect(percentileRank(2, peers)).toBe(50);
    expect(percentileRank(2, peers, true)).toBe(50);
    expect(percentileRank(1, [1, 1, 2, 3])).toBe(25);
    expect(percentileRank(7, [7, 7, 7])).toBe(50);
  });

  it('is a neutral 50 without anyone to compare against', () => {
    expect(percentileRank(3, [3])).toBe(50);
  });
});

describe('median', () => {
  it('handles odd, even, unsorted and empty lists', () => {
    expect(median([10, 9, 1])).toBe(9);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe('peer groups', () => {
  const tech = stocks(MIN_SECTOR_PEERS, (n) => ({ Sector: 'Technology', ROE: n }));
  const energy = stocks(20, (n) => ({ Ticker: `E${n}`, Sector: 'Energy', ROE: 100 + n }));

  it('ranks within the sector, reporting its median and peer count', () => {
    const roe = findMetric(score(tech[9], [...tech.slice(0, 9), ...energy]), 'quality', 'Return');
    expect(roe).toMatchObject({
      value: 10,
      median: 5.5,
      percentile: 95,
      peer_group: 'Technology',
      peer_count: 10,
      universe_wide: false,
    });
  });

  it('falls back to all stocks one short of the minimum', () => {
    const roe = findMetric(score(tech[8], [...tech.slice(0, 8), ...energy]), 'quality', 'Return');
    expect(roe).toMatchObject({
      peer_group: 'All stocks',
      peer_count: 29,
      median: 106,
      universe_wide: true,
    });
    expect(roe.percentile).toBeCloseTo((8.5 / 29) * 100);
  });

  it('decides the fallback separately for each metric', () => {
    const [first, ...rest] = tech.map((s, i) => (i < 3 ? { ...s, Beta: 1 } : s));
    const report = score(first, rest);
    expect(findMetric(report, 'quality', 'Return').universe_wide).toBe(false);
    expect(findMetric(report, 'health', 'Beta')).toMatchObject({ universe_wide: true, peer_count: 3 });
  });

  it('compares stocks without a sector to all stocks', () => {
    const noSector = stocks(15, (n) => ({ Ticker: `N${n}`, ROE: n }));
    const roe = findMetric(score(noSector[0], [...noSector.slice(1), ...tech]), 'quality', 'Return');
    expect(roe).toMatchObject({ peer_group: 'All stocks', peer_count: 25, universe_wide: true });
  });
});

describe('scoreFactors', () => {
  it('scores a single-stock universe a neutral 50', () => {
    const { summary } = score(STRONG_STOCK);
    expect(Object.values(summary.scores)).toEqual([50, 50, 50, 50, 50]);
    expect(summary.composite).toBe(50);
    expect(summary.coverage).toEqual({ available: 5, total: 5 });
  });

  it('returns null, not 0, for a stock without data', () => {
    const { summary, breakdown } = score(makeMetrics(), [STRONG_STOCK]);
    expect(Object.values(summary.scores)).toEqual([null, null, null, null, null]);
    expect(summary.composite).toBeNull();
    expect(summary.coverage).toEqual({ available: 0, total: 5 });
    expect(breakdown.value.coverage).toEqual({ available: 0, total: 4 });
    expect(findMetric({ summary, breakdown }, 'quality', 'Return')).toMatchObject({
      value: null,
      percentile: null,
      median: 25,
    });
  });

  it('averages only available metrics and re-normalizes the composite', () => {
    const peers = stocks(4, (n) => ({ ROE: n, 'Net Profit Margin': n, 'Revenue Growth': n }));
    const stock = makeMetrics({ ROE: 5, 'Net Profit Margin': 0, 'Revenue Growth': 5 });
    const { summary, breakdown } = score(stock, peers);

    // ROE is the best of 5 (90), net margin the worst (10), gross margin missing.
    expect(summary.scores).toEqual({
      value: null,
      growth: 90,
      quality: 50,
      momentum: null,
      health: null,
    });
    expect(breakdown.quality.coverage).toEqual({ available: 2, total: 3 });
    expect(breakdown.growth.coverage).toEqual({ available: 1, total: 2 });
    expect(summary.composite).toBe(70);
    expect(summary.coverage).toEqual({ available: 2, total: 5 });
  });

  it.each<[FactorKey, Partial<StockMetrics>, Partial<StockMetrics>]>([
    ['value', { 'P/E': 10 }, { 'P/E': 40 }],
    ['value', { 'P/B': 1 }, { 'P/B': 8 }],
    ['value', { 'FCF % EV TTM': 6 }, { 'FCF % EV TTM': -6 }],
    ['value', { 'EBITDA % EV TTM': 9 }, { 'EBITDA % EV TTM': 3 }],
    ['growth', { 'Earnings Growth': 20 }, { 'Earnings Growth': -20 }],
    ['quality', { 'Gross Margin': 60 }, { 'Gross Margin': 20 }],
    ['momentum', { 'Current Price': 95, '52W High': 100 }, { 'Current Price': 60, '52W High': 100 }],
    ['health', { 'D/E': 0 }, { 'D/E': 3 }],
    ['health', { 'Total Cash': 5, 'Total Debt': 0 }, { 'Total Cash': 5, 'Total Debt': 5 }],
    ['health', { Beta: 0.6 }, { Beta: 1.9 }],
  ])('%s prefers %j over %j', (factor, better, worse) => {
    const a = makeMetrics({ Ticker: 'A', ...better });
    const b = makeMetrics({ Ticker: 'B', ...worse });
    expect(score(a, [b]).summary.scores[factor]).toBe(75);
    expect(score(b, [a]).summary.scores[factor]).toBe(25);
  });

  it.each<[FactorKey, Partial<StockMetrics>]>([
    ['value', { 'P/E': -5, 'P/B': -2 }],
    ['value', { 'P/E': 0, 'P/B': 0 }],
    ['health', { 'D/E': -1, 'Total Cash': 0, 'Total Debt': 0 }],
    ['momentum', { 'Current Price': 10, '52W High': 0, '52W Low': 0 }],
  ])('%s treats invalid values as missing: %j', (factor, invalid) => {
    const { summary, breakdown } = score(makeMetrics(invalid), [STRONG_STOCK]);
    expect(summary.scores[factor]).toBeNull();
    expect(breakdown[factor].metrics.every((m) => m.value === null)).toBe(true);
    // Invalid values must not count as peers either.
    expect(breakdown[factor].metrics.every((m) => m.peer_count === 1)).toBe(true);
  });

  it('ignores the zero gross margin Yahoo reports for banks, but not for other sectors', () => {
    const grossMargin = (Sector: string) =>
      findMetric(score(makeMetrics({ Sector, 'Gross Margin': 0 })), 'quality', 'Gross').value;
    expect(grossMargin('Financial Services')).toBeNull();
    expect(grossMargin('Real Estate')).toBeNull();
    expect(grossMargin('Technology')).toBe(0);
  });

  it('gives the factors equal weights', () => {
    expect(new Set(FACTOR_KEYS.map((key) => FACTORS[key].weight)).size).toBe(1);
  });
});

describe('isEquity', () => {
  it('treats an unknown type as a company', () => {
    expect(isEquity(makeMetrics())).toBe(true);
    expect(isEquity(makeMetrics({ quoteType: 'EQUITY' }))).toBe(true);
    expect(isEquity(makeMetrics({ quoteType: 'ETF' }))).toBe(false);
  });
});
