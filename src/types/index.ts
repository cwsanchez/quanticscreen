export interface Stock {
  ticker: string;
  company_name: string;
  industry: string;
  sector: string;
  quote_type?: string | null;
}

/**
 * Yahoo Finance quote types we care about. We treat anything that is not
 * `EQUITY` (i.e. ETFs, mutual funds, indices, currencies, etc.) as "non-equity"
 * and exclude it from the screener since fundamental metrics like revenue
 * growth, ROE, P/E, etc. are either missing or meaningless for those.
 */
export type QuoteType =
  | 'EQUITY'
  | 'ETF'
  | 'MUTUALFUND'
  | 'INDEX'
  | 'CURRENCY'
  | 'CRYPTOCURRENCY'
  | 'FUTURE'
  | 'OPTION';

export interface MetricFetch {
  fetch_id: number;
  ticker: string;
  fetch_timestamp: string;
  pe: number | null;
  roe: number | null;
  de: number | null;
  pb: number | null;
  peg: number | null;
  gross_margin: number | null;
  net_profit_margin: number | null;
  fcf_ev: number | null;
  ebitda_ev: number | null;
  current_price: number | null;
  w52_high: number | null;
  w52_low: number | null;
  market_cap: number | null;
  ev: number | null;
  total_cash: number | null;
  total_debt: number | null;
  fcf_actual: number | null;
  ebitda_actual: number | null;
  p_fcf: number | null;
  beta: number | null;
  dividend_yield: number | null;
  avg_volume: number | null;
  rsi: number | null;
  revenue_growth: number | null;
  earnings_growth: number | null;
  forward_pe: number | null;
  analyst_rating: string | null;
  analyst_mean: number | null;
  target_price: number | null;
  sentiment: string | null;
}

/** `null` always means "not reported" — it must never be treated as zero. */
export interface StockMetrics {
  Ticker: string;
  'Company Name': string | null;
  Industry: string | null;
  Sector: string | null;
  /** Yahoo Finance quote type (EQUITY, ETF, MUTUALFUND, INDEX, ...). Optional
   *  for backward compatibility with cached/in-flight payloads. */
  quoteType?: string;
  'P/E': number | null;
  ROE: number | null;
  'D/E': number | null;
  'P/B': number | null;
  PEG: number | null;
  'Gross Margin': number | null;
  'Net Profit Margin': number | null;
  'FCF % EV TTM': number | null;
  'EBITDA % EV TTM': number | null;
  'Current Price': number | null;
  '52W High': number | null;
  '52W Low': number | null;
  'Market Cap': number | null;
  EV: number | null;
  'Total Cash': number | null;
  'Total Debt': number | null;
  'FCF Actual': number | null;
  'EBITDA Actual': number | null;
  'P/FCF': number | null;
  Beta: number | null;
  'Dividend Yield': number | null;
  'Average Volume': number | null;
  RSI: number | null;
  'Revenue Growth': number | null;
  'Earnings Growth': number | null;
  'Forward P/E': number | null;
  'Analyst Rating': string | null;
  'Analyst Mean': number | null;
  'Target Price': number | null;
  Sentiment: string | null;
  fetch_timestamp?: string;
  fetch_id?: number;
}

export interface FlagLogic {
  enabled: boolean;
  boost: number;
}

export type LogicConfig = Record<string, FlagLogic>;

export interface ScoringWeights {
  [metric: string]: number;
}

export interface ProcessorConfig {
  weights: ScoringWeights;
  metrics: string[];
  logic: LogicConfig;
}

export interface FactorBoosts {
  value: number;
  momentum: number;
  quality: number;
  growth: number;
}

/** How many of the metrics selected for scoring had a usable value. */
export interface DataCoverage {
  available: number;
  total: number;
}

export interface ProcessedResult {
  base_score: number;
  final_score: number;
  flags: string[];
  positives: string[];
  risks: string;
  factor_boosts: FactorBoosts;
  metrics: StockMetrics;
  cap_category: string;
  data_coverage: DataCoverage;
}

export interface PriceHistoryPoint {
  date: string;
  close: number;
}

export interface PresetConfig {
  name: string;
  weights: ScoringWeights;
  metrics: string[];
  logic: LogicConfig;
}

export interface UserPreset {
  id: string;
  user_id: string;
  name: string;
  config: ProcessorConfig;
  is_community: boolean;
  created_at: string;
  updated_at: string;
}

export interface Rankings {
  [key: string]: string;
}

/** Response body of `GET /api/stocks/fetch`. */
export interface StockFetchResponse {
  processed: ProcessedResult;
  history: PriceHistoryPoint[];
  /** Yahoo Finance failed, so the last stored metrics were returned instead. */
  stale: boolean;
  /** A refresh was requested too soon; the cached metrics were returned. */
  cooldown: boolean;
}
