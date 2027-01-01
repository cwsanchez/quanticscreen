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

export type DataSource = 'Yahoo Finance';

export type VerificationStatus = 'match' | 'differs';

/** One fiscal-year (or trailing-twelve-month) fundamentals row from Yahoo Finance. */
export interface YahooFundamentalsPoint {
  periodEnd: string;
  revenue: number | null;
  netIncome: number | null;
  sharesOutstanding: number | null;
  stockholdersEquity: number | null;
  totalDebt: number | null;
  cash: number | null;
  operatingCashFlow: number | null;
  /** Capital spending as a positive amount. */
  capex: number | null;
  freeCashFlow: number | null;
}

export interface YahooFundamentals {
  fetchedAt: string;
  annual: YahooFundamentalsPoint[];
  ttm: YahooFundamentalsPoint | null;
  trailingEps: number | null;
  sharesOutstanding: number | null;
}

/** A metric value with its source and as-of date. */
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
  entityName: string | null;
  /** True when Yahoo returned annual or trailing fundamentals. */
  fundamentalsAvailable: boolean;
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
  fundamentalsAvailable: boolean;
  yahooStale: boolean;
  metrics: DataHealthMetric[];
}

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
  lastFetch: string | null;
}

export interface OverallDataHealthResponse {
  generatedAt: string;
  summary: {
    totalStocks: number;
    avgCoveragePct: number;
    staleStocksCount: number;
    totalMissingMetrics: number;
  };
  thresholds: {
    yahooStaleDays: number;
    periodStaleMonths: number;
  };
  note: string;
  stocks: OverallStockHealthRow[];
}

/** Response body of `GET /api/stocks/fundamentals`. */
export interface StockFundamentalsResponse {
  fundamentals: StockFundamentals;
  fundamentalsAvailable: boolean;
}

export type ConvictionLevel = 'low' | 'medium' | 'high';

export interface ThesisNote {
  ticker: string;
  thesis: string;
  target_price: number | null;
  conviction: ConvictionLevel;
  tags: string[];
  created_at: string;
  updated_at: string;
}

export interface StoredScoreSnapshot {
  price: number | null;
  w52_high: number | null;
  w52_low: number | null;
  overall: number | null;
  value: number | null;
  growth: number | null;
  quality: number | null;
  momentum: number | null;
  health: number | null;
}

export type ScreenerDataset =
  | 'All'
  | 'Large Cap'
  | 'Mid Cap'
  | 'Small Cap'
  | 'Value'
  | 'Growth'
  | 'Sector';

export type ScoreKey = 'composite' | FactorKey;

export type MinScores = Partial<Record<ScoreKey, number>>;

export type MetricFilterKey =
  | 'P/E'
  | 'Forward P/E'
  | 'PEG'
  | 'P/B'
  | 'ROE'
  | 'Gross Margin'
  | 'Net Profit Margin'
  | 'Revenue Growth'
  | 'Earnings Growth'
  | 'D/E'
  | 'FCF % EV TTM'
  | 'Dividend Yield'
  | 'Beta'
  | 'RSI'
  | 'Market Cap';

export interface MetricRange {
  min?: number;
  max?: number;
}

export type MetricFilters = Partial<Record<MetricFilterKey, MetricRange>>;

export interface ScreenerFilterState {
  preset: string;
  dataset: ScreenerDataset;
  selectedSector: string;
  search: string;
  excludeNegative: boolean;
  requireFlags: string[];
  flagMatch: 'Any' | 'All';
  minScores: MinScores;
  metricFilters: MetricFilters;
}

export interface SavedScreen {
  name: string;
  state: ScreenerFilterState;
  updated_at: string;
}

export interface SavedBuilderStrategy {
  name: string;
  config: ProcessorConfig;
  updated_at: string;
}

export interface LocalStoreData {
  version: 1;
  watchlist: string[];
  notes: Record<string, ThesisNote>;
  snapshots: Record<string, Record<string, StoredScoreSnapshot>>;
  migratedLegacyWatchlist?: boolean;
  savedScreens?: SavedScreen[];
  screenerState?: ScreenerFilterState;
  savedStrategies?: SavedBuilderStrategy[];
  migratedLegacyConfigs?: boolean;
}

export interface ImportSummary {
  watchlistCount: number;
  notesCount: number;
  snapshotDays: number;
  savedScreensCount?: number;
  savedStrategiesCount?: number;
}

export interface ScoreSnapshot {
  ticker: string;
  snapshot_date: string;
  price: number | null;
  w52_high: number | null;
  w52_low: number | null;
  overall_score: number | null;
  value_score: number | null;
  growth_score: number | null;
  quality_score: number | null;
  momentum_score: number | null;
  health_score: number | null;
  created_at?: string;
}

export interface FactorDeltas {
  value: number | null;
  growth: number | null;
  quality: number | null;
  momentum: number | null;
  health: number | null;
}

