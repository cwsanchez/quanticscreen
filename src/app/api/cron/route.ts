import { NextRequest, NextResponse } from 'next/server';
import { warmUniverseCache } from '@/lib/market-cache';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Stop starting new fetches after 45 seconds so the cron handler always
// completes cleanly within Vercel Hobby's 60-second function duration limit.
const SOFT_TIME_BUDGET_MS = 45_000;

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await warmUniverseCache({
      timeBudgetMs: SOFT_TIME_BUDGET_MS,
      revalidate: true,
    });

    return NextResponse.json({
      refreshed: result.refreshed,
      failed: result.failed,
      universeSize: result.universeSize,
      refreshedAt: result.refreshedAt,
      timedOut: result.timedOut,
    });
  } catch (err) {
    console.error('Cron error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
