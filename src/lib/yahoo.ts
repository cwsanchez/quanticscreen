import YahooFinance from 'yahoo-finance2';
import type { StockMetrics, PriceHistoryPoint } from '@/types';

/* eslint-disable @typescript-eslint/no-explicit-any */

const yahooFinance = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

export function isValidTicker(ticker: string): boolean {
  return /^[A-Z0-9^.-]{1,12}$/.test(ticker.trim().toUpperCase());
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function positive(value: unknown): number | null {
  const n = finite(value);
  return n !== null && n > 0 ? n : null;
}

function percent(value: unknown): number | null {
  const n = finite(value);
  return n === null ? null : n * 100;
}

/** Returns numerator / denominator, or null unless both are known and the denominator is > 0. */
function ratio(numerator: number | null, denominator: number | null): number | null {
  return numerator !== null && denominator !== null && denominator > 0
    ? numerator / denominator
    : null;
}

/** Yahoo's recommendationMean runs from 1.0 (Strong Buy) to 5.0 (Strong Sell). */
export function getAnalystSentiment(mean: number | null): string | null {
  if (mean === null || !Number.isFinite(mean) || mean < 1) return null;
  if (mean <= 2.2) return 'Bullish';
  if (mean <= 3.2) return 'Neutral';
  return 'Bearish';
}

/** Maps a raw Yahoo `quoteSummary` payload to our metrics. Missing values are `null`. */
export function mapQuoteToMetrics(
  ticker: string,
  quote: any,
  rsi: number | null
): StockMetrics {
  const price = quote.price ?? {};
  const summary = quote.summaryDetail ?? {};
  const keyStats = quote.defaultKeyStatistics ?? {};
  const financial = quote.financialData ?? {};
  const profile = quote.assetProfile ?? {};

  // Yahoo returns the security type on the `price` module (`EQUITY`, `ETF`,
  // `MUTUALFUND`, `INDEX`, etc.). We use this to keep ETFs/funds out of the
  // fundamental screener while still allowing search + detail pages.
  const quoteType =
    typeof price.quoteType === 'string' ? price.quoteType.toUpperCase() : 'EQUITY';

  const currentPrice = positive(price.regularMarketPrice);
  const marketCap = positive(price.marketCap);
  const ev = finite(keyStats.enterpriseValue);
  const freeCashflow = finite(financial.freeCashflow);
  const ebitda = finite(financial.ebitda);

  // Loss-making companies have no meaningful P/E, so never derive one from EPS <= 0.
  const pe =
    positive(summary.trailingPE) ?? ratio(currentPrice, positive(keyStats.trailingEps));

  const pb =
    finite(summary.priceToBook) ??
    finite(keyStats.priceToBook) ??
    ratio(currentPrice, positive(keyStats.bookValue));

  const reportedPeg = finite(keyStats.pegRatio);
  const peg =
    reportedPeg !== null
      ? positive(reportedPeg)
      : ratio(pe, percent(keyStats.earningsQuarterlyGrowth));

  const debtToEquity = finite(financial.debtToEquity);
  const analystMean = finite(financial.recommendationMean);

  return {
    Ticker: ticker,
    'Company Name': price.longName ?? price.shortName ?? null,
    Industry: profile.industry ?? null,
    Sector: profile.sector ?? null,
    quoteType,
    'P/E': pe,
    ROE: percent(financial.returnOnEquity),
    'D/E': debtToEquity === null ? null : debtToEquity / 100,
    'P/B': pb,
    PEG: peg,
    'Gross Margin': percent(financial.grossMargins),
    'Net Profit Margin': percent(financial.profitMargins),
    'FCF % EV TTM': percent(ratio(freeCashflow, ev)),
    'EBITDA % EV TTM': percent(ratio(ebitda, ev)),
    'Current Price': currentPrice,
    '52W High': finite(summary.fiftyTwoWeekHigh),
    '52W Low': finite(summary.fiftyTwoWeekLow),
    'Market Cap': marketCap,
    EV: ev,
    'Total Cash': finite(financial.totalCash),
    'Total Debt': finite(financial.totalDebt),
    'FCF Actual': freeCashflow,
    'EBITDA Actual': ebitda,
    'P/FCF': ratio(marketCap, freeCashflow),
    Beta: finite(summary.beta),
    'Dividend Yield': percent(summary.dividendYield),
    'Average Volume': finite(price.averageDailyVolume3Month) ?? finite(summary.averageVolume),
    RSI: rsi,
    'Revenue Growth': percent(financial.revenueGrowth),
    'Earnings Growth': percent(financial.earningsGrowth),
    'Forward P/E': finite(summary.forwardPE),
    'Analyst Rating': financial.recommendationKey ?? null,
    'Analyst Mean': analystMean,
    'Target Price': finite(financial.targetMeanPrice),
    Sentiment: getAnalystSentiment(analystMean),
    fetch_timestamp: new Date().toISOString(),
  };
}

export async function fetchStockMetrics(
  ticker: string
): Promise<StockMetrics | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const quote: any = await yahooFinance.quoteSummary(ticker, {
        modules: [
          'price',
          'summaryDetail',
          'defaultKeyStatistics',
          'financialData',
          'assetProfile',
        ],
      });

      let rsi: number | null = null;
      try {
        const hist: any = await yahooFinance.chart(ticker, {
          period1: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000)
            .toISOString()
            .split('T')[0],
          interval: '1d',
        });
        const closes: number[] =
          (hist.quotes ?? [])
            .map((q: any) => q.close)
            .filter((c: any) => c != null) ?? [];
        if (closes.length >= 14) {
          const deltas: number[] = [];
          for (let i = 1; i < closes.length; i++) {
            deltas.push(closes[i] - closes[i - 1]);
          }
          const gains = deltas.map((d) => (d > 0 ? d : 0));
          const losses = deltas.map((d) => (d < 0 ? -d : 0));
          const period = 14;
          let avgGain =
            gains.slice(0, period).reduce((a, b) => a + b, 0) / period;
          let avgLoss =
            losses.slice(0, period).reduce((a, b) => a + b, 0) / period;
          for (let i = period; i < gains.length; i++) {
            avgGain = (avgGain * (period - 1) + gains[i]) / period;
            avgLoss = (avgLoss * (period - 1) + losses[i]) / period;
          }
          const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
          rsi = 100 - 100 / (1 + rs);
        }
      } catch {
        // RSI calculation failed
      }

      return mapQuoteToMetrics(ticker, quote, rsi);
    } catch (err) {
      console.error("Attempt %s failed for %s:", attempt + 1, ticker, err);
      if (attempt < 1) {
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  }
  return null;
}

