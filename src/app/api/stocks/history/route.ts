import { NextRequest, NextResponse } from 'next/server';
import { isValidTicker } from '@/lib/yahoo';
import { getCachedPriceHistory } from '@/lib/market-cache';

export const dynamic = 'force-dynamic';

const RANGES = new Set(['1D', '1W', '1M', '3M', '6M', '1Y', '5Y', 'MAX']);

export async function GET(request: NextRequest) {
  const ticker = request.nextUrl.searchParams.get('ticker')?.trim().toUpperCase() ?? '';
  const range = (request.nextUrl.searchParams.get('range') ?? '1Y').toUpperCase();

  if (!isValidTicker(ticker)) {
    return NextResponse.json({ error: 'A valid ticker is required' }, { status: 400 });
  }
  if (!RANGES.has(range)) {
    return NextResponse.json({ error: 'Invalid range' }, { status: 400 });
  }

  try {
    const result = await getCachedPriceHistory(ticker, range);
    return NextResponse.json(result);
  } catch (err) {
    console.error('History endpoint error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
