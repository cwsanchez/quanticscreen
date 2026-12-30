import { NextRequest, NextResponse } from 'next/server';
import { getCachedYahooFundamentals, getStockMetrics } from '@/lib/market-cache';
import { buildFundamentals } from '@/lib/fundamentals';
import { isValidTicker } from '@/lib/yahoo';
import type { StockFundamentalsResponse, StockMetrics, YahooFundamentals } from '@/types';

export const dynamic = 'force-dynamic';

async function loadCachedYahoo(ticker: string): Promise<StockMetrics | null> {
  try {
    const { metrics } = await getStockMetrics(ticker);
    return metrics;
  } catch {
    return null;
  }
}

async function loadCachedHistory(ticker: string): Promise<YahooFundamentals | null> {
  try {
    return await getCachedYahooFundamentals(ticker);
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const ticker =
    request.nextUrl.searchParams.get('ticker')?.trim().toUpperCase() ?? '';

  if (!isValidTicker(ticker)) {
    return NextResponse.json(
      { error: 'A valid ticker is required' },
      { status: 400 }
    );
  }

  try {
    const [history, yahoo] = await Promise.all([
      loadCachedHistory(ticker),
      loadCachedYahoo(ticker),
    ]);

    const fundamentals = buildFundamentals(ticker, history, yahoo);

    return NextResponse.json({
      fundamentals,
      fundamentalsAvailable: fundamentals.fundamentalsAvailable,
    } satisfies StockFundamentalsResponse);
  } catch (err) {
    console.error('Fundamentals endpoint error:', err);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
