import { NextResponse } from 'next/server';
import { getAllLatestMetrics } from '@/lib/db';
import { getCachedEdgarFundamentals } from '@/lib/edgar';
import { buildOverallDataHealth } from '@/lib/data-health';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const allMetrics = await getAllLatestMetrics();
    const report = buildOverallDataHealth(allMetrics, getCachedEdgarFundamentals);
    return NextResponse.json(report);
  } catch (err) {
    console.error('Data health error:', err);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
