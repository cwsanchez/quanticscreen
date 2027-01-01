import { describe, expect, it } from 'vitest';
import {
  LEGACY_CONFIGS_KEY,
  LEGACY_WATCHLIST_KEY,
  MAX_SAVED_NAME_LENGTH,
  MAX_SNAPSHOT_DAYS,
  STORAGE_KEY,
  STORAGE_VERSION,
  addWatchlistTicker,
  deleteBuilderStrategy,
  deleteNamedScreen,
  deleteThesisNote,
  exportStoreToJson,
  importStoreData,
  migrateLegacyBuilderConfigs,
  migrateLegacyWatchlist,
  readStore,
  recordDailySnapshot,
  removeWatchlistTicker,
  sanitizeStore,
  saveBuilderStrategy,
  saveNamedScreen,
  saveScreenerState,
  storedSnapshotsToList,
  toggleWatchlistTicker,
  upsertThesisNote,
  validateImportJson,
  type StorageLike,
} from '@/lib/local-store';
import { DEFAULT_LOGIC, DEFAULT_METRICS, DEFAULT_WEIGHTS } from '@/lib/processor';
import type { ScoreSnapshot, ScreenerFilterState } from '@/types';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function makeSnap(ticker: string, date: string, price = 100, overall: number | null = 75): ScoreSnapshot {
  return {
    ticker,
    snapshot_date: date,
    price,
    w52_high: 120,
    w52_low: 80,
    overall_score: overall,
    value_score: 70,
    growth_score: 80,
    quality_score: 75,
    momentum_score: 65,
    health_score: null,
  };
}

describe('local-store versioning and corrupt data fallback', () => {
  it('returns empty v1 defaults when storage is empty or unavailable (SSR)', () => {
    expect(readStore(null)).toEqual({
      version: STORAGE_VERSION,
      watchlist: [],
      notes: {},
      snapshots: {},
    });
    expect(readStore(createMemoryStorage())).toEqual({
      version: STORAGE_VERSION,
      watchlist: [],
      notes: {},
      snapshots: {},
    });
  });

  it('falls back to empty defaults on corrupt JSON or unsupported version', () => {
    const cases = [
      '{not valid json',
      'null',
      '[]',
      '"hello"',
      JSON.stringify({ version: 0, watchlist: ['AAPL'] }),
      JSON.stringify({ version: 99, watchlist: ['AAPL'] }),
      JSON.stringify({ watchlist: ['AAPL'] }),
    ];

    for (const raw of cases) {
      const storage = createMemoryStorage({ [STORAGE_KEY]: raw });
      expect(readStore(storage)).toEqual({
        version: STORAGE_VERSION,
        watchlist: [],
        notes: {},
        snapshots: {},
      });
    }
  });

  it('defensively sanitizes partial/dirty v1 payloads without turning missing metrics into 0', () => {
    const dirty = sanitizeStore({
      version: 1,
      watchlist: [' aapl ', 'AAPL', 'INVALID TICKER!', 123, 'msft'],
      notes: {
        aapl: {
          thesis: '  Great moat  ',
          target_price: -5,
          conviction: 'EXTREME',
          tags: ['  tech ', 'TECH', '', 42],
          created_at: 'not-a-date',
        },
        bad: { thesis: '', target_price: null, tags: [] },
      },
      snapshots: {
        'not-a-date': { AAPL: { price: 100 } },
        '2026-12-30': {
          aapl: {
            price: 150,
            w52_high: 'bad',
            w52_low: null,
            overall: Number.NaN,
            value: 60,
          },
        },
      },
    });

    expect(dirty.watchlist).toEqual(['AAPL', 'MSFT']);
    expect(Object.keys(dirty.notes)).toEqual(['AAPL']);
    expect(dirty.notes.AAPL).toMatchObject({
      ticker: 'AAPL',
      thesis: 'Great moat',
      target_price: null,
      conviction: 'medium',
      tags: ['tech'],
    });
    expect(dirty.snapshots['2026-12-30']?.AAPL).toEqual({
      price: 150,
      w52_high: null,
      w52_low: null,
      overall: null,
      value: 60,
      growth: null,
      quality: null,
      momentum: null,
      health: null,
    });
  });
});

