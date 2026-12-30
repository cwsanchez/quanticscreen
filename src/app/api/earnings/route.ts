import { NextRequest, NextResponse } from 'next/server';
import { fetchEarningsForTickers, type UpcomingEarningsInfo } from '@/lib/earnings';
import { getSnapshotDate } from '@/lib/snapshots';
import { isValidIsoDate, normalizeTicker } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export const MAX_EARNINGS_TICKERS = 50;

/**
 * Read-only Yahoo Finance earnings date proxy.
 * Accepts `?tickers=AAPL,MSFT` (and optional `&from=YYYY-MM-DD`).
 * Does not read from or write to any database.
 */
export async function GET(request: NextRequest) {
  const rawTickers = request.nextUrl.searchParams.get('tickers')?.trim() ?? '';
  const rawFrom = request.nextUrl.searchParams.get('from')?.trim();

  if (rawFrom && !isValidIsoDate(rawFrom)) {
    return NextResponse.json({ error: 'Invalid "from" date; expected YYYY-MM-DD.' }, { status: 400 });
  }

  if (!rawTickers) {
    return NextResponse.json(
      { status: 'ok', earnings: {} as Record<string, UpcomingEarningsInfo | null> },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const pieces = rawTickers
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (pieces.length === 0) {
    return NextResponse.json(
      { status: 'ok', earnings: {} as Record<string, UpcomingEarningsInfo | null> },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const tickers: string[] = [];
  const seen = new Set<string>();
  for (const piece of pieces) {
    const normalized = normalizeTicker(piece);
    if (!normalized) {
      return NextResponse.json({ error: `Invalid ticker symbol: ${piece}` }, { status: 400 });
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      tickers.push(normalized);
    }
  }

  if (tickers.length > MAX_EARNINGS_TICKERS) {
    return NextResponse.json(
      { error: `At most ${MAX_EARNINGS_TICKERS} tickers can be requested at once.` },
      { status: 400 }
    );
  }

  const fromDate = rawFrom ?? getSnapshotDate();
  const result = await fetchEarningsForTickers(tickers, fromDate);

  const earnings: Record<string, UpcomingEarningsInfo | null> = {};
  for (const [ticker, info] of result.byTicker.entries()) {
    earnings[ticker] = info;
  }

  return NextResponse.json(
    { status: result.status, earnings },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