export type HistoryRange = '1D' | '1W' | '1M' | '3M' | '6M' | '1Y' | '5Y' | 'Max';

type YahooInterval = '1m' | '5m' | '15m' | '30m' | '1h' | '1d' | '1wk' | '1mo';

interface RangeSpec {
  interval: YahooInterval;
  /** Days back from now. null = since 1970 (max). */
  days: number | null;
  /** Whether the returned points are intraday (include time component). */
  intraday: boolean;
}

const RANGE_SPECS: Record<HistoryRange, RangeSpec> = {
  '1D': { interval: '5m', days: 2, intraday: true },
  '1W': { interval: '30m', days: 7, intraday: true },
  '1M': { interval: '1d', days: 35, intraday: false },
  '3M': { interval: '1d', days: 95, intraday: false },
  '6M': { interval: '1d', days: 190, intraday: false },
  '1Y': { interval: '1d', days: 370, intraday: false },
  '5Y': { interval: '1wk', days: 365 * 5 + 10, intraday: false },
  Max: { interval: '1mo', days: null, intraday: false },
};

export async function fetchPriceHistory(
  ticker: string,
  period: string = '1Y'
): Promise<PriceHistoryPoint[]> {
  const normalized = normalizeRange(period);
  const spec = RANGE_SPECS[normalized];
  const startDate = spec.days == null
    ? new Date('1970-01-01')
    : new Date(Date.now() - spec.days * 24 * 60 * 60 * 1000);

  try {
    const result: any = await yahooFinance.chart(ticker, {
      period1: startDate,
      interval: spec.interval,
    });

    if (!result.quotes || result.quotes.length === 0) return [];

    const points = result.quotes
      .filter((q: any) => q.close != null && q.date != null)
      .map((q: any) => {
        const iso = new Date(q.date).toISOString();
        return {
          date: spec.intraday ? iso : iso.split('T')[0],
          close: Number(Number(q.close).toFixed(2)),
        } satisfies PriceHistoryPoint;
      });

    if (normalized === '1D') {
      // Yahoo's 5m interval will include the last trading session even when
      // called on a weekend. Trim to the most recent trading day.
      return trimToMostRecentSession(points);
    }
    return points;
  } catch (err) {
    console.error("Failed to fetch history for %s (%s):", ticker, period, err);
    return [];
  }
}

function normalizeRange(period: string): HistoryRange {
  const aliases: Record<string, HistoryRange> = {
    '1d': '1D',
    '1w': '1W',
    '5d': '1W',
    '1m': '1M',
    '1mo': '1M',
    '3m': '3M',
    '6m': '6M',
    '1y': '1Y',
    '5y': '5Y',
    max: 'Max',
  };
  return aliases[period.toLowerCase()] ?? (period as HistoryRange) ?? '1Y';
}

function trimToMostRecentSession(points: PriceHistoryPoint[]): PriceHistoryPoint[] {
  if (points.length === 0) return points;
  const byDay = new Map<string, PriceHistoryPoint[]>();
  for (const p of points) {
    const d = p.date.slice(0, 10);
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d)!.push(p);
  }
  const days = [...byDay.keys()].sort();
  const lastDay = days[days.length - 1];
  return byDay.get(lastDay) ?? points;
}

// Quote types that we surface in the global search dropdown. Equities are the
// default flow, but users also want to look up ETFs (e.g. SMH, EUAD), index
// funds, and tradeable indices for context. The screener still filters these
// out separately so they don't pollute fundamental rankings.
const SEARCHABLE_QUOTE_TYPES = new Set([
  'EQUITY',
  'ETF',
  'MUTUALFUND',
  'INDEX',
]);

export async function searchTickers(
  query: string
): Promise<Array<{ symbol: string; name: string; type: string; exchange: string }>> {
  try {
    const results: any = await yahooFinance.search(query, { newsCount: 0 });
    return (results.quotes ?? [])
      .filter(
        (q: any) =>
          typeof q.symbol === 'string' &&
          q.symbol.length > 0 &&
          // Drop foreign-exchange suffixed symbols (e.g. NESN.SW). Yahoo's
          // index symbols start with `^` (e.g. ^GSPC) which we still want
          // to allow even though they aren't a "stock".
          (q.symbol.startsWith('^') || !q.symbol.includes('.')) &&
          SEARCHABLE_QUOTE_TYPES.has((q.quoteType ?? '').toUpperCase())
      )
      .slice(0, 10)
      .map((q: any) => ({
        symbol: q.symbol ?? '',
        name: q.longname ?? q.shortname ?? q.symbol ?? '',
        type: (q.quoteType ?? '').toString().toUpperCase(),
        exchange: q.exchange ?? '',
      }));
  } catch (err) {
    console.error('Search failed:', err);
    return [];
  }
}