describe('legacy qs_local_watchlist migration', () => {
  it('migrates legacy pins once and does not resurrect unpinned tickers', () => {
    const storage = createMemoryStorage({
      [LEGACY_WATCHLIST_KEY]: JSON.stringify(['aapl', 'MSFT', 'AAPL', 'bad ticker']),
    });

    const migrated = migrateLegacyWatchlist(storage);
    expect(migrated.watchlist).toEqual(['AAPL', 'MSFT']);
    expect(migrated.migratedLegacyWatchlist).toBe(true);

    // Unpin AAPL and MSFT
    removeWatchlistTicker('AAPL', storage);
    removeWatchlistTicker('MSFT', storage);
    expect(readStore(storage).watchlist).toEqual([]);

    // Re-running migration must NOT resurrect the legacy pins
    const afterReload = migrateLegacyWatchlist(storage);
    expect(afterReload.watchlist).toEqual([]);
  });

  it('merges legacy pins with existing v1 watchlist when not yet migrated', () => {
    const storage = createMemoryStorage({
      [LEGACY_WATCHLIST_KEY]: JSON.stringify(['MSFT', 'GOOGL']),
      [STORAGE_KEY]: JSON.stringify({
        version: 1,
        watchlist: ['AAPL', 'MSFT'],
        notes: {},
        snapshots: {},
      }),
    });

    const migrated = migrateLegacyWatchlist(storage);
    expect(migrated.watchlist).toEqual(['AAPL', 'MSFT', 'GOOGL']);
  });

  it('tolerates corrupt qs_local_watchlist JSON without throwing', () => {
    const storage = createMemoryStorage({ [LEGACY_WATCHLIST_KEY]: '{broken' });
    expect(migrateLegacyWatchlist(storage).watchlist).toEqual([]);
  });
});

describe('watchlist and thesis note CRUD', () => {
  it('adds, toggles, and removes watchlist tickers cleanly', () => {
    const storage = createMemoryStorage();
    addWatchlistTicker('aapl', storage);
    addWatchlistTicker('AAPL', storage);
    addWatchlistTicker('msft', storage);
    expect(readStore(storage).watchlist).toEqual(['AAPL', 'MSFT']);

    toggleWatchlistTicker('AAPL', storage);
    expect(readStore(storage).watchlist).toEqual(['MSFT']);

    toggleWatchlistTicker('NVDA', storage);
    expect(readStore(storage).watchlist).toEqual(['MSFT', 'NVDA']);
  });

  it('validates, creates, updates (preserving created_at), and deletes thesis notes', () => {
    const storage = createMemoryStorage();

    // Validation failures
    expect(
      upsertThesisNote('AAPL', { thesis: '', target_price: null, tags: [] }, storage).ok
    ).toBe(false);
    expect(
      upsertThesisNote('AAPL', { thesis: 'ok', target_price: -10, conviction: 'high' }, storage).ok
    ).toBe(false);
    expect(
      upsertThesisNote('AAPL', { thesis: 'ok', conviction: 'ultra' }, storage).ok
    ).toBe(false);

    // Create
    const created = upsertThesisNote(
      'aapl',
      {
        thesis: '  Services compounding  ',
        target_price: 225.5,
        conviction: 'high',
        tags: ['Compounder', 'compounder', '  Services  '],
      },
      storage,
      '2026-12-01T10:00:00.000Z'
    );
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(created.value).toEqual({
        ticker: 'AAPL',
        thesis: 'Services compounding',
        target_price: 225.5,
        conviction: 'high',
        tags: ['Compounder', 'Services'],
        created_at: '2026-12-01T10:00:00.000Z',
        updated_at: '2026-12-01T10:00:00.000Z',
      });
    }

    // Update preserves created_at and advances updated_at
    const updated = upsertThesisNote(
      'AAPL',
      {
        thesis: 'Updated thesis',
        target_price: 240,
        conviction: 'medium',
        tags: ['Quality'],
      },
      storage,
      '2026-12-15T12:00:00.000Z'
    );
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.value.created_at).toBe('2026-12-01T10:00:00.000Z');
      expect(updated.value.updated_at).toBe('2026-12-15T12:00:00.000Z');
    }

    // Delete
    deleteThesisNote('AAPL', storage);
    expect(readStore(storage).notes.AAPL).toBeUndefined();
  });
});

