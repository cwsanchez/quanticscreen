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

export type FactorKey = 'value' | 'growth' | 'quality' | 'momentum' | 'health';

/** Sector-relative 0–100 scores. `null` means there was no data to score. */
export interface FactorSummary {
  scores: Record<FactorKey, number | null>;
  /** Weighted average of the available factor scores. */
  composite: number | null;
  /** How many of the factors could be scored. */
  coverage: DataCoverage;
}

/** One metric's contribution to a factor score. */
export interface FactorMetric {
  label: string;
  unit: 'percent' | 'ratio';
  lower_is_better: boolean;
  /** The stock's value, or `null` if missing or not meaningful (e.g. negative P/E). */
  value: number | null;
  /** Median of the peer group. */
  median: number | null;
  /** 0–100, where higher is always better. `null` if the value is missing. */
  percentile: number | null;
  /** The stock's sector, or "All stocks" when too few sector peers report the metric. */
  peer_group: string;
  /** Stocks in the peer group that report the metric, including this one. */
  peer_count: number;
  universe_wide: boolean;
}

export interface FactorBreakdown {
  /** How many of the factor's metrics were available. */
  coverage: DataCoverage;
  metrics: FactorMetric[];
}

export interface FactorReport {
  summary: FactorSummary;
  breakdown: Record<FactorKey, FactorBreakdown>;
}

/** A row of `GET /api/stocks/process`. */
export interface ScreenerResult extends ProcessedResult {
  factors: FactorSummary;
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
  /** `null` for ETFs and funds, when not requested, or if peers couldn't be loaded. */
  factors: FactorReport | null;
  history: PriceHistoryPoint[];
  /** Yahoo Finance failed, so the last stored metrics were returned instead. */
  stale: boolean;
  /** A refresh was requested too soon; the cached metrics were returned. */
  cooldown: boolean;
}

export type DataSource = 'SEC EDGAR' | 'Yahoo Finance';

export type VerificationStatus = 'match' | 'differs';

/** A single parsed SEC EDGAR XBRL fact. */
export interface EdgarFactPoint {
  value: number;
  periodEnd: string;
  periodStart?: string;
  filed: string;
  tag: string;
  form: string;
}

export interface EdgarAnnualRow {
  fiscalYear: number;
  label: string;
  periodEnd: string;
  revenue: EdgarFactPoint | null;
  netIncome: EdgarFactPoint | null;
  dilutedEps: EdgarFactPoint | null;
  dilutedShares: EdgarFactPoint | null;
  sharesOutstanding: EdgarFactPoint | null;
  stockholdersEquity: EdgarFactPoint | null;
  totalDebt: EdgarFactPoint | null;
  cash: EdgarFactPoint | null;
  operatingCashFlow: EdgarFactPoint | null;
  capex: EdgarFactPoint | null;
  freeCashFlow: EdgarFactPoint | null;
}

export interface EdgarTtm {
  revenue: EdgarFactPoint | null;
  netIncome: EdgarFactPoint | null;
  dilutedEps: EdgarFactPoint | null;
  dilutedShares: EdgarFactPoint | null;
  sharesOutstanding: EdgarFactPoint | null;
  stockholdersEquity: EdgarFactPoint | null;
  totalDebt: EdgarFactPoint | null;
  cash: EdgarFactPoint | null;
  operatingCashFlow: EdgarFactPoint | null;
  capex: EdgarFactPoint | null;
  freeCashFlow: EdgarFactPoint | null;
}

export interface EdgarFundamentals {
  cik: string;
  entityName: string;
  fetchedAt: string;
  annual: EdgarAnnualRow[];
  ttm: EdgarTtm;
}

/** A merged metric carrying provenance and optional cross-source verification. */
export interface MergedMetric {
  value: number | null;
  source: DataSource | null;
  asOf: string | null;
  filed?: string | null;
  tag?: string | null;
  verification?: VerificationStatus | null;
  yahooValue?: number | null;
}

export interface AnnualFundamentalsRow {
  fiscalYear: number;
  label: string;
  periodEnd: string;
  revenue: MergedMetric;
  netIncome: MergedMetric;
  dilutedEps: MergedMetric;
  dilutedShares: MergedMetric;
  sharesOutstanding: MergedMetric;
  stockholdersEquity: MergedMetric;
  totalDebt: MergedMetric;
  cash: MergedMetric;
  operatingCashFlow: MergedMetric;
  capex: MergedMetric;
  freeCashFlow: MergedMetric;
  revenueGrowthYoY: MergedMetric;
  netMargin: MergedMetric;
  fcfMargin: MergedMetric;
  roe: MergedMetric;
  debtToEquity: MergedMetric;
}

export interface StockFundamentals {
  ticker: string;
  cik: string | null;
  entityName: string | null;
  edgarAvailable: boolean;
  fetchedAt: string;
  annual: AnnualFundamentalsRow[];
  ttm: {
    revenue: MergedMetric;
    netIncome: MergedMetric;
    dilutedEps: MergedMetric;
    dilutedShares: MergedMetric;
    sharesOutstanding: MergedMetric;
    stockholdersEquity: MergedMetric;
    totalDebt: MergedMetric;
    cash: MergedMetric;
    operatingCashFlow: MergedMetric;
    capex: MergedMetric;
    freeCashFlow: MergedMetric;
    revenueGrowthYoY: MergedMetric;
    netMargin: MergedMetric;
    fcfMargin: MergedMetric;
    roe: MergedMetric;
    debtToEquity: MergedMetric;
  };
}

export type MetricUnit = 'currency' | 'eps' | 'shares' | 'percent' | 'ratio' | 'number';

export interface DataHealthMetric {
  key: string;
  label: string;
  category: 'Fundamentals' | 'Valuation' | 'Market & Risk';
  unit: MetricUnit;
  value: number | null;
  source: DataSource | null;
  asOf: string | null;
  filed?: string | null;
  tag?: string | null;
  missing: boolean;
  stale: boolean;
  verification?: VerificationStatus | null;
  yahooValue?: number | null;
}

export interface StockDataHealth {
  ticker: string;
  available: number;
  total: number;
  missingCount: number;
  staleCount: number;
  differsCount: number;
  edgarAvailable: boolean;
  yahooStale: boolean;
  edgarStale: boolean;
  metrics: DataHealthMetric[];
}

export type EdgarCacheStatus = 'cached' | 'not_loaded' | 'unavailable';

export interface OverallStockHealthRow {
  ticker: string;
  companyName: string | null;
  sector: string | null;
  available: number;
  total: number;
  coveragePct: number;
  missingCount: number;
  staleCount: number;
  differsCount: number;
  yahooAvailable: number;
  yahooTotal: number;
  yahooStale: boolean;
  edgarStatus: EdgarCacheStatus;
  edgarAsOf: string | null;
  edgarStale: boolean;
  lastFetch: string | null;
}

export interface OverallDataHealthResponse {
  generatedAt: string;
  summary: {
    totalStocks: number;
    avgCoveragePct: number;
    staleStocksCount: number;
    totalMissingMetrics: number;
    edgarCachedCount: number;
    edgarDiffersCount: number;
  };
  thresholds: {
    yahooStaleDays: number;
    edgarStaleMonths: number;
    verificationTolerancePct: number;
  };
  note: string;
  stocks: OverallStockHealthRow[];
}

/** Response body of `GET /api/stocks/fundamentals`. */
export interface StockFundamentalsResponse {
  fundamentals: StockFundamentals;
  edgarAvailable: boolean;
}
