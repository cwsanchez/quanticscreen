import { describe, expect, it } from 'vitest';
import {
  buildDailyDigest,
  comparePriceToTarget,
  detectTargetCrossing,
} from '@/lib/digest';
import type { UpcomingEarningsInfo } from '@/lib/earnings';
import {
  buildScoreSnapshots,
  buildSnapshotsFromScreenerResults,
  computePriceChangePct,
  diffScoreSnapshots,
  selectPreviousSnapshotDate,
} from '@/lib/snapshots';
import type { ScoreSnapshot, ScreenerResult, StockMetrics, ThesisNote } from '@/types';
import { makeMetrics, STRONG_STOCK } from './fixtures';

function makeSnapshot(overrides: Partial<ScoreSnapshot> = {}): ScoreSnapshot {
  return {
    ticker: 'AAPL',
    snapshot_date: '2026-12-29',
    price: 100,
    w52_high: 120,
    w52_low: 80,
    overall_score: 70,
    value_score: 65,
    growth_score: 72,
    quality_score: 80,
    momentum_score: 68,
    health_score: 65,
    ...overrides,
  };
}

function makeNote(overrides: Partial<ThesisNote> = {}): ThesisNote {
  return {
    ticker: 'AAPL',
    thesis: 'Strong ecosystem moat and recurring services growth.',
    target_price: 150,
    conviction: 'high',
    tags: ['compounder', 'services'],
    created_at: '2026-12-01T12:00:00.000Z',
    updated_at: '2026-12-15T12:00:00.000Z',
    ...overrides,
  };
}

describe('snapshot selection and diffing', () => {
  it('selectPreviousSnapshotDate ignores today and future dates', () => {
    expect(selectPreviousSnapshotDate([], '2026-12-30')).toBeNull();
    expect(
      selectPreviousSnapshotDate([makeSnapshot({ snapshot_date: '2026-12-30' })], '2026-12-30')
    ).toBeNull();
    expect(
      selectPreviousSnapshotDate(
        [
          makeSnapshot({ snapshot_date: '2026-12-31' }),
          makeSnapshot({ snapshot_date: '2026-12-30' }),
          makeSnapshot({ snapshot_date: '2026-12-28' }),
          makeSnapshot({ snapshot_date: '2026-12-25' }),
        ],
        '2026-12-30'
      )
    ).toBe('2026-12-28');
  });

  it('diffs overall, factor scores, and price change accurately', () => {
    const prev = makeSnapshot({
      snapshot_date: '2026-12-29',
      price: 100,
      overall_score: 60.2,
      value_score: 50,
      growth_score: 70,
      quality_score: 80,
      momentum_score: 40,
      health_score: 61,
    });
    const latest = makeSnapshot({
      snapshot_date: '2026-12-30',
      price: 105,
      overall_score: 66.5,
      value_score: 55.3,
      growth_score: 65,
      quality_score: 80,
      momentum_score: 52.4,
      health_score: 79.8,
    });

    const diff = diffScoreSnapshots(latest, prev);
    expect(diff.overallDelta).toBe(6.3);
    expect(diff.factorDeltas).toEqual({
      value: 5.3,
      growth: -5,
      quality: 0,
      momentum: 12.4,
      health: 18.8,
    });
    expect(diff.priceChangePct).toBe(5);
  });

  it('keeps deltas null whenever either snapshot score is null (never 0)', () => {
    const prev = makeSnapshot({
      overall_score: null,
      value_score: 50,
      growth_score: null,
      quality_score: null,
    });
    const latest = makeSnapshot({
      snapshot_date: '2026-12-30',
      overall_score: 70,
      value_score: null,
      growth_score: 60,
      quality_score: null,
    });

    const diff = diffScoreSnapshots(latest, prev);
    expect(diff.overallDelta).toBeNull();
    expect(diff.factorDeltas.value).toBeNull();
    expect(diff.factorDeltas.growth).toBeNull();
    expect(diff.factorDeltas.quality).toBeNull();
  });

  it('returns null deltas when previous snapshot is missing', () => {
    const diff = diffScoreSnapshots(makeSnapshot({ snapshot_date: '2026-12-30' }), null);
    expect(diff.previousDate).toBeNull();
    expect(diff.overallDelta).toBeNull();
    expect(diff.priceChangePct).toBeNull();
    expect(Object.values(diff.factorDeltas).every((v) => v === null)).toBe(true);
  });

  it('computes price change % safely with missing or non-positive previous price', () => {
    expect(computePriceChangePct(110, 100)).toBe(10);
    expect(computePriceChangePct(null, 100)).toBeNull();
    expect(computePriceChangePct(110, null)).toBeNull();
    expect(computePriceChangePct(110, 0)).toBeNull();
    expect(computePriceChangePct(110, -5)).toBeNull();
  });

  it('buildScoreSnapshots scores equities with M2 factors and leaves ETFs/missing metrics null', () => {
    const snaps = buildScoreSnapshots(
      [
        makeMetrics({ Ticker: 'AAPL', ROE: 30, 'Current Price': 200 }),
        makeMetrics({ Ticker: 'MSFT', ROE: 20, 'Current Price': 400 }),
        makeMetrics({ Ticker: 'SPY', quoteType: 'ETF', 'Current Price': 500 }),
      ],
      '2026-12-30'
    );

    const byTicker = new Map(snaps.map((s) => [s.ticker, s]));
    expect(byTicker.get('AAPL')).toMatchObject({
      snapshot_date: '2026-12-30',
      price: 200,
      overall_score: 75,
      quality_score: 75,
      value_score: null,
    });
    expect(byTicker.get('MSFT')?.overall_score).toBe(25);
    expect(byTicker.get('SPY')).toMatchObject({
      price: 500,
      overall_score: null,
      value_score: null,
      quality_score: null,
    });
  });

  it('buildSnapshotsFromScreenerResults maps M2 factor scores cleanly', () => {
    const row = {
      metrics: makeMetrics({
        Ticker: 'aapl',
        'Current Price': 190,
        '52W High': 200,
        '52W Low': 150,
      }),
      factors: {
        composite: 72.5,
        scores: { value: 60, growth: 80, quality: 90, momentum: 60, health: null },
        coverage: { available: 4, total: 5 },
      },
    } as ScreenerResult;

    expect(buildSnapshotsFromScreenerResults([row], '2026-12-30')).toEqual([
      {
        ticker: 'AAPL',
        snapshot_date: '2026-12-30',
        price: 190,
        w52_high: 200,
        w52_low: 150,
        overall_score: 72.5,
        value_score: 60,
        growth_score: 80,
        quality_score: 90,
        momentum_score: 60,
        health_score: null,
      },
    ]);
  });
});

