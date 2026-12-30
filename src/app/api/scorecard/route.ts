import { NextRequest, NextResponse } from 'next/server';
import { buildPeers, isEquity, scoreFactors } from '@/lib/factors';
import {
  getCachedPriceHistory,
  getUniverseMetrics,
  mapWithConcurrency,
  UNIVERSE_CONCURRENCY,
} from '@/lib/market-cache';
import {
  BENCHMARK_SYMBOL,
  buildBacktestSummary,
  computeAllHorizonReturns,
  normalizePriceHistory,
  selectTopDecile,
} from '@/lib/scorecard';
import { isValidTicker } from '@/lib/validation';
import type {
  PriceHistoryPoint,
  ScorecardApiResponse,
  ScorecardStockRow,
} from '@/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const MAX_SCORECARD_EXTRA_TICKERS = 30;

function parseRequestedTickers(
  raw: string | null
): { ok: true; tickers: string[] } | { ok: false; error: string } {
  if (!raw || !raw.trim()) {
    return { ok: true, tickers: [] };
  }

  const pieces = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const unique: string[] = [];
  const seen = new Set<string>();

  for (const piece of pieces) {
    const normalized = piece.toUpperCase();
    if (!isValidTicker(normalized)) {
      return { ok: false, error: `Invalid ticker symbol: ${piece}` };
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      unique.push(normalized);
    }
  }

  return { ok: true, tickers: unique.slice(0, MAX_SCORECARD_EXTRA_TICKERS) };
}

/**
 * Computes the current top-decile factor scorecard vs SPY and returns 1Y price
 * histories for SPY, the top decile, and optional `?tickers=AAPL,MSFT,...`
 * (validated and capped at 30) so client-side forward snapshot and watchlist
 * tracking can run without N+1 requests.
 */
export async function GET(request: NextRequest) {
  const parsed = parseRequestedTickers(request.nextUrl.searchParams.get('tickers'));
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  try {
    const rawMetrics = await getUniverseMetrics();
    const equities = rawMetrics.filter(isEquity);
    const peers = buildPeers(equities);

    const scored = equities.map((m) => {
      const report = scoreFactors(m, peers);
      return {
        symbol: m.Ticker.trim().toUpperCase(),
        name: m['Company Name'],
        sector: m.Sector,
        price: m['Current Price'],
        compositeScore: report.summary.composite,
        fetchTimestamp: m.fetch_timestamp ?? null,
      };
    });

    const topDecileSelected = selectTopDecile(scored);
    const topDecileSymbols = topDecileSelected.map((s) => s.symbol);

    // Fetch 1Y daily history for SPY + top decile + requested tickers in one bounded batch
    const symbolsToFetch = [
      ...new Set([BENCHMARK_SYMBOL, ...topDecileSymbols, ...parsed.tickers]),
    ];

    const fetchedHistories = await mapWithConcurrency(
      symbolsToFetch,
      UNIVERSE_CONCURRENCY,
      async (symbol): Promise<[string, PriceHistoryPoint[]]> => {
        try {
          const { history } = await getCachedPriceHistory(symbol, '1Y');
          return [symbol, normalizePriceHistory(history)];
        } catch (err) {
          console.error("Scorecard price history fetch failed for %s:", symbol, err);
          return [symbol, []];
        }
      }
    );

    const historyMap = new Map<string, PriceHistoryPoint[]>(fetchedHistories);
    const spyHistory = historyMap.get(BENCHMARK_SYMBOL) ?? [];
    const priceAsOf =
      spyHistory.length > 0 ? spyHistory[spyHistory.length - 1].date : null;

    // Build tickerHistories map for all top-decile + requested tickers (excluding SPY unless requested)
    const tickerHistories: Record<string, PriceHistoryPoint[]> = {};
    const includedSymbols = new Set([...topDecileSymbols, ...parsed.tickers]);
    for (const symbol of includedSymbols) {
      tickerHistories[symbol] = historyMap.get(symbol) ?? [];
    }

    const topDecile: ScorecardStockRow[] = topDecileSelected.map((stock) => ({
      symbol: stock.symbol,
      name: stock.name,
      sector: stock.sector,
      compositeScore: stock.compositeScore,
      price: stock.price,
      returns: computeAllHorizonReturns(
        tickerHistories[stock.symbol],
        priceAsOf ?? undefined
      ),
    }));

    const backtest = buildBacktestSummary(
      topDecileSymbols,
      tickerHistories,
      spyHistory,
      priceAsOf ?? undefined
    );

    // Use latest universe fetch timestamp when available, otherwise current time
    let latestFetchMs = 0;
    for (const s of scored) {
      if (!s.fetchTimestamp) continue;
      const ms = Date.parse(s.fetchTimestamp);
      if (Number.isFinite(ms) && ms > latestFetchMs) {
        latestFetchMs = ms;
      }
    }
    const asOf =
      latestFetchMs > 0 ? new Date(latestFetchMs).toISOString() : new Date().toISOString();

    const body: ScorecardApiResponse = {
      asOf,
      priceAsOf,
      universeSize: equities.length,
      topDecileCount: topDecile.length,
      topDecile,
      backtest,
      spyHistory,
      tickerHistories,
    };

    return NextResponse.json(body, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    console.error('Scorecard route error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