describe('once-per-day snapshots and history bound', () => {
  it('records at most once per calendar day without overwriting earlier snapshot', () => {
    const storage = createMemoryStorage();

    const first = recordDailySnapshot([makeSnap('AAPL', '2026-12-30', 100, 70)], '2026-12-30', storage);
    expect(first).toEqual({ saved: true, date: '2026-12-30', count: 1 });

    // Second call same day does nothing
    const second = recordDailySnapshot([makeSnap('AAPL', '2026-12-30', 150, 95)], '2026-12-30', storage);
    expect(second).toEqual({ saved: false, date: '2026-12-30', count: 0 });
    expect(readStore(storage).snapshots['2026-12-30']?.AAPL?.price).toBe(100);
    expect(readStore(storage).snapshots['2026-12-30']?.AAPL?.overall).toBe(70);

    // Next day saves cleanly
    const nextDay = recordDailySnapshot([makeSnap('AAPL', '2026-12-31', 110, 74)], '2026-12-31', storage);
    expect(nextDay).toEqual({ saved: true, date: '2026-12-31', count: 1 });
    expect(Object.keys(readStore(storage).snapshots).sort()).toEqual(['2026-12-30', '2026-12-31']);
    expect(storedSnapshotsToList(readStore(storage).snapshots)).toHaveLength(2);
  });

  it(`bounds snapshot history to the most recent ${MAX_SNAPSHOT_DAYS} days`, () => {
    const storage = createMemoryStorage();
    const start = Date.parse('2026-10-01T00:00:00.000Z');
    const totalDays = MAX_SNAPSHOT_DAYS + 8;

    for (let i = 0; i < totalDays; i++) {
      const date = new Date(start + i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      recordDailySnapshot([makeSnap('AAPL', date, 100 + i)], date, storage);
    }

    const dates = Object.keys(readStore(storage).snapshots).sort();
    expect(dates).toHaveLength(MAX_SNAPSHOT_DAYS);
    expect(dates[0]).toBe('2026-10-09');
    expect(dates[dates.length - 1]).toBe('2026-12-07');
  });

  it('prunes older snapshots when storage quota is exceeded so watchlist & notes still save', () => {
    const backing = new Map<string, string>();
    const quotaStorage: StorageLike = {
      getItem: (k) => backing.get(k) ?? null,
      setItem: (k, v) => {
        if (v.length > 600) {
          throw new Error('QuotaExceededError');
        }
        backing.set(k, v);
      },
    };

    // Seed with 5 days of snapshots that fit individually
    const store = readStore(quotaStorage);
    store.watchlist = ['AAPL'];
    for (let d = 1; d <= 5; d++) {
      const date = `2026-12-0${d}`;
      store.snapshots[date] = {
        AAPL: {
          price: 100 + d,
          w52_high: 120,
          w52_low: 80,
          overall: 70,
          value: 60,
          growth: 70,
          quality: 80,
          momentum: 65,
          health: 75,
        },
      };
    }

    // Importing triggers writeStore which must prune older snapshots to stay under 600 chars
    importStoreData(store, 'replace', quotaStorage);
    const saved = readStore(quotaStorage);
    expect(saved.watchlist).toEqual(['AAPL']);
    expect(Object.keys(saved.snapshots).length).toBeLessThan(5);
  });
});

describe('JSON export and import validation', () => {
  it('round-trips exported JSON and restores with replace or merge', () => {
    const sourceStorage = createMemoryStorage();
    addWatchlistTicker('AAPL', sourceStorage);
    upsertThesisNote(
      'AAPL',
      { thesis: 'Core holding', target_price: 230, conviction: 'high', tags: ['core'] },
      sourceStorage,
      '2026-12-20T00:00:00.000Z'
    );
    recordDailySnapshot([makeSnap('AAPL', '2026-12-29', 195, 80)], '2026-12-29', sourceStorage);

    const exported = exportStoreToJson(readStore(sourceStorage), '2026-12-30T10:00:00.000Z');
    const validated = validateImportJson(exported);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    expect(validated.value.summary).toEqual({
      watchlistCount: 1,
      notesCount: 1,
      snapshotDays: 1,
    });

    // Target storage has different existing data
    const targetStorage = createMemoryStorage();
    addWatchlistTicker('MSFT', targetStorage);
    upsertThesisNote(
      'AAPL',
      { thesis: 'Older note', target_price: 200, conviction: 'low', tags: [] },
      targetStorage,
      '2026-12-10T00:00:00.000Z'
    );
    recordDailySnapshot([makeSnap('MSFT', '2026-12-28', 400, 72)], '2026-12-28', targetStorage);

    // Merge keeps MSFT, updates AAPL note (newer updated_at), and keeps both snapshot days
    const merged = importStoreData(validated.value.data, 'merge', targetStorage);
    expect(merged.watchlist).toEqual(['MSFT', 'AAPL']);
    expect(merged.notes.AAPL?.thesis).toBe('Core holding');
    expect(Object.keys(merged.snapshots).sort()).toEqual(['2026-12-28', '2026-12-29']);

    // Replace overwrites everything
    const replaced = importStoreData(validated.value.data, 'replace', targetStorage);
    expect(replaced.watchlist).toEqual(['AAPL']);
    expect(Object.keys(replaced.snapshots)).toEqual(['2026-12-29']);
  });

  it.each([
    ['empty file', ''],
    ['malformed JSON', '{bad'],
    ['array root', '[]'],
    ['wrong version', JSON.stringify({ version: 2, watchlist: [] })],
    ['missing payload keys', JSON.stringify({ version: 1, foo: 'bar' })],
    ['invalid watchlist type', JSON.stringify({ version: 1, watchlist: 'AAPL' })],
    ['invalid watchlist ticker', JSON.stringify({ version: 1, watchlist: ['BAD TICKER'] })],
    [
      'invalid note target_price',
      JSON.stringify({
        version: 1,
        notes: { AAPL: { thesis: 'x', target_price: -5, conviction: 'high', tags: [] } },
      }),
    ],
    [
      'invalid note conviction',
      JSON.stringify({
        version: 1,
        notes: { AAPL: { thesis: 'x', target_price: 100, conviction: 'max', tags: [] } },
      }),
    ],
    [
      'invalid snapshot date',
      JSON.stringify({ version: 1, snapshots: { '2026-99-99': { AAPL: { price: 100 } } } }),
    ],
    [
      'non-numeric snapshot metric',
      JSON.stringify({
        version: 1,
        snapshots: { '2026-12-29': { AAPL: { price: '100' } } },
      }),
    ],
  ])('rejects invalid import (%s)', (_label, raw) => {
    const res = validateImportJson(raw);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.length).toBeGreaterThan(0);
    }
  });
});

