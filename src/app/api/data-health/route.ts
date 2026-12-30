import { NextResponse } from 'next/server';
import { getUniverseMetrics } from '@/lib/market-cache';
import { buildOverallDataHealth } from '@/lib/data-health';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  try {
    const allMetrics = await getUniverseMetrics();
    const report = buildOverallDataHealth(allMetrics, Date.now());
    return NextResponse.json(report);
  } catch (err) {
    console.error('Data health error:', err);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