describe('price vs target helpers', () => {
  it('compares price below, above, and at target', () => {
    expect(comparePriceToTarget(90, 100)).toEqual({
      pctVsTarget: -10,
      direction: 'below',
      label: '10.0% below target',
    });
    expect(comparePriceToTarget(125, 100)).toEqual({
      pctVsTarget: 25,
      direction: 'above',
      label: '25.0% above target',
    });
    expect(comparePriceToTarget(100, 100)).toEqual({
      pctVsTarget: 0,
      direction: 'at',
      label: 'At target',
    });
    expect(comparePriceToTarget(null, 100)).toBeNull();
    expect(comparePriceToTarget(100, null)).toBeNull();
    expect(comparePriceToTarget(100, 0)).toBeNull();
  });

  it('detects above/below target crossings only when crossing occurs', () => {
    expect(detectTargetCrossing(95, 100, 100)).toBe('above');
    expect(detectTargetCrossing(105, 99, 100)).toBe('below');
    expect(detectTargetCrossing(105, 110, 100)).toBeNull();
    expect(detectTargetCrossing(90, 95, 100)).toBeNull();
    expect(detectTargetCrossing(null, 105, 100)).toBeNull();
  });
});

describe('buildDailyDigest', () => {
  const nowMs = Date.parse('2026-12-30T15:00:00.000Z');
  const freshFetch = '2026-12-30T10:00:00.000Z';
  const staleFetch = '2026-12-20T10:00:00.000Z';

  it('handles an empty watchlist and no thesis notes cleanly', () => {
    const digest = buildDailyDigest({
      digestDate: '2026-12-30',
      nowMs,
      watchlistTickers: [],
      thesisNotes: [],
      metricsByTicker: new Map(),
      snapshots: [],
    });

    expect(digest.universeCount).toBe(0);
    expect(digest.watchlistCount).toBe(0);
    expect(digest.thesisCount).toBe(0);
    expect(digest.hasPreviousSnapshot).toBe(false);
    expect(digest.counts).toEqual({
      scoreChanges: 0,
      fiftyTwoWeekExtremes: 0,
      bigMoves: 0,
      upcomingEarnings: 0,
      dataFlags: 0,
      thesisComparisons: 0,
      targetCrossings: 0,
    });
  });

  it('ignores today snapshot when selecting previous-day snapshot', () => {
    const todaySnap = makeSnapshot({
      ticker: 'AAPL',
      snapshot_date: '2026-12-30',
      price: 190,
      overall_score: 70,
    });
    const currentSnap = makeSnapshot({
      ticker: 'AAPL',
      snapshot_date: '2026-12-30',
      price: 210,
      overall_score: 85,
    });

    const digest = buildDailyDigest({
      digestDate: '2026-12-30',
      nowMs,
      watchlistTickers: ['AAPL'],
      thesisNotes: [],
      metricsByTicker: new Map([
        ['AAPL', makeMetrics({ ...STRONG_STOCK, Ticker: 'AAPL', 'Current Price': 210, fetch_timestamp: freshFetch })],
      ]),
      currentSnapshots: [currentSnap],
      snapshots: [todaySnap],
    });

    expect(digest.hasPreviousSnapshot).toBe(false);
    expect(digest.previousSnapshotDate).toBeNull();
    expect(digest.todaySnapshotSaved).toBe(true);
    expect(digest.scoreChanges).toEqual([]);
    expect(digest.bigMoves).toEqual([]);
  });

  it('compares live current scores against previous-day snapshot even when today snapshot exists', () => {
    const yesterday = makeSnapshot({
      ticker: 'AAPL',
      snapshot_date: '2026-12-29',
      price: 100,
      overall_score: 60,
      value_score: 50,
    });
    // Earlier snapshot from today should be ignored as the baseline!
    const earlierToday = makeSnapshot({
      ticker: 'AAPL',
      snapshot_date: '2026-12-30',
      price: 109,
      overall_score: 74,
      value_score: 65,
    });
    const liveCurrent = makeSnapshot({
      ticker: 'AAPL',
      snapshot_date: '2026-12-30',
      price: 110,
      overall_score: 75,
      value_score: 66,
    });

    const digest = buildDailyDigest({
      digestDate: '2026-12-30',
      nowMs,
      watchlistTickers: ['AAPL'],
      thesisNotes: [],
      metricsByTicker: new Map([
        ['AAPL', makeMetrics({ ...STRONG_STOCK, Ticker: 'AAPL', 'Current Price': 110, fetch_timestamp: freshFetch })],
      ]),
      currentSnapshots: [liveCurrent],
      snapshots: [yesterday, earlierToday],
    });

    expect(digest.hasPreviousSnapshot).toBe(true);
    expect(digest.previousSnapshotDate).toBe('2026-12-29');
    expect(digest.scoreChanges[0]?.overallDelta).toBe(15);
    expect(digest.bigMoves[0]?.changePct).toBe(10);
  });

  it('ranks score changes, 52W highs/lows, big moves, thesis crossings, flags, and earnings', () => {
    const metricsByTicker = new Map<string, StockMetrics>([
      [
        'AAPL',
        makeMetrics({
          ...STRONG_STOCK,
          Ticker: 'AAPL',
          'Company Name': 'Apple Inc.',
          'Current Price': 199.5,
          '52W High': 200,
          '52W Low': 140,
          fetch_timestamp: freshFetch,
        }),
      ],
      [
        'MSFT',
        makeMetrics({
          ...STRONG_STOCK,
          Ticker: 'MSFT',
          'Company Name': 'Microsoft Corp.',
          'Current Price': 301,
          '52W High': 450,
          '52W Low': 300,
          fetch_timestamp: freshFetch,
        }),
      ],
      [
        'NVDA',
        makeMetrics({
          ...STRONG_STOCK,
          Ticker: 'NVDA',
          'Company Name': 'NVIDIA Corp.',
          'Current Price': 120,
          '52W High': 150,
          '52W Low': 80,
          fetch_timestamp: staleFetch,
        }),
      ],
      [
        'SPARSE',
        makeMetrics({
          Ticker: 'SPARSE',
          'Company Name': 'Sparse Co',
          'Current Price': null,
          fetch_timestamp: freshFetch,
        }),
      ],
    ]);

    // Previous day snapshots (2026-12-29)
    const prevSnapshots: ScoreSnapshot[] = [
      makeSnapshot({
        ticker: 'AAPL',
        snapshot_date: '2026-12-29',
        price: 190,
        w52_high: 195,
        w52_low: 140,
        overall_score: 70,
        value_score: 60,
        momentum_score: 70,
      }),
      makeSnapshot({
        ticker: 'MSFT',
        snapshot_date: '2026-12-29',
        price: 330,
        w52_high: 450,
        w52_low: 300,
        overall_score: 80,
        value_score: 70,
        momentum_score: 60,
      }),
      makeSnapshot({
        ticker: 'NVDA',
        snapshot_date: '2026-12-29',
        price: 118,
        w52_high: 150,
        w52_low: 80,
        overall_score: 65,
        value_score: 50,
      }),
    ];

    // Live current scores (2026-12-30)
    const currentSnapshots: ScoreSnapshot[] = [
      makeSnapshot({
        ticker: 'AAPL',
        snapshot_date: '2026-12-30',
        price: 199.5,
        w52_high: 200,
        w52_low: 140,
        overall_score: 76, // +6
        value_score: 58,
        momentum_score: 82,
      }),
      makeSnapshot({
        ticker: 'MSFT',
        snapshot_date: '2026-12-30',
        price: 301,
        w52_high: 450,
        w52_low: 300,
        overall_score: 68, // -12 (biggest change)
        value_score: 75,
        momentum_score: 30,
      }),
      makeSnapshot({
        ticker: 'NVDA',
        snapshot_date: '2026-12-30',
        price: 120,
        w52_high: 150,
        w52_low: 80,
        overall_score: 65, // 0 change, identical factors -> excluded
        value_score: 50,
      }),
    ];

    // Watchlist has AAPL, MSFT, SPARSE, MISSING; Thesis notes add NVDA (union!)
    const thesisNotes: ThesisNote[] = [
      makeNote({ ticker: 'AAPL', target_price: 195, conviction: 'high' }), // crossed above (190 -> 199.5)
      makeNote({ ticker: 'MSFT', target_price: 320, conviction: 'medium' }), // crossed below (330 -> 301)
      makeNote({ ticker: 'NVDA', target_price: 150, conviction: 'low' }), // below target, no crossing
    ];

    const earningsByTicker = new Map<string, UpcomingEarningsInfo | null>([
      ['AAPL', { earningsDate: '2027-01-25', earningsDateEnd: null, isEstimate: true }],
      ['MSFT', { earningsDate: '2027-01-05', earningsDateEnd: '2027-01-07', isEstimate: false }],
      ['NVDA', { earningsDate: '2026-12-20', earningsDateEnd: null, isEstimate: false }], // past -> excluded
    ]);

    const digest = buildDailyDigest({
      digestDate: '2026-12-30',
      nowMs,
      watchlistTickers: ['AAPL', 'MSFT', 'SPARSE', 'MISSING'],
      thesisNotes,
      metricsByTicker,
      currentSnapshots,
      snapshots: prevSnapshots,
      earningsByTicker,
      earningsStatus: 'ok',
    });

    // Universe = watchlist ∪ notes = 5 unique stocks
    expect(digest.universeCount).toBe(5);
    expect(digest.watchlistCount).toBe(4);
    expect(digest.thesisCount).toBe(3);

    // 1. Score changes ranked by |overallDelta| desc; unchanged NVDA excluded
    expect(digest.scoreChanges.map((s) => s.ticker)).toEqual(['MSFT', 'AAPL']);
    expect(digest.scoreChanges[0]?.overallDelta).toBe(-12);
    expect(digest.scoreChanges[1]?.overallDelta).toBe(6);

    // 2. 52W extremes: AAPL new high, MSFT new low (both new, high ordered before low)
    expect(digest.fiftyTwoWeekExtremes.map((e) => [e.ticker, e.kind, e.isNew])).toEqual([
      ['AAPL', 'high', true],
      ['MSFT', 'low', true],
    ]);

    // 3. Big price moves: MSFT (-8.79%), AAPL (+5.0%), NVDA (+1.69% excluded)
    expect(digest.bigMoves.map((m) => m.ticker)).toEqual(['MSFT', 'AAPL']);
    expect(digest.bigMoves[0]?.changePct).toBeCloseTo(-8.79, 1);
    expect(digest.bigMoves[1]?.changePct).toBe(5);

    // 4. Upcoming earnings sorted soonest first, past dates excluded
    expect(digest.upcomingEarnings.map((e) => [e.ticker, e.daysUntil])).toEqual([
      ['MSFT', 6],
      ['AAPL', 26],
    ]);

    // 5. Data flags: MISSING (noMetrics), NVDA (stale), SPARSE (missing price + core metrics); AAPL/MSFT clean
    expect(digest.dataFlags.map((f) => f.ticker)).toEqual(['MISSING', 'NVDA', 'SPARSE']);
    expect(digest.dataFlags[0]?.reasons).toContain('Not fetched yet');
    expect(digest.dataFlags[1]?.stale).toBe(true);
    expect(digest.dataFlags[2]?.missingPrice).toBe(true);

    // 6. Thesis vs target & crossings: crossings first (most below target first), then non-crossings
    expect(digest.counts.targetCrossings).toBe(2);
    expect(digest.thesisComparisons.map((t) => [t.ticker, t.crossed])).toEqual([
      ['MSFT', 'below'],
      ['AAPL', 'above'],
      ['NVDA', null],
    ]);
  });
});
