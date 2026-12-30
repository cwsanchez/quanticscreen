import type {
  StockMetrics,
  LogicConfig,
  ScoringWeights,
  FactorBoosts,
  ProcessedResult,
} from '@/types';
import { formatNumber, formatPercent } from '@/lib/format';

/** Reads a metric as a finite number; anything missing or invalid is `null`, never 0. */
export function getNullableNumber(metrics: StockMetrics, key: string): number | null {
  const value = (metrics as unknown as Record<string, unknown>)[key];
  if (value === null || value === undefined || value === '' || value === 'N/A') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function getCapCategory(marketCap: number | null): string {
  if (marketCap === null || !Number.isFinite(marketCap)) return 'Unknown';
  if (marketCap > 200e9) return 'Mega Cap';
  if (marketCap >= 10e9) return 'Large Cap';
  if (marketCap >= 2e9) return 'Mid Cap';
  if (marketCap >= 300e6) return 'Small Cap';
  if (marketCap >= 50e6) return 'Micro Cap';
  return 'Nano Cap';
}

export const CONDITIONS: Record<string, (m: StockMetrics) => boolean> = {
  Undervalued: (m) => {
    const pe = getNullableNumber(m, 'P/E');
    const roe = getNullableNumber(m, 'ROE');
    return pe !== null && pe > 0 && pe < 15 && roe !== null && roe > 15;
  },
  'Strong Balance Sheet': (m) => {
    const de = getNullableNumber(m, 'D/E');
    const cash = getNullableNumber(m, 'Total Cash');
    const debt = getNullableNumber(m, 'Total Debt');
    return de !== null && de >= 0 && de < 1 && cash !== null && debt !== null && cash > debt;
  },
  'Quality Moat': (m) => {
    const gross = getNullableNumber(m, 'Gross Margin');
    const net = getNullableNumber(m, 'Net Profit Margin');
    const fcfEv = getNullableNumber(m, 'FCF % EV TTM');
    return gross !== null && gross > 40 && net !== null && net > 15 && fcfEv !== null && fcfEv > 5;
  },
  GARP: (m) => {
    const peg = getNullableNumber(m, 'PEG');
    const pe = getNullableNumber(m, 'P/E');
    return peg !== null && peg > 0 && peg < 1.5 && pe !== null && pe > 0 && pe < 20;
  },
  'High-Risk Growth': (m) => {
    const pe = getNullableNumber(m, 'P/E');
    const peg = getNullableNumber(m, 'PEG');
    return pe !== null && pe > 30 && peg !== null && peg > 0 && peg < 1;
  },
  'Value Trap': (m) => {
    const pb = getNullableNumber(m, 'P/B');
    const roe = getNullableNumber(m, 'ROE');
    return pb !== null && pb > 0 && pb < 1.5 && roe !== null && roe < 5;
  },
  'Momentum Building': (m) => {
    const price = getNullableNumber(m, 'Current Price');
    const high = getNullableNumber(m, '52W High');
    const ebitdaEv = getNullableNumber(m, 'EBITDA % EV TTM');
    return (
      price !== null && high !== null && high > 0 && price > 0.9 * high &&
      ebitdaEv !== null && ebitdaEv > 5
    );
  },
  'Debt Burden': (m) => {
    const de = getNullableNumber(m, 'D/E');
    const fcfEv = getNullableNumber(m, 'FCF % EV TTM');
    return de !== null && de > 2 && fcfEv !== null && fcfEv < 1;
  },
};

export function getFlagDescription(flag: string, metrics: StockMetrics): string {
  const num = (key: string) => formatNumber(getNullableNumber(metrics, key));
  const pct = (key: string) => formatPercent(getNullableNumber(metrics, key));

  switch (flag) {
    case 'Undervalued':
      return `Undervalued with P/E ${num('P/E')} and ROE ${pct('ROE')}`;
    case 'Strong Balance Sheet':
      return `Strong balance sheet with D/E ${num('D/E')} and cash exceeding debt`;
    case 'Quality Moat':
      return `Quality moat with margins ${pct('Gross Margin')}/${pct('Net Profit Margin')} and FCF/EV ${pct('FCF % EV TTM')}`;
    case 'GARP':
      return `GARP with PEG ${num('PEG')} and P/E ${num('P/E')}`;
    case 'High-Risk Growth':
      return `High-risk growth with P/E ${num('P/E')} and PEG ${num('PEG')}`;
    case 'Value Trap':
      return `Value trap with P/B ${num('P/B')} and ROE ${pct('ROE')}`;
    case 'Momentum Building':
      return `Momentum building near 52W high with EBITDA/EV ${pct('EBITDA % EV TTM')}`;
    case 'Debt Burden':
      return `Debt burden with D/E ${num('D/E')} and FCF/EV ${pct('FCF % EV TTM')}`;
    default:
      return flag;
  }
}

export const DEFAULT_LOGIC: LogicConfig = {
  Undervalued: { enabled: true, boost: 15 },
  'Strong Balance Sheet': { enabled: true, boost: 10 },
  'Quality Moat': { enabled: true, boost: 15 },
  GARP: { enabled: true, boost: 10 },
  'High-Risk Growth': { enabled: true, boost: -10 },
  'Value Trap': { enabled: true, boost: -10 },
  'Momentum Building': { enabled: true, boost: 5 },
  'Debt Burden': { enabled: true, boost: -15 },
};

export const PRESETS: Record<string, LogicConfig> = {
  Overall: DEFAULT_LOGIC,
  Value: {
    Undervalued: { enabled: true, boost: 20 },
    'Strong Balance Sheet': { enabled: true, boost: 15 },
    'Quality Moat': { enabled: true, boost: 10 },
    GARP: { enabled: true, boost: 5 },
    'High-Risk Growth': { enabled: true, boost: -5 },
    'Value Trap': { enabled: true, boost: -5 },
    'Momentum Building': { enabled: true, boost: 0 },
    'Debt Burden': { enabled: true, boost: -20 },
  },
  Growth: {
    Undervalued: { enabled: true, boost: 5 },
    'Strong Balance Sheet': { enabled: true, boost: 5 },
    'Quality Moat': { enabled: true, boost: 5 },
    GARP: { enabled: true, boost: 20 },
    'High-Risk Growth': { enabled: true, boost: 10 },
    'Value Trap': { enabled: true, boost: -15 },
    'Momentum Building': { enabled: true, boost: 10 },
    'Debt Burden': { enabled: true, boost: -10 },
  },
  Momentum: {
    Undervalued: { enabled: true, boost: 5 },
    'Strong Balance Sheet': { enabled: true, boost: 5 },
    'Quality Moat': { enabled: true, boost: 5 },
    GARP: { enabled: true, boost: 5 },
    'High-Risk Growth': { enabled: true, boost: 5 },
    'Value Trap': { enabled: true, boost: -15 },
    'Momentum Building': { enabled: true, boost: 20 },
    'Debt Burden': { enabled: true, boost: -10 },
  },
  Quality: {
    Undervalued: { enabled: true, boost: 10 },
    'Strong Balance Sheet': { enabled: true, boost: 20 },
    'Quality Moat': { enabled: true, boost: 20 },
    GARP: { enabled: true, boost: 5 },
    'High-Risk Growth': { enabled: true, boost: -15 },
    'Value Trap': { enabled: true, boost: -15 },
    'Momentum Building': { enabled: true, boost: 5 },
    'Debt Burden': { enabled: true, boost: -20 },
  },
};

export const DEFAULT_WEIGHTS: ScoringWeights = {
  'P/E': 0.2,
  ROE: 0.2,
  'P/B': 0.1,
  PEG: 0.15,
  'Gross Margin': 0.1,
  'Net Profit Margin': 0.1,
  'FCF % EV TTM': 0.1,
  'EBITDA % EV TTM': 0.05,
};

export const DEFAULT_METRICS = Object.keys(DEFAULT_WEIGHTS);

const LIMITED_DATA_MESSAGE = 'Limited fundamental data available.';

const clampScore = (score: number) => Math.max(0, Math.min(100, score));

/** Maps each metric to a 0–100 score. Covers every metric offered in the builder. */
const METRIC_NORMALIZERS: Record<string, (v: number) => number> = {
  'P/E': (v) => clampScore(100 - v * 2),
  'Forward P/E': (v) => clampScore(100 - v * 2),
  ROE: (v) => clampScore(v * 4),
  'D/E': (v) => clampScore(100 - v * 50),
  'P/B': (v) => clampScore(100 - v * 20),
  PEG: (v) => clampScore(100 - v * 50),
  'Gross Margin': (v) => clampScore(v),
  'Net Profit Margin': (v) => clampScore(v),
  'FCF % EV TTM': (v) => clampScore(v * 10),
  'EBITDA % EV TTM': (v) => clampScore(v * 10),
  // 25%+ revenue growth and 40%+ earnings growth earn full marks.
  'Revenue Growth': (v) => clampScore(v * 4),
  'Earnings Growth': (v) => clampScore(v * 2.5),
  // 5%+ yield earns full marks.
  'Dividend Yield': (v) => clampScore(v * 20),
  // Rewards low volatility: beta 0 = 100, market beta (1) = 50, beta 2+ = 0.
  Beta: (v) => clampScore(100 - v * 50),
  // Peaks at 60 (healthy uptrend) and falls off toward oversold / overbought.
  RSI: (v) => clampScore(100 - Math.abs(v - 60) * 2.5),
  // Log scale: 10K shares/day = 0, 1M = 50, 100M+ = 100.
  'Average Volume': (v) => (v > 0 ? clampScore((Math.log10(v) - 4) * 25) : 0),
};

/** Valuation multiples that are meaningless when zero or negative. */
const POSITIVE_ONLY_METRICS = new Set(['P/E', 'Forward P/E', 'P/B', 'PEG']);

/** Returns a metric's 0–100 score, or null if it is missing or not meaningful. */
export function getMetricScore(metrics: StockMetrics, metric: string): number | null {
  const normalize = METRIC_NORMALIZERS[metric];
  const value = getNullableNumber(metrics, metric);
  if (!normalize || value === null) return null;
  if (POSITIVE_ONLY_METRICS.has(metric) && value <= 0) return null;
  if (metric === 'D/E' && value < 0) return null;
  return normalize(value);
}

function getFactorBoosts(metrics: StockMetrics): FactorBoosts {
  const roe = getNullableNumber(metrics, 'ROE');
  const de = getNullableNumber(metrics, 'D/E');
  const pb = getNullableNumber(metrics, 'P/B');
  const peg = getNullableNumber(metrics, 'PEG');
  const gross = getNullableNumber(metrics, 'Gross Margin');
  const price = getNullableNumber(metrics, 'Current Price');
  const high = getNullableNumber(metrics, '52W High');
  const pFcf = getNullableNumber(metrics, 'P/FCF');
  const revenueGrowth = getNullableNumber(metrics, 'Revenue Growth');
  const earningsGrowth = getNullableNumber(metrics, 'Earnings Growth');
  const forwardPe = getNullableNumber(metrics, 'Forward P/E');
  const rsi = getNullableNumber(metrics, 'RSI');
  const beta = getNullableNumber(metrics, 'Beta');
  const dividend = getNullableNumber(metrics, 'Dividend Yield');
  const avgVolume = getNullableNumber(metrics, 'Average Volume');

  let value = 0;
  if (
    (pFcf !== null && pFcf > 0 && pFcf < 15) ||
    (pb !== null && pb > 0 && pb < 1.5 && roe !== null && roe > 15)
  ) {
    value = 20;
  } else if (pFcf !== null && pFcf > 0 && pFcf < 20) {
    value = 10;
  }

  let momentum = 0;
  if (price !== null && high !== null && high > 0) {
    if (
      price > 0.9 * high &&
      rsi !== null && rsi > 50 && rsi < 70 &&
      avgVolume !== null && avgVolume > 1_000_000 &&
      roe !== null && roe > 15
    ) {
      momentum = 20;
    } else if (price > 0.8 * high) {
      momentum = 10;
    }
  }

  let quality = 0;
  if (roe !== null && de !== null && de >= 0) {
    if (
      roe > 20 && de < 1 &&
      gross !== null && gross > 40 &&
      dividend !== null && dividend > 2 &&
      beta !== null && beta < 1
    ) {
      quality = 20;
    } else if (roe > 15 && de < 1.5) {
      quality = 10;
    }
  }

  let growth = 0;
  if (peg !== null && peg > 0) {
    if (
      peg < 1.5 &&
      revenueGrowth !== null && revenueGrowth > 10 &&
      earningsGrowth !== null && earningsGrowth > 10 &&
      forwardPe !== null && forwardPe > 0 && forwardPe < 25 &&
      de !== null && de >= 0 && de < 1
    ) {
      growth = 20;
    } else if (peg < 2) {
      growth = 10;
    }
  }

  return { value, momentum, quality, growth };
}

export function processStock(
  metrics: StockMetrics,
  weights?: ScoringWeights | null,
  selectedMetrics?: string[] | null,
  logic?: LogicConfig | null
): ProcessedResult {
  const w = weights ?? DEFAULT_WEIGHTS;
  const selected = selectedMetrics ?? Object.keys(w);
  const lg = logic ?? DEFAULT_LOGIC;

  // Missing metrics are left out entirely, so the base score is the weighted
  // average of the metrics we actually have.
  let weightedSum = 0;
  let availableWeight = 0;
  let available = 0;
  for (const metric of selected) {
    const score = getMetricScore(metrics, metric);
    if (score === null) continue;
    const weight = w[metric] ?? 0;
    available += 1;
    weightedSum += score * weight;
    availableWeight += weight;
  }
  const baseScore = availableWeight > 0 ? weightedSum / availableWeight : 0;
  const dataCoverage = { available, total: selected.length };
  const isDataLimited = available < selected.length / 2;

  const flags: string[] = [];
  const positives: string[] = [];
  const risks: string[] = [];
  let boostTotal = 0;
  for (const [flag, { enabled, boost }] of Object.entries(lg)) {
    if (!enabled || !CONDITIONS[flag]?.(metrics)) continue;
    flags.push(flag);
    boostTotal += boost;
    if (boost < 0) {
      risks.push(`${flag} (${boost}%)`);
    } else {
      positives.push(getFlagDescription(flag, metrics));
    }
  }

  if (positives.length === 0) {
    positives.push(isDataLimited ? LIMITED_DATA_MESSAGE : 'No notable strengths flagged.');
  }
  if (risks.length === 0) {
    risks.push(isDataLimited ? LIMITED_DATA_MESSAGE : 'Low risks based on available metrics.');
  }

  const factorBoosts = getFactorBoosts(metrics);
  const factorBoostTotal = Object.values(factorBoosts).reduce((a, b) => a + b, 0);

  return {
    base_score: baseScore,
    final_score: baseScore + baseScore * (boostTotal / 100) + factorBoostTotal,
    flags,
    positives,
    risks: risks.join(', '),
    factor_boosts: factorBoosts,
    metrics,
    cap_category: getCapCategory(metrics['Market Cap']),
    data_coverage: dataCoverage,
  };
}

export const NEGATIVE_FLAGS = new Set([
  'Value Trap',
  'High-Risk Growth',
  'Debt Burden',
]);

export const FLAG_NAMES = Object.keys(CONDITIONS);
