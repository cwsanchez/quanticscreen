import type { StockMetrics } from '@/types';

/** A stock for which Yahoo returned nothing but the ticker. */
const EMPTY_METRICS: StockMetrics = {
  Ticker: 'TEST',
  'Company Name': null,
  Industry: null,
  Sector: null,
  'P/E': null,
  ROE: null,
  'D/E': null,
  'P/B': null,
  PEG: null,
  'Gross Margin': null,
  'Net Profit Margin': null,
  'FCF % EV TTM': null,
  'EBITDA % EV TTM': null,
  'Current Price': null,
  '52W High': null,
  '52W Low': null,
  'Market Cap': null,
  EV: null,
  'Total Cash': null,
  'Total Debt': null,
  'FCF Actual': null,
  'EBITDA Actual': null,
  'P/FCF': null,
  Beta: null,
  'Dividend Yield': null,
  'Average Volume': null,
  RSI: null,
  'Revenue Growth': null,
  'Earnings Growth': null,
  'Forward P/E': null,
  'Analyst Rating': null,
  'Analyst Mean': null,
  'Target Price': null,
  Sentiment: null,
};

export function makeMetrics(overrides: Partial<StockMetrics> = {}): StockMetrics {
  return { ...EMPTY_METRICS, ...overrides };
}

/** Profitable, cheap and cash-rich: every positive flag applies. */
export const STRONG_STOCK = makeMetrics({
  'P/E': 12,
  ROE: 25,
  'D/E': 0.5,
  'P/B': 2,
  PEG: 1,
  'Gross Margin': 60,
  'Net Profit Margin': 20,
  'FCF % EV TTM': 6,
  'EBITDA % EV TTM': 8,
  'Current Price': 95,
  '52W High': 100,
  '52W Low': 60,
  'Market Cap': 50e9,
  'Total Cash': 10e9,
  'Total Debt': 5e9,
  'P/FCF': 14,
  Beta: 0.8,
  'Dividend Yield': 2.5,
  'Average Volume': 5e6,
  RSI: 60,
  'Revenue Growth': 15,
  'Earnings Growth': 20,
  'Forward P/E': 11,
});

/** Shaped like RIVN: losses, so no P/E or PEG, and a negative forward P/E. */
export const LOSS_MAKING_STOCK = makeMetrics({
  Ticker: 'RIVN',
  ROE: -60,
  'D/E': 0.9,
  'P/B': 3,
  'Gross Margin': -5,
  'Net Profit Margin': -70,
  'FCF % EV TTM': -10,
  'EBITDA % EV TTM': -20,
  'Current Price': 13,
  '52W High': 17,
  '52W Low': 9,
  'Market Cap': 15e9,
  'Forward P/E': -6,
});
