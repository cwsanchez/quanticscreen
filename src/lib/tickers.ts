import universeData from '@/data/universe.json';

export const GICS_SECTORS = [
  'Information Technology',
  'Communication Services',
  'Consumer Discretionary',
  'Consumer Staples',
  'Health Care',
  'Financials',
  'Industrials',
  'Energy',
  'Materials',
  'Real Estate',
  'Utilities',
] as const;

export type GicsSector = (typeof GICS_SECTORS)[number];

export interface UniverseStock {
  ticker: string;
  name: string;
  sector: GicsSector;
}

/**
 * Built-in universe: the S&P 500 constituents (about 500 listings) spanning all
 * 11 GICS sectors. A full refresh takes about 20 seconds locally, inside the
 * cron's 45-second soft budget (see README).
 */
export const UNIVERSE_STOCKS: readonly UniverseStock[] =
  universeData.stocks as UniverseStock[];

/** Ordered list of ticker symbols in the curated built-in universe. */
export const UNIVERSE_TICKERS: string[] = UNIVERSE_STOCKS.map((s) => s.ticker);

/** Alias of the curated built-in universe for backward compatibility. */
export const DEFAULT_TICKERS: string[] = UNIVERSE_TICKERS;

export const UNIVERSE_TICKER_SET: ReadonlySet<string> = new Set(UNIVERSE_TICKERS);

export function isUniverseTicker(ticker: string): boolean {
  return UNIVERSE_TICKER_SET.has(ticker.trim().toUpperCase());
}
