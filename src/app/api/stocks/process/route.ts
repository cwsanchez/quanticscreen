import { NextRequest, NextResponse } from 'next/server';
import { getUniverseMetrics, getUniverseSectors } from '@/lib/market-cache';
import { processStock, PRESETS, DEFAULT_WEIGHTS, DEFAULT_METRICS } from '@/lib/processor';
import { buildPeers, scoreFactors } from '@/lib/factors';
import type { LogicConfig, ProcessedResult, ScoringWeights, ScreenerResult } from '@/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const preset = request.nextUrl.searchParams.get('preset') ?? 'Overall';

  try {
    const allMetrics = await getUniverseMetrics();
    const logic: LogicConfig = PRESETS[preset] ?? PRESETS.Overall;

    const peers = buildPeers(allMetrics);
    const results: ScreenerResult[] = allMetrics.map((m) => ({
      ...processStock(m, DEFAULT_WEIGHTS, DEFAULT_METRICS, logic),
      factors: scoreFactors(m, peers).summary,
    }));

    results.sort((a, b) => b.final_score - a.final_score);

    const sectors = await getUniverseSectors(allMetrics);

    return NextResponse.json({ results, sectors });
  } catch (err) {
    console.error('Process error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { weights, metrics: selectedMetrics, logic } = body as {
      weights: ScoringWeights;
      metrics: string[];
      logic: LogicConfig;
    };

    const allMetrics = await getUniverseMetrics();

    const results: ProcessedResult[] = allMetrics.map((m) =>
      processStock(
        m,
        weights ?? DEFAULT_WEIGHTS,
        selectedMetrics ?? DEFAULT_METRICS,
        logic ?? PRESETS.Overall
      )
    );

    results.sort((a, b) => b.final_score - a.final_score);

    return NextResponse.json({ results });
  } catch (err) {
    console.error('Custom process error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
