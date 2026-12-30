import { describe, expect, it } from 'vitest';
import { getAnalystSentiment, isValidTicker, mapQuoteToMetrics } from '@/lib/yahoo';

const map = (quote: object) => mapQuoteToMetrics('TEST', quote, null);

describe('isValidTicker', () => {
  it.each(['AAPL', 'aapl', ' msft ', 'BRK-B', 'BRK.B', '^GSPC', '0700.HK'])('accepts "%s"', (t) => {
    expect(isValidTicker(t)).toBe(true);
  });

  it.each(['', '   ', 'A B', 'AAPL;DROP', '../etc', 'AAPL?x=1', '<script>', 'ABCDEFGHIJKLM'])(
    'rejects "%s"',
    (t) => {
      expect(isValidTicker(t)).toBe(false);
    }
  );
});

describe('P/E', () => {
  it('uses trailingPE when positive', () => {
    expect(map({ summaryDetail: { trailingPE: 21.5 } })['P/E']).toBe(21.5);
  });

  it('falls back to price / trailing EPS', () => {
    const quote = {
      price: { regularMarketPrice: 100, marketCap: 1e9 },
      defaultKeyStatistics: { trailingEps: 5 },
    };
    expect(map(quote)['P/E']).toBe(20);
  });

  it.each([-4.2, 0, undefined])('is null (never the share price) when EPS is %s', (trailingEps) => {
    const quote = {
      price: { regularMarketPrice: 13.37, marketCap: 15e9 },
      defaultKeyStatistics: { trailingEps },
    };
    expect(map(quote)['P/E']).toBeNull();
  });

  it.each([-10, 0, NaN, Infinity])('rejects a trailingPE of %s', (trailingPE) => {
    expect(map({ summaryDetail: { trailingPE } })['P/E']).toBeNull();
  });
});

describe('P/B', () => {
  const price = { regularMarketPrice: 50 };

  it('prefers summaryDetail, then defaultKeyStatistics', () => {
    const defaultKeyStatistics = { priceToBook: 3, bookValue: 10 };
    expect(map({ price, summaryDetail: { priceToBook: 2 }, defaultKeyStatistics })['P/B']).toBe(2);
    expect(map({ price, defaultKeyStatistics })['P/B']).toBe(3);
  });

  it('falls back to price / book value', () => {
    expect(map({ price, defaultKeyStatistics: { bookValue: 20 } })['P/B']).toBe(2.5);
  });

  it('is null for missing or negative book value', () => {
    expect(map({ price })['P/B']).toBeNull();
    expect(map({ price, defaultKeyStatistics: { bookValue: -5 } })['P/B']).toBeNull();
  });
});

describe('PEG', () => {
  it('uses only a positive reported ratio', () => {
    expect(map({ defaultKeyStatistics: { pegRatio: 1.2 } }).PEG).toBe(1.2);
    expect(map({ defaultKeyStatistics: { pegRatio: -1.2 } }).PEG).toBeNull();
    expect(map({ defaultKeyStatistics: { pegRatio: 0 } }).PEG).toBeNull();
  });

  it('derives from P/E and earnings growth only when both are positive', () => {
    const summaryDetail = { trailingPE: 20 };
    const growth = (g: number) => ({ earningsQuarterlyGrowth: g });
    expect(map({ summaryDetail, defaultKeyStatistics: growth(0.25) }).PEG).toBeCloseTo(0.8);
    expect(map({ summaryDetail, defaultKeyStatistics: growth(-0.25) }).PEG).toBeNull();
    expect(map({ defaultKeyStatistics: growth(0.25) }).PEG).toBeNull();
  });
});

describe('analyst sentiment', () => {
  it.each([
    [1, 'Bullish'],
    [1.9, 'Bullish'],
    [2.2, 'Bullish'],
    [2.5, 'Neutral'],
    [3.2, 'Neutral'],
    [3.8, 'Bearish'],
    [null, null],
    [NaN, null],
    [0, null],
  ])('%s -> %s', (mean, expected) => {
    expect(getAnalystSentiment(mean)).toBe(expected);
  });

  it('is derived from recommendationMean', () => {
    expect(map({ financialData: { recommendationMean: 1.9 } }).Sentiment).toBe('Bullish');
  });
});

describe('mapQuoteToMetrics', () => {
  it('returns null for everything an empty payload lacks', () => {
    const { Ticker, quoteType, fetch_timestamp, ...rest } = map({});
    expect(Ticker).toBe('TEST');
    expect(quoteType).toBe('EQUITY');
    expect(Date.parse(fetch_timestamp ?? '')).not.toBeNaN();
    expect(Object.values(rest).every((v) => v === null)).toBe(true);
  });

  it('converts fractions to percentages and keeps real zeros', () => {
    const m = map({
      defaultKeyStatistics: { enterpriseValue: 1000 },
      financialData: { returnOnEquity: 0.25, revenueGrowth: 0, freeCashflow: -50, debtToEquity: 150 },
    });
    expect(m.ROE).toBe(25);
    expect(m['Revenue Growth']).toBe(0);
    expect(m['FCF % EV TTM']).toBe(-5);
    expect(m['D/E']).toBe(1.5);
    expect(m['P/FCF']).toBeNull();
  });
});
