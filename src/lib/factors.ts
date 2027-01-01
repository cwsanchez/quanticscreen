import { getNullableNumber } from '@/lib/processor';
import type {
  DataCoverage,
  FactorBreakdown,
  FactorKey,
  FactorMetric,
  FactorReport,
  StockMetrics,
} from '@/types';

/**
 * A metric is ranked within the stock's sector only when at least this many
 * stocks there (including the stock itself) report it. Otherwise it is ranked
 * against every stock.
 */
export const MIN_SECTOR_PEERS = 10;

export const ALL_STOCKS = 'All stocks';

interface MetricDef {
  label: string;
  unit: FactorMetric['unit'];
  lowerIsBetter?: boolean;
  /** Returns null when the value is missing or not meaningful. */
  getValue: (metrics: StockMetrics) => number | null;
}

interface FactorDef {
  label: string;
  /** Relative weight in the composite. */
  weight: number;
  metrics: MetricDef[];
}

const metric = (key: string) => (m: StockMetrics) => getNullableNumber(m, key);

function earningsYield(m: StockMetrics): number | null {
  const pe = getNullableNumber(m, 'P/E');
  return pe !== null && pe > 0 ? 100 / pe : null;
}

function priceToBook(m: StockMetrics): number | null {
  const pb = getNullableNumber(m, 'P/B');
  return pb !== null && pb > 0 ? pb : null;
}

/** Yahoo reports a gross margin of exactly 0 for banks and similar companies that don't have one. */
function grossMargin(m: StockMetrics): number | null {
  const margin = getNullableNumber(m, 'Gross Margin');
  const mayNotApply = m.Sector === 'Financial Services' || m.Sector === 'Real Estate';
  return margin === 0 && mayNotApply ? null : margin;
}

function percentOf52WeekHigh(m: StockMetrics): number | null {
  const price = getNullableNumber(m, 'Current Price');
  const high = getNullableNumber(m, '52W High');
  return price !== null && high !== null && high > 0 ? (price / high) * 100 : null;
}

function positionIn52WeekRange(m: StockMetrics): number | null {
  const price = getNullableNumber(m, 'Current Price');
  const high = getNullableNumber(m, '52W High');
  const low = getNullableNumber(m, '52W Low');
  if (price === null || high === null || low === null || high <= low) return null;
  return ((price - low) / (high - low)) * 100;
}

/** Negative D/E means negative equity, which is not low debt. */
function debtToEquity(m: StockMetrics): number | null {
  const de = getNullableNumber(m, 'D/E');
  return de !== null && de >= 0 ? de : null;
}

/** 100% = no debt, 50% = cash equals debt. Unlike cash ÷ debt, it works for debt-free companies. */
function cashShare(m: StockMetrics): number | null {
  const cash = getNullableNumber(m, 'Total Cash');
  const debt = getNullableNumber(m, 'Total Debt');
  if (cash === null || debt === null || cash < 0 || debt < 0 || cash + debt === 0) return null;
  return (cash / (cash + debt)) * 100;
}

/**
 * RSI is deliberately left out of Momentum: it covers only 14 days, and ranking
 * it "higher is better" would reward overbought stocks.
 */
export const FACTORS: Record<FactorKey, FactorDef> = {
  value: {
    label: 'Value',
    weight: 1,
    metrics: [
      { label: 'Earnings yield (1 ÷ P/E)', unit: 'percent', getValue: earningsYield },
      { label: 'Free cash flow / EV', unit: 'percent', getValue: metric('FCF % EV TTM') },
      { label: 'EBITDA / EV', unit: 'percent', getValue: metric('EBITDA % EV TTM') },
      { label: 'Price / book', unit: 'ratio', lowerIsBetter: true, getValue: priceToBook },
    ],
  },
  growth: {
    label: 'Growth',
    weight: 1,
    metrics: [
      { label: 'Revenue growth (Q YoY)', unit: 'percent', getValue: metric('Revenue Growth') },
      { label: 'Earnings growth', unit: 'percent', getValue: metric('Earnings Growth') },
    ],
  },
  quality: {
    label: 'Quality',
    weight: 1,
    metrics: [
      { label: 'Return on equity', unit: 'percent', getValue: metric('ROE') },
      { label: 'Gross margin', unit: 'percent', getValue: grossMargin },
      { label: 'Net profit margin', unit: 'percent', getValue: metric('Net Profit Margin') },
    ],
  },
  momentum: {
    label: 'Momentum',
    weight: 1,
    metrics: [
      { label: 'Price as % of 52W high', unit: 'percent', getValue: percentOf52WeekHigh },
      { label: 'Position in 52W range', unit: 'percent', getValue: positionIn52WeekRange },
    ],
  },
  health: {
    label: 'Health',
    weight: 1,
    metrics: [
      { label: 'Debt / equity', unit: 'ratio', lowerIsBetter: true, getValue: debtToEquity },
      { label: 'Cash ÷ (cash + debt)', unit: 'percent', getValue: cashShare },
      { label: 'Beta', unit: 'ratio', lowerIsBetter: true, getValue: metric('Beta') },
    ],
  },
};

