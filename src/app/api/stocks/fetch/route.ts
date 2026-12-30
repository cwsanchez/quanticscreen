import { NextRequest, NextResponse } from 'next/server';
import { fetchStockMetrics, fetchPriceHistory, isValidTicker } from '@/lib/yahoo';
import {
  saveMetrics,
  getAllLatestMetrics,
  getLatestMetrics,
  savePriceHistory,
  getPriceHistory,
  touchStockView,
} from '@/lib/db';
import { processStock, PRESETS, DEFAULT_WEIGHTS, DEFAULT_METRICS } from '@/lib/processor';
import { buildPeers, isEquity, scoreFactors } from '@/lib/factors';
import type {
  FactorReport,
  PriceHistoryPoint,
  StockFetchResponse,
  StockMetrics,
} from '@/types';

export const dynamic = 'force-dynamic';

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const REFRESH_COOLDOWN_MS = 15 * 60 * 1000;

async function loadHistory(ticker: string): Promise<PriceHistoryPoint[]> {
  const cached = await getPriceHistory(ticker);
  if (cached) return cached;
  const history = await fetchPriceHistory(ticker);
  if (history.length > 0) await savePriceHistory(ticker, history);
  return history;
}

/** Scores a stock against every stored stock. The page still works if this fails. */
async function loadFactors(metrics: StockMetrics): Promise<FactorReport | null> {
  if (!isEquity(metrics)) return null;
  try {
    const universe = await getAllLatestMetrics();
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
  // The watchlist sidebar opts out so it doesn't load every stock once per pin.
  const includeFactors = request.nextUrl.searchParams.get('factors') !== 'false';
  const forceRefresh = request.nextUrl.searchParams.get('refresh') === 'true';

  if (!isValidTicker(ticker)) {
    return NextResponse.json({ error: 'A valid ticker is required' }, { status: 400 });
  }

  try {
    const cached = await getLatestMetrics(ticker, null);
    const cacheAgeMs = cached
      ? Date.now() - new Date(cached.fetch_timestamp ?? 0).getTime()
      : Infinity;
    const useCache = cacheAgeMs < (forceRefresh ? REFRESH_COOLDOWN_MS : CACHE_TTL_MS);

    const fetched = useCache ? null : await fetchStockMetrics(ticker);
    if (fetched) await saveMetrics(fetched);

    const metrics = fetched ?? cached;
    if (!metrics) {
      return NextResponse.json({ error: `No data found for ${ticker}` }, { status: 404 });
    }

    const [history, factors] = await Promise.all([
      loadHistory(ticker),
      includeFactors ? loadFactors(metrics) : null,
    ]);

    // Mark this ticker as recently viewed so the background cron prioritizes
    // keeping its metrics fresh. Don't fail the request if this fails.
    try {
      await touchStockView(ticker);
    } catch {
      /* ignore */
    }

    return NextResponse.json({
      processed: processStock(
        metrics,
        DEFAULT_WEIGHTS,
        DEFAULT_METRICS,
        PRESETS[preset] ?? PRESETS.Overall
      ),
      factors,
      history,
      stale: !useCache && !fetched,
      cooldown: useCache && forceRefresh,
    } satisfies StockFetchResponse);
  } catch (err) {
    console.error('Fetch error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