describe('saved screens, screenerState, and builder strategies', () => {
  const sampleScreenState: ScreenerFilterState = {
    preset: 'Value',
    dataset: 'Large Cap',
    selectedSector: '',
    search: 'tech',
    excludeNegative: true,
    requireFlags: ['Undervalued', 'Quality Moat'],
    flagMatch: 'All',
    minScores: { composite: 65, quality: 70 },
    metricFilters: {
      'P/E': { min: 5, max: 20 },
      ROE: { min: 15 },
      'Market Cap': { min: 10 },
    },
  };

  it('sanitizes savedScreens, screenerState, and savedStrategies while dropping malformed values', () => {
    const cleaned = sanitizeStore({
      version: 1,
      watchlist: ['AAPL'],
      notes: {},
      snapshots: {},
      screenerState: {
        preset: 'BogusPreset',
        dataset: 'NotADataset',
        selectedSector: '  Technology  ',
        search: 'apple',
        excludeNegative: 'yes',
        requireFlags: ['Undervalued', 'FakeFlag', 'Undervalued'],
        flagMatch: 'All',
        minScores: { composite: 70, value: Number.NaN, bogus: 50 },
        metricFilters: {
          'P/E': { min: 5, max: 'bad' },
          ROE: { min: Number.NaN, max: Number.POSITIVE_INFINITY },
          NotAMetric: { min: 1 },
          'Market Cap': { min: 10, max: 500 },
        },
      },
      savedScreens: [
        { name: '   ', state: sampleScreenState },
        { name: 'Broken state', state: { unrelated: 1 } },
        {
          name: '  Quality Value  ',
          state: sampleScreenState,
          updated_at: '2026-12-20T00:00:00.000Z',
        },
        'not-an-object',
      ],
      savedStrategies: [
        { name: '', config: { weights: {}, metrics: [], logic: {} } },
        { name: 'Bad shape', config: { weights: 'nope' } },
        {
          name: 'My Strat',
          config: {
            weights: { 'P/E': 0.25, Bogus: 0.5, ROE: -1 },
            metrics: ['P/E', 'ROE', 'NotAMetric'],
            logic: { Undervalued: { enabled: false, boost: 12 } },
          },
          updated_at: '2026-12-25T00:00:00.000Z',
        },
      ],
    });

    expect(cleaned.screenerState).toEqual({
      preset: 'Overall',
      dataset: 'All',
      selectedSector: 'Technology',
      search: 'apple',
      excludeNegative: false,
      requireFlags: ['Undervalued'],
      flagMatch: 'All',
      minScores: { composite: 70 },
      metricFilters: {
        'P/E': { min: 5 },
        'Market Cap': { min: 10, max: 500 },
      },
    });

    expect(cleaned.savedScreens).toHaveLength(1);
    expect(cleaned.savedScreens?.[0]).toEqual({
      name: 'Quality Value',
      state: sampleScreenState,
      updated_at: '2026-12-20T00:00:00.000Z',
    });

    expect(cleaned.savedStrategies).toHaveLength(1);
    expect(cleaned.savedStrategies?.[0]?.name).toBe('My Strat');
    expect(cleaned.savedStrategies?.[0]?.config.metrics).toEqual(['P/E', 'ROE']);
    expect(cleaned.savedStrategies?.[0]?.config.weights).toEqual({ 'P/E': 0.25 });
    expect(cleaned.savedStrategies?.[0]?.config.logic.Undervalued).toEqual({
      enabled: false,
      boost: 12,
    });
  });

  it('drops completely malformed screenerState / savedScreens / savedStrategies safely', () => {
    const cleaned = sanitizeStore({
      version: 1,
      watchlist: [],
      notes: {},
      snapshots: {},
      screenerState: { foo: 'bar' },
      savedScreens: 'not-an-array',
      savedStrategies: 42,
    });
    expect(cleaned.screenerState).toBeUndefined();
    expect(cleaned.savedScreens).toBeUndefined();
    expect(cleaned.savedStrategies).toBeUndefined();
  });

  it('saves, overwrites, deletes named screens and persists screenerState', () => {
    const storage = createMemoryStorage();

    // Name validation
    expect(saveNamedScreen('   ', sampleScreenState, storage).ok).toBe(false);
    expect(
      saveNamedScreen('x'.repeat(MAX_SAVED_NAME_LENGTH + 1), sampleScreenState, storage).ok
    ).toBe(false);

    // Save
    const saved = saveNamedScreen(
      '  GARP Picks  ',
      sampleScreenState,
      storage,
      '2026-12-20T00:00:00.000Z'
    );
    expect(saved.ok).toBe(true);
    expect(readStore(storage).savedScreens).toHaveLength(1);
    expect(readStore(storage).savedScreens?.[0]?.name).toBe('GARP Picks');

    // Overwrite by same trimmed name
    const updatedState: ScreenerFilterState = { ...sampleScreenState, preset: 'Growth' };
    const overwritten = saveNamedScreen(
      'GARP Picks',
      updatedState,
      storage,
      '2026-12-21T00:00:00.000Z'
    );
    expect(overwritten.ok).toBe(true);
    expect(readStore(storage).savedScreens).toHaveLength(1);
    expect(readStore(storage).savedScreens?.[0]?.state.preset).toBe('Growth');

    // Persist last-used screenerState
    saveScreenerState(updatedState, storage);
    expect(readStore(storage).screenerState).toEqual(updatedState);

    // Delete
    deleteNamedScreen('GARP Picks', storage);
    expect(readStore(storage).savedScreens).toBeUndefined();
  });

  it('migrates legacy quanticscreen_configs once and does not resurrect deleted strategies', () => {
    const legacyConfig = {
      weights: { ...DEFAULT_WEIGHTS, 'P/E': 0.3 },
      metrics: [...DEFAULT_METRICS],
      logic: DEFAULT_LOGIC,
    };
    const storage = createMemoryStorage({
      [LEGACY_CONFIGS_KEY]: JSON.stringify({
        'Old Value': legacyConfig,
        Broken: { weights: 'not-an-object' },
      }),
    });

    const migrated = migrateLegacyBuilderConfigs(storage);
    expect(migrated.migratedLegacyConfigs).toBe(true);
    expect(migrated.savedStrategies?.map((s) => s.name)).toEqual(['Old Value']);
    expect(migrated.savedStrategies?.[0]?.config.weights['P/E']).toBe(0.3);

    // Save a new one and delete the migrated one
    const added = saveBuilderStrategy('New Strat', legacyConfig, storage, '2026-12-22T00:00:00.000Z');
    expect(added.ok).toBe(true);
    deleteBuilderStrategy('Old Value', storage);
    expect(readStore(storage).savedStrategies?.map((s) => s.name)).toEqual(['New Strat']);

    // Re-running migration must NOT resurrect the deleted legacy strategy
    const afterReload = migrateLegacyBuilderConfigs(storage);
    expect(afterReload.savedStrategies?.map((s) => s.name)).toEqual(['New Strat']);
  });

  it('round-trips savedScreens, screenerState, and savedStrategies through JSON export/import', () => {
    const source = createMemoryStorage();
    saveScreenerState(sampleScreenState, source);
    saveNamedScreen('Deep Value', sampleScreenState, source, '2026-12-20T00:00:00.000Z');
    saveBuilderStrategy(
      'Custom Alpha',
      { weights: DEFAULT_WEIGHTS, metrics: DEFAULT_METRICS, logic: DEFAULT_LOGIC },
      source,
      '2026-12-20T00:00:00.000Z'
    );

    const exported = exportStoreToJson(readStore(source), '2026-12-30T10:00:00.000Z');
    const validated = validateImportJson(exported);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    expect(validated.value.data.screenerState).toEqual(sampleScreenState);
    expect(validated.value.data.savedScreens).toHaveLength(1);
    expect(validated.value.data.savedStrategies).toHaveLength(1);

    // Import into a target with an older screen of the same name + a distinct screen
    const target = createMemoryStorage();
    saveNamedScreen(
      'Deep Value',
      { ...sampleScreenState, preset: 'Overall' },
      target,
      '2026-12-10T00:00:00.000Z'
    );
    saveNamedScreen(
      'Keep Me',
      { ...sampleScreenState, preset: 'Momentum' },
      target,
      '2026-12-15T00:00:00.000Z'
    );

    const merged = importStoreData(validated.value.data, 'merge', target);
    expect(merged.savedScreens?.map((s) => s.name).sort()).toEqual(['Deep Value', 'Keep Me']);
    expect(merged.savedScreens?.find((s) => s.name === 'Deep Value')?.state.preset).toBe('Value');
    expect(merged.savedStrategies?.map((s) => s.name)).toEqual(['Custom Alpha']);
    expect(merged.screenerState).toEqual(sampleScreenState);

    const replaced = importStoreData(validated.value.data, 'replace', target);
    expect(replaced.savedScreens?.map((s) => s.name)).toEqual(['Deep Value']);
    expect(replaced.savedStrategies?.map((s) => s.name)).toEqual(['Custom Alpha']);
  });

  it('drops malformed savedScreens/screenerState safely on JSON import', () => {
    const raw = JSON.stringify({
      version: 1,
      watchlist: ['AAPL'],
      notes: {},
      snapshots: {},
      savedScreens: [{ name: 'Bad', state: 'nope' }, { name: 'Valid', state: sampleScreenState }],
      screenerState: 'not-an-object',
      savedStrategies: [{ name: 'Bad', config: null }],
    });
    const validated = validateImportJson(raw);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.value.data.savedScreens?.map((s) => s.name)).toEqual(['Valid']);
    expect(validated.value.data.screenerState).toBeUndefined();
    expect(validated.value.data.savedStrategies).toBeUndefined();
  });
});