export const FACTOR_KEYS = Object.keys(FACTORS) as FactorKey[];

/** Factor scores only make sense for companies, not ETFs, funds or indices. */
export function isEquity(metrics: StockMetrics): boolean {
  return (metrics.quoteType ?? 'EQUITY').toUpperCase() === 'EQUITY';
}

/**
 * Midrank percentile (0–100) of a value among its peers, which include the value
 * itself: the share of peers it beats, counting ties as half. Tied values share a
 * percentile, and a stock with no one to compare against gets a neutral 50.
 */
export function percentileRank(value: number, peers: number[], lowerIsBetter = false): number {
  let beaten = 0;
  let tied = 0;
  for (const peer of peers) {
    if (peer === value) tied += 1;
    else if (lowerIsBetter ? peer > value : peer < value) beaten += 1;
  }
  return ((beaten + tied / 2) / peers.length) * 100;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

interface PeerGroup {
  name: string;
  values: number[];
  median: number | null;
}

/** The usable values of one metric, for every stock and for each big enough sector. */
interface MetricPeers {
  all: PeerGroup;
  sectors: Map<string, PeerGroup>;
}

export type Peers = Map<MetricDef, MetricPeers>;

function groupMetric(def: MetricDef, universe: StockMetrics[]): MetricPeers {
  const all: number[] = [];
  const bySector = new Map<string, number[]>();
  for (const stock of universe) {
    const value = def.getValue(stock);
    if (value === null) continue;
    all.push(value);
    if (!stock.Sector) continue;
    const sectorValues = bySector.get(stock.Sector);
    if (sectorValues) sectorValues.push(value);
    else bySector.set(stock.Sector, [value]);
  }

  const sectors = new Map<string, PeerGroup>();
  for (const [name, values] of bySector) {
    if (values.length >= MIN_SECTOR_PEERS) {
      sectors.set(name, { name, values, median: median(values) });
    }
  }
  return { all: { name: ALL_STOCKS, values: all, median: median(all) }, sectors };
}

/** Collects peer values once, so that scoring each stock is cheap. */
export function buildPeers(universe: StockMetrics[]): Peers {
  const defs = FACTOR_KEYS.flatMap((key) => FACTORS[key].metrics);
  return new Map(defs.map((def) => [def, groupMetric(def, universe)]));
}

const round1 = (value: number | null) => (value === null ? null : Math.round(value * 10) / 10);

/** Weighted average that ignores missing values, or null if they are all missing. */
function weightedAverage(items: { value: number | null; weight: number }[]): number | null {
  let sum = 0;
  let totalWeight = 0;
  for (const { value, weight } of items) {
    if (value === null) continue;
    sum += value * weight;
    totalWeight += weight;
  }
  return totalWeight > 0 ? sum / totalWeight : null;
}

function countAvailable(values: (number | null)[]): DataCoverage {
  return { available: values.filter((v) => v !== null).length, total: values.length };
}

function scoreMetric(stock: StockMetrics, def: MetricDef, peers: Peers): FactorMetric {
  const { all, sectors } = peers.get(def)!;
  const group = sectors.get(stock.Sector ?? '') ?? all;
  const value = def.getValue(stock);
  return {
    label: def.label,
    unit: def.unit,
    lower_is_better: def.lowerIsBetter ?? false,
    value,
    median: group.median,
    percentile: value === null ? null : percentileRank(value, group.values, def.lowerIsBetter),
    peer_group: group.name,
    peer_count: group.values.length,
    universe_wide: group === all,
  };
}

/** Scores a stock against `peers`, which must have been built from a universe containing it. */
export function scoreFactors(stock: StockMetrics, peers: Peers): FactorReport {
  const scores = {} as Record<FactorKey, number | null>;
  const breakdown = {} as Record<FactorKey, FactorBreakdown>;

  for (const key of FACTOR_KEYS) {
    const metrics = FACTORS[key].metrics.map((def) => scoreMetric(stock, def, peers));
    const percentiles = metrics.map((m) => m.percentile);
    scores[key] = weightedAverage(percentiles.map((value) => ({ value, weight: 1 })));
    breakdown[key] = { coverage: countAvailable(percentiles), metrics };
  }

  const composite = weightedAverage(
    FACTOR_KEYS.map((key) => ({ value: scores[key], weight: FACTORS[key].weight }))
  );
  const coverage = countAvailable(Object.values(scores));

  // Rounded here so that the UI, minimum-score filters and CSV export all agree.
  for (const key of FACTOR_KEYS) scores[key] = round1(scores[key]);

  return { summary: { scores, composite: round1(composite), coverage }, breakdown };
}
