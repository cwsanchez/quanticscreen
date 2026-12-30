import { NextRequest, NextResponse } from 'next/server';
import { getCachedEdgarFundamentalsData, getStockMetrics } from '@/lib/market-cache';
import { mergeFundamentals } from '@/lib/fundamentals';
import { isValidTicker } from '@/lib/yahoo';
import type { EdgarFundamentals, StockFundamentalsResponse, StockMetrics } from '@/types';

export const dynamic = 'force-dynamic';

async function loadCachedYahoo(ticker: string): Promise<StockMetrics | null> {
  try {
    const { metrics } = await getStockMetrics(ticker);
    return metrics;
  } catch {
    return null;
  }
}

async function loadCachedEdgar(ticker: string): Promise<EdgarFundamentals | null> {
  try {
    return await getCachedEdgarFundamentalsData(ticker);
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
    const [edgar, yahoo] = await Promise.all([
      loadCachedEdgar(ticker),
      loadCachedYahoo(ticker),
    ]);

    const fundamentals = mergeFundamentals(ticker, edgar, yahoo);

    return NextResponse.json({
      fundamentals,
      edgarAvailable: edgar !== null,
    } satisfies StockFundamentalsResponse);
  } catch (err) {
    console.error('Fundamentals endpoint error:', err);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
