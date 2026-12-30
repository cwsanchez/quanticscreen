import { NextRequest, NextResponse } from 'next/server';
import { fetchStockMetrics } from '@/lib/yahoo';
import {
  saveMetrics,
  getAllTickers,
  getLatestFetchTimes,
  getRecentlyViewedTickers,
  pruneOldMetrics,
  setMetadata,
} from '@/lib/db';
import { getLastCloseDate } from '@/lib/market';
import { sleep, randomInt } from '@/lib/utils';
import { PRIORITIZED_TICKERS } from '@/lib/tickers';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// Upper bounds per run. The handler runs once per weekday, so the refresh
// budget is generous and SOFT_TIME_BUDGET_MS is what usually ends a run.
const POPULATE_BUDGET = 15;
const REFRESH_BUDGET = 35;
// Recently viewed tickers jump the refresh queue. Kept well below the refresh
// budget so the rest of the database still rotates.
const RECENTLY_VIEWED_LIMIT = 10;
const YAHOO_SLEEP_MIN_MS = 3000;
const YAHOO_SLEEP_MAX_MS = 8000;
// Stop starting new fetches after this much wall-time has elapsed so the
// handler always returns before Vercel's maxDuration kills it.
const SOFT_TIME_BUDGET_MS = 270_000;

async function fetchAndStore(ticker: string): Promise<boolean> {
  try {
    const metrics = await fetchStockMetrics(ticker);
    return metrics !== null && (await saveMetrics(metrics)) !== null;
  } catch (e) {
    console.error(`Cron fetch error for ${ticker}:`, e);
    return false;
  }
}

/** Fetches tickers one by one until done or out of time. Returns how many were stored. */
async function fetchAll(tickers: string[], deadline: number): Promise<number> {
  let stored = 0;
  for (const ticker of tickers) {
    if (Date.now() >= deadline) break;
    if (await fetchAndStore(ticker)) stored += 1;
    await sleep(randomInt(YAHOO_SLEEP_MIN_MS, YAHOO_SLEEP_MAX_MS));
  }
  return stored;
}

/** Tickers not fetched since the last close: recently viewed first, then oldest data first. */
async function getRefreshQueue(existing: Set<string>): Promise<string[]> {
  const lastClose = getLastCloseDate().getTime();
  const recent = await getRecentlyViewedTickers(RECENTLY_VIEWED_LIMIT);
  const fetchTimes = await getLatestFetchTimes();
  const fetchedAt = (ticker: string) => new Date(fetchTimes.get(ticker) ?? 0).getTime();

  const byOldest = PRIORITIZED_TICKERS.filter((t) => existing.has(t)).sort(
    (a, b) => fetchedAt(a) - fetchedAt(b)
  );
  return [...new Set([...recent, ...byOldest])]
    .filter((t) => fetchedAt(t) < lastClose)
    .slice(0, REFRESH_BUDGET);
}

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const deadline = Date.now() + SOFT_TIME_BUDGET_MS;

  try {
    const existing = new Set(await getAllTickers());
    const missing = PRIORITIZED_TICKERS.filter((t) => !existing.has(t));

    const populated = await fetchAll(missing.slice(0, POPULATE_BUDGET), deadline);
    const refreshed = await fetchAll(await getRefreshQueue(existing), deadline);

    await pruneOldMetrics();
    await setMetadata('last_fetch_time', new Date().toISOString());

    return NextResponse.json({
      populated,
      refreshed,
      missing_remaining: missing.length - populated,
      message: `Populated ${populated} new, refreshed ${refreshed}.`,
    });
  } catch (err) {
    console.error('Cron error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
