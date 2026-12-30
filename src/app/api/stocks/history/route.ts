import { NextRequest, NextResponse } from 'next/server';
import { fetchPriceHistory, isValidTicker } from '@/lib/yahoo';
import { getPriceHistory, savePriceHistory } from '@/lib/db';

export const dynamic = 'force-dynamic';

const RANGES = new Set(['1D', '1W', '1M', '3M', '6M', '1Y', '5Y', 'MAX']);

// The database caches one year of daily closes per ticker. These ranges are
// subsets of it, so they can be served by trimming the cache to N days.
const CACHED_RANGE_DAYS: Record<string, number> = { '1M': 31, '3M': 92, '6M': 183, '1Y': 366 };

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
    const days = CACHED_RANGE_DAYS[range];
    if (days) {
      const cached = await getPriceHistory(ticker);
      if (cached && cached.length > 0) {
        const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const history = cached.filter((point) => point.date >= cutoff);
        return NextResponse.json({ history, range, fresh: false });
      }
    }

    const history = await fetchPriceHistory(ticker, range);
    // Only a full year may be cached; a shorter range would truncate the 1Y chart.
    if (range === '1Y' && history.length > 0) {
      await savePriceHistory(ticker, history);
    }
    return NextResponse.json({ history, range, fresh: true });
  } catch (err) {
    console.error('History endpoint error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