export interface DigestScoreChange {
  ticker: string;
  companyName: string | null;
  latestOverall: number | null;
  previousOverall: number | null;
  overallDelta: number | null;
  latestFactors: Record<FactorKey, number | null>;
  factorDeltas: FactorDeltas;
}

export interface DigestExtreme {
  ticker: string;
  companyName: string | null;
  kind: 'high' | 'low';
  price: number;
  level: number;
  pctFromLevel: number;
  isNew: boolean;
}

export interface DigestBigMove {
  ticker: string;
  companyName: string | null;
  currentPrice: number;
  previousPrice: number;
  changePct: number;
}

export interface DigestEarningsItem {
  ticker: string;
  companyName: string | null;
  earningsDate: string;
  earningsDateEnd: string | null;
  daysUntil: number;
  isEstimate: boolean;
}

export interface DigestDataFlag {
  ticker: string;
  companyName: string | null;
  noMetrics: boolean;
  stale: boolean;
  lastFetch: string | null;
  missingCount: number;
  totalMetrics: number;
  missingPrice: boolean;
  reasons: string[];
}

export type TargetCrossing = 'above' | 'below' | null;

export interface DigestThesisComparison {
  ticker: string;
  companyName: string | null;
  conviction: ConvictionLevel;
  targetPrice: number;
  currentPrice: number | null;
  previousPrice: number | null;
  /** (currentPrice - targetPrice) / targetPrice * 100. Negative = below target. */
  pctVsTarget: number | null;
  crossed: TargetCrossing;
  tags: string[];
  updatedAt: string;
}

export type EarningsAvailability = 'ok' | 'partial' | 'unavailable';

export interface DailyDigestResponse {
  digestDate: string;
  latestSnapshotDate: string | null;
  previousSnapshotDate: string | null;
  todaySnapshotSaved: boolean;
  watchlistCount: number;
  thesisCount: number;
  universeCount: number;
  hasPreviousSnapshot: boolean;
  earningsStatus: EarningsAvailability;
  thresholds: {
    highLowTolerancePct: number;
    bigMoveThresholdPct: number;
    yahooStaleDays: number;
    missingMetricsThreshold: number;
  };
  counts: {
    scoreChanges: number;
    fiftyTwoWeekExtremes: number;
    bigMoves: number;
    upcomingEarnings: number;
    dataFlags: number;
    thesisComparisons: number;
    targetCrossings: number;
  };
  scoreChanges: DigestScoreChange[];
  fiftyTwoWeekExtremes: DigestExtreme[];
  bigMoves: DigestBigMove[];
  upcomingEarnings: DigestEarningsItem[];
  dataFlags: DigestDataFlag[];
  thesisComparisons: DigestThesisComparison[];
}

export type ScorecardHorizon = '1M' | '3M' | '6M' | '12M';

export type HorizonReturnsMap = Record<ScorecardHorizon, number | null>;

export interface ScorecardStockRow {
  symbol: string;
  name: string | null;
  sector: string | null;
  compositeScore: number;
  price: number | null;
  returns: HorizonReturnsMap;
}

export interface ScorecardHorizonSummary {
  horizon: ScorecardHorizon;
  topDecileReturn: number | null;
  spyReturn: number | null;
  excessReturn: number | null;
  hitRate: number | null;
  coveredCount: number;
  totalCount: number;
}

export interface PortfolioComparison {
  portfolioReturn: number | null;
  spyReturn: number | null;
  excessReturn: number | null;
  hitRate: number | null;
  beatCount: number;
  coveredCount: number;
  totalCount: number;
}

export interface ForwardHorizonEvaluation {
  horizon: ScorecardHorizon;
  status: 'elapsed' | 'pending';
  targetDate: string;
  daysRemaining: number;
  portfolioReturn: number | null;
  spyReturn: number | null;
  excessReturn: number | null;
  hitRate: number | null;
  coveredCount: number;
  totalCount: number;
}

export interface ForwardSnapshotEvaluation {
  snapshotDate: string;
  asOfDate: string;
  elapsedDays: number;
  universeCount: number;
  topDecileTickers: string[];
  sinceSnapshot: PortfolioComparison;
  perStockSinceSnapshot: Array<{
    symbol: string;
    snapshotScore: number | null;
    stockReturn: number | null;
    excessReturn: number | null;
  }>;
  horizons: Record<ScorecardHorizon, ForwardHorizonEvaluation>;
}

export interface IndexedGrowthPoint {
  date: string;
  portfolio: number | null;
  spy: number | null;
}

export interface ScorecardApiResponse {
  asOf: string;
  priceAsOf: string | null;
  universeSize: number;
  topDecileCount: number;
  topDecile: ScorecardStockRow[];
  backtest: ScorecardHorizonSummary[];
  spyHistory: PriceHistoryPoint[];
  tickerHistories: Record<string, PriceHistoryPoint[]>;
}
