import { NextRequest, NextResponse } from 'next/server';
import { getLatestMetrics } from '@/lib/db';
import { fetchEdgarFundamentals } from '@/lib/edgar';
import { mergeFundamentals } from '@/lib/fundamentals';
import { isValidTicker } from '@/lib/yahoo';
import type { StockFundamentalsResponse, StockMetrics } from '@/types';

export const dynamic = 'force-dynamic';

async function loadStoredYahoo(ticker: string): Promise<StockMetrics | null> {
  try {
    return await getLatestMetrics(ticker, null);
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
      fetchEdgarFundamentals(ticker),
      loadStoredYahoo(ticker),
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
