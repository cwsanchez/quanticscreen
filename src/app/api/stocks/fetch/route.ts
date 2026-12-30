import { NextRequest, NextResponse } from 'next/server';
import { isValidTicker } from '@/lib/yahoo';
import {
  getCachedPriceHistory,
  getStockMetrics,
  getUniverseMetrics,
} from '@/lib/market-cache';
import { processStock, PRESETS, DEFAULT_WEIGHTS, DEFAULT_METRICS } from '@/lib/processor';
import { buildPeers, isEquity, scoreFactors } from '@/lib/factors';
import type {
  FactorReport,
  PriceHistoryPoint,
  StockFetchResponse,
  StockMetrics,
} from '@/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function loadHistory(ticker: string): Promise<PriceHistoryPoint[]> {
  try {
    const { history } = await getCachedPriceHistory(ticker, '1Y');
    return history;
  } catch (err) {
    console.error('Price history error:', err);
    return [];
  }
}

/** Scores a stock against the curated peer universe. The page still works if this fails. */
async function loadFactors(metrics: StockMetrics): Promise<FactorReport | null> {
  if (!isEquity(metrics)) return null;
  try {
    const universe = await getUniverseMetrics();
    const others = universe.filter((m) => m.Ticker !== metrics.Ticker);
    return scoreFactors(metrics, buildPeers([...others, metrics]));
  } catch (err) {
    console.error('Factor scoring error:', err);
    return null;
  }
}

export async function GET(request: NextRequest) {
  const ticker = request.nextUrl.searchParams.get('ticker')?.trim().toUpperCase() ?? '';
  const preset = request.nextUrl.searchParams.get('preset') ?? 'Overall';
  // The watchlist sidebar opts out so it doesn't load the peer universe once per pin.
  const includeFactors = request.nextUrl.searchParams.get('factors') !== 'false';
  const forceRefresh = request.nextUrl.searchParams.get('refresh') === 'true';

  if (!isValidTicker(ticker)) {
    return NextResponse.json({ error: 'A valid ticker is required' }, { status: 400 });
  }

  try {
    const { metrics, stale, cooldown } = await getStockMetrics(ticker, { forceRefresh });
    if (!metrics) {
      return NextResponse.json({ error: `No data found for ${ticker}` }, { status: 404 });
    }

    const [history, factors] = await Promise.all([
      loadHistory(ticker),
      includeFactors ? loadFactors(metrics) : null,
    ]);

    return NextResponse.json({
      processed: processStock(
        metrics,
        DEFAULT_WEIGHTS,
        DEFAULT_METRICS,
        PRESETS[preset] ?? PRESETS.Overall
      ),
      factors,
      history,
      stale,
      cooldown,
    } satisfies StockFetchResponse);
  } catch (err) {
    console.error('Fetch error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
