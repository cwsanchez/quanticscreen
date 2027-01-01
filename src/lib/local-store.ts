import { FACTOR_KEYS } from '@/lib/factors';
import { DEFAULT_LOGIC, FLAG_NAMES, PRESETS } from '@/lib/processor';
import { DATASETS, METRIC_FILTER_KEYS } from '@/lib/screener';
import {
  CONVICTION_LEVELS,
  MAX_TAGS,
  MAX_TAG_LENGTH,
  MAX_TARGET_PRICE,
  MAX_THESIS_LENGTH,
  isValidIsoDate,
  normalizeTicker,
  validateThesisNoteInput,
  type ValidationResult,
} from '@/lib/validation';
import type {
  ConvictionLevel,
  ImportSummary,
  LocalStoreData,
  LogicConfig,
  MetricFilterKey,
  MetricFilters,
  MinScores,
  ProcessorConfig,
  SavedBuilderStrategy,
  SavedScreen,
  ScoreKey,
  ScoreSnapshot,
  ScoringWeights,
  ScreenerDataset,
  ScreenerFilterState,
  StoredScoreSnapshot,
  ThesisNote,
} from '@/types';

export const STORAGE_KEY = 'quanticscreen.v1';
export const STORAGE_VERSION = 1 as const;
export const LEGACY_WATCHLIST_KEY = 'qs_local_watchlist';
export const LEGACY_CONFIGS_KEY = 'quanticscreen_configs';
export const MAX_SNAPSHOT_DAYS = 60;
export const MAX_SAVED_NAME_LENGTH = 40;
export const STORE_CHANGE_EVENT = 'qs-store-change';

const VALID_PRESETS = new Set<string>(Object.keys(PRESETS));
const VALID_DATASETS = new Set<string>(DATASETS);
const VALID_FLAGS = new Set<string>(FLAG_NAMES);
const VALID_SCORE_KEYS = new Set<ScoreKey>(['composite', ...FACTOR_KEYS]);
const VALID_METRIC_FILTER_KEYS = new Set<MetricFilterKey>(METRIC_FILTER_KEYS);
const VALID_BUILDER_METRICS = new Set<string>([
  'P/E',
  'ROE',
  'D/E',
  'P/B',
  'PEG',
  'Gross Margin',
  'Net Profit Margin',
  'FCF % EV TTM',
  'EBITDA % EV TTM',
  'Beta',
  'Dividend Yield',
  'Average Volume',
  'RSI',
  'Revenue Growth',
  'Earnings Growth',
  'Forward P/E',
]);

const SCREENER_STATE_KEYS = [
  'preset',
  'dataset',
  'selectedSector',
  'search',
  'excludeNegative',
  'requireFlags',
  'flagMatch',
  'minScores',
  'metricFilters',
] as const;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export function getBrowserStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function createEmptyStore(): LocalStoreData {
  return {
    version: STORAGE_VERSION,
    watchlist: [],
    notes: {},
    snapshots: {},
  };
}

/** Returns YYYY-MM-DD in the local calendar timezone. */
export function getLocalCalendarDate(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toFiniteNullableNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value;
}

function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim().length === 0) return false;
  return !Number.isNaN(Date.parse(value));
}

function sanitizeStoredSnapshot(raw: unknown): StoredScoreSnapshot | null {
  if (!isPlainObject(raw)) return null;
  return {
    price: toFiniteNullableNumber(raw.price),
    w52_high: toFiniteNullableNumber(raw.w52_high),
    w52_low: toFiniteNullableNumber(raw.w52_low),
    overall: toFiniteNullableNumber(raw.overall),
    value: toFiniteNullableNumber(raw.value),
    growth: toFiniteNullableNumber(raw.growth),
    quality: toFiniteNullableNumber(raw.quality),
    momentum: toFiniteNullableNumber(raw.momentum),
    health: toFiniteNullableNumber(raw.health),
  };
}

function sanitizeNote(tickerKey: string, raw: unknown): ThesisNote | null {
  const ticker = normalizeTicker(tickerKey);
  if (!ticker || !isPlainObject(raw)) return null;

  const rawThesis = typeof raw.thesis === 'string' ? raw.thesis.trim().slice(0, MAX_THESIS_LENGTH) : '';

  let target_price: number | null = null;
  if (
    typeof raw.target_price === 'number' &&
    Number.isFinite(raw.target_price) &&
    raw.target_price > 0 &&
    raw.target_price <= MAX_TARGET_PRICE
  ) {
    target_price = Math.round(raw.target_price * 10000) / 10000;
  }

  const rawConviction = typeof raw.conviction === 'string' ? raw.conviction.trim().toLowerCase() : '';
  const conviction: ConvictionLevel = CONVICTION_LEVELS.includes(rawConviction as ConvictionLevel)
    ? (rawConviction as ConvictionLevel)
    : 'medium';

  const tags: string[] = [];
  if (Array.isArray(raw.tags)) {
    const seen = new Set<string>();
    for (const item of raw.tags) {
      if (typeof item !== 'string') continue;
      const cleaned = item.trim().replace(/\s+/g, ' ').slice(0, MAX_TAG_LENGTH);
      if (!cleaned) continue;
      const k = cleaned.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        tags.push(cleaned);
        if (tags.length >= MAX_TAGS) break;
      }
    }
  }

  if (rawThesis.length === 0 && target_price === null && tags.length === 0) {
    return null;
  }

  const fallbackIso = new Date(0).toISOString();
  const created_at = isValidIsoTimestamp(raw.created_at) ? raw.created_at : fallbackIso;
  const updated_at = isValidIsoTimestamp(raw.updated_at) ? raw.updated_at : created_at;

  return {
    ticker,
    thesis: rawThesis,
    target_price,
    conviction,
    tags,
    created_at,
    updated_at,
  };
}

export function validateSavedName(raw: unknown): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Name must be a string.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Please enter a name.' };
  }
  if (trimmed.length > MAX_SAVED_NAME_LENGTH) {
    return {
      ok: false,
      error: `Name must be at most ${MAX_SAVED_NAME_LENGTH} characters.`,
    };
  }
  return { ok: true, value: trimmed };
}

function sanitizeSavedName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, MAX_SAVED_NAME_LENGTH);
  return trimmed.length > 0 ? trimmed : null;
}

export function sanitizeScreenerFilterState(raw: unknown): ScreenerFilterState | null {
  if (!isPlainObject(raw)) return null;
  const hasKnownKey = SCREENER_STATE_KEYS.some((key) => key in raw);
  if (!hasKnownKey) return null;

  const preset =
    typeof raw.preset === 'string' && VALID_PRESETS.has(raw.preset)
      ? raw.preset
      : 'Overall';

  const dataset: ScreenerDataset =
    typeof raw.dataset === 'string' && VALID_DATASETS.has(raw.dataset)
      ? (raw.dataset as ScreenerDataset)
      : 'All';

  const selectedSector =
    typeof raw.selectedSector === 'string' ? raw.selectedSector.trim().slice(0, 80) : '';

  const search = typeof raw.search === 'string' ? raw.search.slice(0, 100) : '';

  const excludeNegative = typeof raw.excludeNegative === 'boolean' ? raw.excludeNegative : false;

  const requireFlags: string[] = [];
  if (Array.isArray(raw.requireFlags)) {
    const seen = new Set<string>();
    for (const item of raw.requireFlags) {
      if (typeof item === 'string' && VALID_FLAGS.has(item) && !seen.has(item)) {
        seen.add(item);
        requireFlags.push(item);
      }
    }
  }

  const flagMatch: 'Any' | 'All' = raw.flagMatch === 'All' ? 'All' : 'Any';

  const minScores: MinScores = {};
  if (isPlainObject(raw.minScores)) {
    for (const [key, val] of Object.entries(raw.minScores)) {
      if (!VALID_SCORE_KEYS.has(key as ScoreKey)) continue;
      if (typeof val === 'number' && Number.isFinite(val)) {
        minScores[key as ScoreKey] = val;
      }
    }
  }

  const metricFilters: MetricFilters = {};
  if (isPlainObject(raw.metricFilters)) {
    for (const [key, rangeVal] of Object.entries(raw.metricFilters)) {
      if (!VALID_METRIC_FILTER_KEYS.has(key as MetricFilterKey)) continue;
      if (!isPlainObject(rangeVal)) continue;
      const min =
        typeof rangeVal.min === 'number' && Number.isFinite(rangeVal.min)
          ? rangeVal.min
          : undefined;
      const max =
        typeof rangeVal.max === 'number' && Number.isFinite(rangeVal.max)
          ? rangeVal.max
          : undefined;
      if (min !== undefined || max !== undefined) {
        metricFilters[key as MetricFilterKey] = {
          ...(min !== undefined ? { min } : {}),
          ...(max !== undefined ? { max } : {}),
        };
      }
    }
  }

  return {
    preset,
    dataset,
    selectedSector,
    search,
    excludeNegative,
    requireFlags,
    flagMatch,
    minScores,
    metricFilters,
  };
}

function sanitizeSavedScreen(raw: unknown): SavedScreen | null {
  if (!isPlainObject(raw)) return null;
  const name = sanitizeSavedName(raw.name);
  if (!name) return null;
  const state = sanitizeScreenerFilterState(raw.state);
  if (!state) return null;
  const updated_at = isValidIsoTimestamp(raw.updated_at)
    ? raw.updated_at
    : new Date(0).toISOString();
  return { name, state, updated_at };
}

function sanitizeSavedScreens(raw: unknown): SavedScreen[] {
  if (!Array.isArray(raw)) return [];
  const byName = new Map<string, SavedScreen>();
  for (const item of raw) {
    const screen = sanitizeSavedScreen(item);
    if (!screen) continue;
    const existing = byName.get(screen.name);
    if (!existing || Date.parse(screen.updated_at) >= Date.parse(existing.updated_at)) {
      byName.set(screen.name, screen);
    }
  }
  return Array.from(byName.values());
}

/** Validates and sanitizes a custom builder ProcessorConfig; returns null if invalid. */
export function sanitizeProcessorConfig(raw: unknown): ProcessorConfig | null {
  if (!isPlainObject(raw)) return null;
  if (!isPlainObject(raw.weights) || !Array.isArray(raw.metrics) || !isPlainObject(raw.logic)) {
    return null;
  }

  const metrics: string[] = [];
  const seenMetrics = new Set<string>();
  for (const m of raw.metrics) {
    if (typeof m === 'string' && VALID_BUILDER_METRICS.has(m) && !seenMetrics.has(m)) {
      seenMetrics.add(m);
      metrics.push(m);
    }
  }
  // If metrics were supplied but none were valid recognized metrics, reject.
  if (raw.metrics.length > 0 && metrics.length === 0) {
    return null;
  }

  const weights: ScoringWeights = {};
  for (const [k, v] of Object.entries(raw.weights)) {
    if (!VALID_BUILDER_METRICS.has(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 10) {
      weights[k] = Math.round(v * 100) / 100;
    }
  }

  const logic: LogicConfig = {};
  for (const flag of FLAG_NAMES) {
    const fallback = DEFAULT_LOGIC[flag] ?? { enabled: true, boost: 0 };
    const entry = raw.logic[flag];
    if (
      isPlainObject(entry) &&
      typeof entry.enabled === 'boolean' &&
      typeof entry.boost === 'number' &&
      Number.isFinite(entry.boost)
    ) {
      logic[flag] = {
        enabled: entry.enabled,
        boost: Math.max(-100, Math.min(100, Math.round(entry.boost))),
      };
    } else {
      logic[flag] = { ...fallback };
    }
  }

  return { weights, metrics, logic };
}

function sanitizeSavedStrategy(raw: unknown): SavedBuilderStrategy | null {
  if (!isPlainObject(raw)) return null;
  const name = sanitizeSavedName(raw.name);
  if (!name) return null;
  const config = sanitizeProcessorConfig(raw.config);
  if (!config) return null;
  const updated_at = isValidIsoTimestamp(raw.updated_at)
    ? raw.updated_at
    : new Date(0).toISOString();
  return { name, config, updated_at };
}

function sanitizeSavedStrategies(raw: unknown): SavedBuilderStrategy[] {
  if (!Array.isArray(raw)) return [];
  const byName = new Map<string, SavedBuilderStrategy>();
  for (const item of raw) {
    const strat = sanitizeSavedStrategy(item);
    if (!strat) continue;
    const existing = byName.get(strat.name);
    if (!existing || Date.parse(strat.updated_at) >= Date.parse(existing.updated_at)) {
      byName.set(strat.name, strat);
    }
  }
  return Array.from(byName.values());
}

/** Keeps at most `maxDays` most recent ISO date buckets. */
export function pruneSnapshotDays(
  snapshots: Record<string, Record<string, StoredScoreSnapshot>>,
  maxDays: number = MAX_SNAPSHOT_DAYS
): Record<string, Record<string, StoredScoreSnapshot>> {
  const validDates = Object.keys(snapshots)
    .filter((d) => isValidIsoDate(d) && Object.keys(snapshots[d] ?? {}).length > 0)
    .sort((a, b) => b.localeCompare(a))
    .slice(0, Math.max(0, maxDays));

  const pruned: Record<string, Record<string, StoredScoreSnapshot>> = {};
  for (const date of validDates) {
    pruned[date] = snapshots[date];
  }
  return pruned;
}

/**
 * Defensively sanitizes any parsed JSON value read from localStorage into a
 * valid `LocalStoreData` object. Corrupt, old, or unsupported data falls back
 * to empty defaults instead of throwing.
 */
export function sanitizeStore(raw: unknown): LocalStoreData {
  if (!isPlainObject(raw) || raw.version !== STORAGE_VERSION) {
    return createEmptyStore();
  }

  const watchlist: string[] = [];
  if (Array.isArray(raw.watchlist)) {
    const seen = new Set<string>();
    for (const item of raw.watchlist) {
      const t = normalizeTicker(item);
      if (t && !seen.has(t)) {
        seen.add(t);
        watchlist.push(t);
      }
    }
  }

  const notes: Record<string, ThesisNote> = {};
  if (isPlainObject(raw.notes)) {
    for (const [key, val] of Object.entries(raw.notes)) {
      const note = sanitizeNote(key, val);
      if (note) notes[note.ticker] = note;
    }
  }

  const rawSnapshots: Record<string, Record<string, StoredScoreSnapshot>> = {};
  if (isPlainObject(raw.snapshots)) {
    for (const [dateKey, dayValue] of Object.entries(raw.snapshots)) {
      if (!isValidIsoDate(dateKey) || !isPlainObject(dayValue)) continue;
      const dayMap: Record<string, StoredScoreSnapshot> = {};
      for (const [tickerKey, snapVal] of Object.entries(dayValue)) {
        const t = normalizeTicker(tickerKey);
        if (!t) continue;
        const sanitized = sanitizeStoredSnapshot(snapVal);
        if (sanitized) dayMap[t] = sanitized;
      }
      if (Object.keys(dayMap).length > 0) {
        rawSnapshots[dateKey] = dayMap;
      }
    }
  }

  const result: LocalStoreData = {
    version: STORAGE_VERSION,
    watchlist,
    notes,
    snapshots: pruneSnapshotDays(rawSnapshots, MAX_SNAPSHOT_DAYS),
  };

  if (raw.migratedLegacyWatchlist === true) {
    result.migratedLegacyWatchlist = true;
  }

  const savedScreens = sanitizeSavedScreens(raw.savedScreens);
  if (savedScreens.length > 0) {
    result.savedScreens = savedScreens;
  }

  const screenerState = sanitizeScreenerFilterState(raw.screenerState);
  if (screenerState) {
    result.screenerState = screenerState;
  }

  const savedStrategies = sanitizeSavedStrategies(raw.savedStrategies);
  if (savedStrategies.length > 0) {
    result.savedStrategies = savedStrategies;
  }

  if (raw.migratedLegacyConfigs === true) {
    result.migratedLegacyConfigs = true;
  }

  return result;
}

export function parseStoreRaw(raw: string | null): LocalStoreData {
  if (!raw) return createEmptyStore();
  try {
    return sanitizeStore(JSON.parse(raw));
  } catch {
    return createEmptyStore();
  }
}

export function readStore(storage: StorageLike | null = getBrowserStorage()): LocalStoreData {
  if (!storage) return createEmptyStore();
  try {
    return parseStoreRaw(storage.getItem(STORAGE_KEY));
  } catch {
    return createEmptyStore();
  }
}

function notifyStoreChange(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(STORE_CHANGE_EVENT));
  }
}

/**
 * Persists the versioned store to localStorage. Enforces the snapshot day
 * bound and, if storage quota is exceeded, progressively trims older snapshot
 * days so watchlist pins and thesis notes are preserved.
 */
export function writeStore(
  data: LocalStoreData,
  storage: StorageLike | null = getBrowserStorage()
): boolean {
  if (!storage) return false;

  const base: LocalStoreData = {
    version: STORAGE_VERSION,
    watchlist: data.watchlist,
    notes: data.notes,
    snapshots: pruneSnapshotDays(data.snapshots, MAX_SNAPSHOT_DAYS),
    ...(data.migratedLegacyWatchlist ? { migratedLegacyWatchlist: true } : {}),
    ...(data.savedScreens && data.savedScreens.length > 0
      ? { savedScreens: data.savedScreens }
      : {}),
    ...(data.screenerState ? { screenerState: data.screenerState } : {}),
    ...(data.savedStrategies && data.savedStrategies.length > 0
      ? { savedStrategies: data.savedStrategies }
      : {}),
    ...(data.migratedLegacyConfigs ? { migratedLegacyConfigs: true } : {}),
  };

  const trySave = (candidate: LocalStoreData): boolean => {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(candidate));
      notifyStoreChange();
      return true;
    } catch {
      return false;
    }
  };

  if (trySave(base)) return true;

  // Quota fallback: progressively drop older snapshot days down to 2, then 0
  const dates = Object.keys(base.snapshots).sort((a, b) => b.localeCompare(a));
  const fallbackLimits = [
    Math.floor(dates.length / 2),
    Math.min(14, dates.length),
    Math.min(2, dates.length),
    0,
  ].filter((n, idx, arr) => n < dates.length && arr.indexOf(n) === idx);

  for (const limit of fallbackLimits) {
    const trimmed: LocalStoreData = {
      ...base,
      snapshots: pruneSnapshotDays(base.snapshots, limit),
    };
    if (trySave(trimmed)) return true;
  }

  return false;
}

function readLegacyWatchlist(storage: StorageLike): string[] {
  try {
    const raw = storage.getItem(LEGACY_WATCHLIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      const t = normalizeTicker(item);
      if (t && !seen.has(t)) {
        seen.add(t);
        out.push(t);
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * One-time migration from legacy `qs_local_watchlist` into `quanticscreen.v1`.
 * Preserves existing pins without resurrecting tickers the user later unpins.
 */
export function migrateLegacyWatchlist(
  storage: StorageLike | null = getBrowserStorage()
): LocalStoreData {
  if (!storage) return createEmptyStore();

  let hasCurrentKey = false;
  try {
    hasCurrentKey = storage.getItem(STORAGE_KEY) !== null;
  } catch {
    return createEmptyStore();
  }

  const current = readStore(storage);
  if (current.migratedLegacyWatchlist) {
    return current;
  }

  const legacyPins = readLegacyWatchlist(storage);
  if (legacyPins.length === 0) {
    if (hasCurrentKey) {
      const marked: LocalStoreData = { ...current, migratedLegacyWatchlist: true };
      writeStore(marked, storage);
      return marked;
    }
    return current;
  }

  const mergedWatchlist = [...current.watchlist];
  const seen = new Set(mergedWatchlist);
  for (const pin of legacyPins) {
    if (!seen.has(pin)) {
      seen.add(pin);
      mergedWatchlist.push(pin);
    }
  }

  const next: LocalStoreData = {
    ...current,
    watchlist: mergedWatchlist,
    migratedLegacyWatchlist: true,
  };
  writeStore(next, storage);
  return next;
}

export function addWatchlistTicker(
  rawTicker: string,
  storage: StorageLike | null = getBrowserStorage()
): LocalStoreData {
  const ticker = normalizeTicker(rawTicker);
  const current = migrateLegacyWatchlist(storage);
  if (!ticker || current.watchlist.includes(ticker)) return current;

  const next: LocalStoreData = {
    ...current,
    watchlist: [...current.watchlist, ticker],
    migratedLegacyWatchlist: true,
  };
  writeStore(next, storage);
  return next;
}

export function removeWatchlistTicker(
  rawTicker: string,
  storage: StorageLike | null = getBrowserStorage()
): LocalStoreData {
  const ticker = normalizeTicker(rawTicker);
  const current = migrateLegacyWatchlist(storage);
  if (!ticker || !current.watchlist.includes(ticker)) return current;

  const next: LocalStoreData = {
    ...current,
    watchlist: current.watchlist.filter((t) => t !== ticker),
    migratedLegacyWatchlist: true,
  };
  writeStore(next, storage);
  return next;
}

export function toggleWatchlistTicker(
  rawTicker: string,
  storage: StorageLike | null = getBrowserStorage()
): LocalStoreData {
  const ticker = normalizeTicker(rawTicker);
  const current = migrateLegacyWatchlist(storage);
  if (!ticker) return current;

  const exists = current.watchlist.includes(ticker);
  const next: LocalStoreData = {
    ...current,
    watchlist: exists
      ? current.watchlist.filter((t) => t !== ticker)
      : [...current.watchlist, ticker],
    migratedLegacyWatchlist: true,
  };
  writeStore(next, storage);
  return next;
}

export function upsertThesisNote(
  rawTicker: string,
  input: unknown,
  storage: StorageLike | null = getBrowserStorage(),
  nowIso: string = new Date().toISOString()
): ValidationResult<ThesisNote> {
  const ticker = normalizeTicker(rawTicker);
  if (!ticker) {
    return { ok: false, error: 'Invalid ticker symbol.' };
  }

  const validated = validateThesisNoteInput(input);
  if (!validated.ok) return validated;

  const current = migrateLegacyWatchlist(storage);
  const existing = current.notes[ticker];
  const note: ThesisNote = {
    ticker,
    thesis: validated.value.thesis,
    target_price: validated.value.target_price,
    conviction: validated.value.conviction,
    tags: validated.value.tags,
    created_at: existing?.created_at ?? nowIso,
    updated_at: nowIso,
  };

  const next: LocalStoreData = {
    ...current,
    notes: {
      ...current.notes,
      [ticker]: note,
    },
    migratedLegacyWatchlist: true,
  };
  writeStore(next, storage);
  return { ok: true, value: note };
}

export function deleteThesisNote(
  rawTicker: string,
  storage: StorageLike | null = getBrowserStorage()
): LocalStoreData {
  const ticker = normalizeTicker(rawTicker);
  const current = migrateLegacyWatchlist(storage);
  if (!ticker || !(ticker in current.notes)) return current;

  const nextNotes = { ...current.notes };
  delete nextNotes[ticker];

  const next: LocalStoreData = {
    ...current,
    notes: nextNotes,
    migratedLegacyWatchlist: true,
  };
  writeStore(next, storage);
  return next;
}

/**
 * Records a daily score snapshot at most once per calendar day.
 * If a snapshot for `snapshotDate` already exists, does nothing.
 * Keeps at most `MAX_SNAPSHOT_DAYS` (60) days of history.
 */
export function recordDailySnapshot(
  snapshots: ScoreSnapshot[],
  snapshotDate: string = getLocalCalendarDate(),
  storage: StorageLike | null = getBrowserStorage()
): { saved: boolean; date: string; count: number } {
  if (!storage || !isValidIsoDate(snapshotDate) || snapshots.length === 0) {
    return { saved: false, date: snapshotDate, count: 0 };
  }

  const current = migrateLegacyWatchlist(storage);
  const existingDay = current.snapshots[snapshotDate];
  if (existingDay && Object.keys(existingDay).length > 0) {
    return { saved: false, date: snapshotDate, count: 0 };
  }

  const dayMap: Record<string, StoredScoreSnapshot> = {};
  for (const snap of snapshots) {
    const ticker = normalizeTicker(snap.ticker);
    if (!ticker) continue;
    dayMap[ticker] = {
      price: toFiniteNullableNumber(snap.price),
      w52_high: toFiniteNullableNumber(snap.w52_high),
      w52_low: toFiniteNullableNumber(snap.w52_low),
      overall: toFiniteNullableNumber(snap.overall_score),
      value: toFiniteNullableNumber(snap.value_score),
      growth: toFiniteNullableNumber(snap.growth_score),
      quality: toFiniteNullableNumber(snap.quality_score),
      momentum: toFiniteNullableNumber(snap.momentum_score),
      health: toFiniteNullableNumber(snap.health_score),
    };
  }

  const count = Object.keys(dayMap).length;
  if (count === 0) {
    return { saved: false, date: snapshotDate, count: 0 };
  }

  const next: LocalStoreData = {
    ...current,
    snapshots: pruneSnapshotDays(
      {
        ...current.snapshots,
        [snapshotDate]: dayMap,
      },
      MAX_SNAPSHOT_DAYS
    ),
    migratedLegacyWatchlist: true,
  };

  const saved = writeStore(next, storage);
  return { saved, date: snapshotDate, count: saved ? count : 0 };
}

/** Converts the compact date-indexed snapshot map into flat `ScoreSnapshot[]`. */
export function storedSnapshotsToList(
  snapshots: Record<string, Record<string, StoredScoreSnapshot>>
): ScoreSnapshot[] {
  const out: ScoreSnapshot[] = [];
  for (const [date, byTicker] of Object.entries(snapshots)) {
    for (const [ticker, entry] of Object.entries(byTicker)) {
      out.push({
        ticker,
        snapshot_date: date,
        price: entry.price,
        w52_high: entry.w52_high,
        w52_low: entry.w52_low,
        overall_score: entry.overall,
        value_score: entry.value,
        growth_score: entry.growth,
        quality_score: entry.quality,
        momentum_score: entry.momentum,
        health_score: entry.health,
      });
    }
  }
  return out;
}

export function hasExistingStoreData(store: LocalStoreData): boolean {
  return (
    store.watchlist.length > 0 ||
    Object.keys(store.notes).length > 0 ||
    Object.keys(store.snapshots).length > 0 ||
    (store.savedScreens?.length ?? 0) > 0 ||
    (store.savedStrategies?.length ?? 0) > 0
  );
}

/** Persists the current screener filter state in `quanticscreen.v1`. */
export function saveScreenerState(
  state: ScreenerFilterState,
  storage: StorageLike | null = getBrowserStorage()
): LocalStoreData {
  const sanitized = sanitizeScreenerFilterState(state);
  const current = migrateLegacyWatchlist(storage);
  if (!sanitized) return current;

  const next: LocalStoreData = {
    ...current,
    screenerState: sanitized,
    migratedLegacyWatchlist: true,
  };
  writeStore(next, storage);
  return next;
}

/** Saves (or overwrites by name) a named screener screen in `quanticscreen.v1`. */
export function saveNamedScreen(
  rawName: string,
  state: ScreenerFilterState,
  storage: StorageLike | null = getBrowserStorage(),
  nowIso: string = new Date().toISOString()
): ValidationResult<SavedScreen> {
  const validatedName = validateSavedName(rawName);
  if (!validatedName.ok) return validatedName;

  const sanitizedState = sanitizeScreenerFilterState(state);
  if (!sanitizedState) {
    return { ok: false, error: 'Invalid screener state.' };
  }

  const current = migrateLegacyWatchlist(storage);
  const existing = current.savedScreens ?? [];
  const screen: SavedScreen = {
    name: validatedName.value,
    state: sanitizedState,
    updated_at: nowIso,
  };

  const idx = existing.findIndex((s) => s.name === screen.name);
  const savedScreens =
    idx >= 0
      ? existing.map((s, i) => (i === idx ? screen : s))
      : [...existing, screen];

  const next: LocalStoreData = {
    ...current,
    savedScreens,
    migratedLegacyWatchlist: true,
  };
  writeStore(next, storage);
  return { ok: true, value: screen };
}

/** Deletes a saved screener screen by name. */
export function deleteNamedScreen(
  name: string,
  storage: StorageLike | null = getBrowserStorage()
): LocalStoreData {
  const current = migrateLegacyWatchlist(storage);
  const existing = current.savedScreens ?? [];
  const filtered = existing.filter((s) => s.name !== name);
  if (filtered.length === existing.length) return current;

  const next: LocalStoreData = {
    ...current,
    savedScreens: filtered.length > 0 ? filtered : undefined,
    migratedLegacyWatchlist: true,
  };
  writeStore(next, storage);
  return next;
}

function readLegacyBuilderConfigs(storage: StorageLike): SavedBuilderStrategy[] {
  try {
    const raw = storage.getItem(LEGACY_CONFIGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!isPlainObject(parsed)) return [];
    const out: SavedBuilderStrategy[] = [];
    const fallbackIso = new Date(0).toISOString();
    for (const [rawName, rawConfig] of Object.entries(parsed)) {
      const name = sanitizeSavedName(rawName);
      if (!name) continue;
      const config = sanitizeProcessorConfig(rawConfig);
      if (!config) continue;
      out.push({ name, config, updated_at: fallbackIso });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * One-time migration from legacy `quanticscreen_configs` into `quanticscreen.v1`.
 * Preserves any strategies previously saved without resurrecting ones later deleted.
 */
export function migrateLegacyBuilderConfigs(
  storage: StorageLike | null = getBrowserStorage()
): LocalStoreData {
  if (!storage) return createEmptyStore();

  const current = migrateLegacyWatchlist(storage);
  if (current.migratedLegacyConfigs) {
    return current;
  }

  const legacyConfigs = readLegacyBuilderConfigs(storage);
  if (legacyConfigs.length === 0) {
    let hasStoreKey = false;
    try {
      hasStoreKey = storage.getItem(STORAGE_KEY) !== null;
    } catch {
      return current;
    }
    if (hasStoreKey) {
      const marked: LocalStoreData = { ...current, migratedLegacyConfigs: true };
      writeStore(marked, storage);
      return marked;
    }
    return current;
  }

  const existing = current.savedStrategies ?? [];
  const existingNames = new Set(existing.map((s) => s.name));
  const merged = [...existing];
  for (const strat of legacyConfigs) {
    if (!existingNames.has(strat.name)) {
      existingNames.add(strat.name);
      merged.push(strat);
    }
  }

  const next: LocalStoreData = {
    ...current,
    savedStrategies: merged.length > 0 ? merged : undefined,
    migratedLegacyConfigs: true,
  };
  writeStore(next, storage);
  return next;
}

/** Saves (or overwrites by name) a builder strategy in `quanticscreen.v1`. */
export function saveBuilderStrategy(
  rawName: string,
  rawConfig: unknown,
  storage: StorageLike | null = getBrowserStorage(),
  nowIso: string = new Date().toISOString()
): ValidationResult<SavedBuilderStrategy> {
  const validatedName = validateSavedName(rawName);
  if (!validatedName.ok) return validatedName;

  const config = sanitizeProcessorConfig(rawConfig);
  if (!config) {
    return { ok: false, error: 'Invalid strategy configuration.' };
  }

  const current = migrateLegacyBuilderConfigs(storage);
  const existing = current.savedStrategies ?? [];
  const strategy: SavedBuilderStrategy = {
    name: validatedName.value,
    config,
    updated_at: nowIso,
  };

  const idx = existing.findIndex((s) => s.name === strategy.name);
  const savedStrategies =
    idx >= 0
      ? existing.map((s, i) => (i === idx ? strategy : s))
      : [...existing, strategy];

  const next: LocalStoreData = {
    ...current,
    savedStrategies,
    migratedLegacyConfigs: true,
  };
  writeStore(next, storage);
  return { ok: true, value: strategy };
}

/** Deletes a saved builder strategy by name. */
export function deleteBuilderStrategy(
  name: string,
  storage: StorageLike | null = getBrowserStorage()
): LocalStoreData {
  const current = migrateLegacyBuilderConfigs(storage);
  const existing = current.savedStrategies ?? [];
  const filtered = existing.filter((s) => s.name !== name);
  if (filtered.length === existing.length) return current;

  const next: LocalStoreData = {
    ...current,
    savedStrategies: filtered.length > 0 ? filtered : undefined,
    migratedLegacyConfigs: true,
  };
  writeStore(next, storage);
  return next;
}

/** Produces a formatted JSON backup string for download. */
export function exportStoreToJson(
  store: LocalStoreData,
  exportedAt: string = new Date().toISOString()
): string {
  const payload = {
    version: STORAGE_VERSION,
    exportedAt,
    watchlist: store.watchlist,
    notes: store.notes,
    snapshots: pruneSnapshotDays(store.snapshots, MAX_SNAPSHOT_DAYS),
    ...(store.savedScreens && store.savedScreens.length > 0
      ? { savedScreens: store.savedScreens }
      : {}),
    ...(store.screenerState ? { screenerState: store.screenerState } : {}),
    ...(store.savedStrategies && store.savedStrategies.length > 0
      ? { savedStrategies: store.savedStrategies }
      : {}),
  };
  return JSON.stringify(payload, null, 2);
}

function validateStrictSnapshotNumber(
  value: unknown,
  field: string,
  ticker: string,
  date: string
): ValidationResult<number | null> {
  if (value === undefined || value === null) {
    return { ok: true, value: null };
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return {
      ok: false,
      error: `Invalid snapshot field "${field}" for ${ticker} on ${date}.`,
    };
  }
  return { ok: true, value };
}

/**
 * Strictly validates an uploaded JSON backup file. Rejects malformed JSON,
 * unsupported versions, or invalid fields with a clear user-facing error.
 */
export function validateImportJson(
  rawText: string
): ValidationResult<{ data: LocalStoreData; summary: ImportSummary }> {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return { ok: false, error: 'Backup file is empty.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Invalid JSON file: could not parse.' };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'Invalid backup file: expected a JSON object.' };
  }

  if (parsed.version !== STORAGE_VERSION) {
    return {
      ok: false,
      error: `Unsupported backup version: expected version ${STORAGE_VERSION}.`,
    };
  }

  const hasWatchlist = parsed.watchlist !== undefined;
  const hasNotes = parsed.notes !== undefined;
  const hasSnapshots = parsed.snapshots !== undefined;
  const hasSavedScreens = parsed.savedScreens !== undefined;
  const hasScreenerState = parsed.screenerState !== undefined;
  const hasSavedStrategies = parsed.savedStrategies !== undefined;
  if (
    !hasWatchlist &&
    !hasNotes &&
    !hasSnapshots &&
    !hasSavedScreens &&
    !hasScreenerState &&
    !hasSavedStrategies
  ) {
    return {
      ok: false,
      error: 'Invalid backup file: must contain watchlist, notes, snapshots, or saved screens.',
    };
  }

  // Watchlist
  const watchlist: string[] = [];
  if (hasWatchlist) {
    if (!Array.isArray(parsed.watchlist)) {
      return { ok: false, error: 'Invalid backup file: "watchlist" must be an array.' };
    }
    const seen = new Set<string>();
    for (const item of parsed.watchlist) {
      const ticker = normalizeTicker(item);
      if (!ticker) {
        return {
          ok: false,
          error: `Invalid ticker in watchlist: ${String(item)}`,
        };
      }
      if (!seen.has(ticker)) {
        seen.add(ticker);
        watchlist.push(ticker);
      }
    }
  }

  // Notes
  const notes: Record<string, ThesisNote> = {};
  if (hasNotes) {
    if (!isPlainObject(parsed.notes)) {
      return { ok: false, error: 'Invalid backup file: "notes" must be an object.' };
    }
    const fallbackNow = new Date().toISOString();
    for (const [key, rawNote] of Object.entries(parsed.notes)) {
      const ticker = normalizeTicker(key);
      if (!ticker) {
        return { ok: false, error: `Invalid ticker in notes: ${key}` };
      }
      if (!isPlainObject(rawNote)) {
        return { ok: false, error: `Invalid note entry for ${ticker}.` };
      }
      const validated = validateThesisNoteInput(rawNote);
      if (!validated.ok) {
        return { ok: false, error: `Invalid note for ${ticker}: ${validated.error}` };
      }
      if (rawNote.created_at !== undefined && !isValidIsoTimestamp(rawNote.created_at)) {
        return { ok: false, error: `Invalid created_at timestamp for ${ticker}.` };
      }
      if (rawNote.updated_at !== undefined && !isValidIsoTimestamp(rawNote.updated_at)) {
        return { ok: false, error: `Invalid updated_at timestamp for ${ticker}.` };
      }
      const created_at = isValidIsoTimestamp(rawNote.created_at)
        ? rawNote.created_at
        : fallbackNow;
      const updated_at = isValidIsoTimestamp(rawNote.updated_at)
        ? rawNote.updated_at
        : created_at;

      notes[ticker] = {
        ticker,
        thesis: validated.value.thesis,
        target_price: validated.value.target_price,
        conviction: validated.value.conviction,
        tags: validated.value.tags,
        created_at,
        updated_at,
      };
    }
  }

  // Snapshots
  const snapshots: Record<string, Record<string, StoredScoreSnapshot>> = {};
  if (hasSnapshots) {
    if (!isPlainObject(parsed.snapshots)) {
      return { ok: false, error: 'Invalid backup file: "snapshots" must be an object.' };
    }
    const fields: Array<keyof StoredScoreSnapshot> = [
      'price',
      'w52_high',
      'w52_low',
      'overall',
      'value',
      'growth',
      'quality',
      'momentum',
      'health',
    ];

    for (const [dateKey, rawDay] of Object.entries(parsed.snapshots)) {
      if (!isValidIsoDate(dateKey)) {
        return { ok: false, error: `Invalid snapshot date: ${dateKey}` };
      }
      if (!isPlainObject(rawDay)) {
        return { ok: false, error: `Invalid snapshot data for date ${dateKey}.` };
      }
      const dayMap: Record<string, StoredScoreSnapshot> = {};
      for (const [tickerKey, rawEntry] of Object.entries(rawDay)) {
        const ticker = normalizeTicker(tickerKey);
        if (!ticker) {
          return { ok: false, error: `Invalid ticker "${tickerKey}" in snapshot ${dateKey}.` };
        }
        if (!isPlainObject(rawEntry)) {
          return {
            ok: false,
            error: `Invalid snapshot entry for ${ticker} on ${dateKey}.`,
          };
        }

        const entry: StoredScoreSnapshot = {
          price: null,
          w52_high: null,
          w52_low: null,
          overall: null,
          value: null,
          growth: null,
          quality: null,
          momentum: null,
          health: null,
        };
        for (const field of fields) {
          const checked = validateStrictSnapshotNumber(rawEntry[field], field, ticker, dateKey);
          if (!checked.ok) return checked;
          entry[field] = checked.value;
        }
        dayMap[ticker] = entry;
      }
      if (Object.keys(dayMap).length > 0) {
        snapshots[dateKey] = dayMap;
      }
    }
  }

  const prunedSnapshots = pruneSnapshotDays(snapshots, MAX_SNAPSHOT_DAYS);
  const savedScreens = sanitizeSavedScreens(parsed.savedScreens);
  const screenerState = sanitizeScreenerFilterState(parsed.screenerState);
  const savedStrategies = sanitizeSavedStrategies(parsed.savedStrategies);

  const data: LocalStoreData = {
    version: STORAGE_VERSION,
    watchlist,
    notes,
    snapshots: prunedSnapshots,
    migratedLegacyWatchlist: true,
    migratedLegacyConfigs: true,
    ...(savedScreens.length > 0 ? { savedScreens } : {}),
    ...(screenerState ? { screenerState } : {}),
    ...(savedStrategies.length > 0 ? { savedStrategies } : {}),
  };

  const summary: ImportSummary = {
    watchlistCount: watchlist.length,
    notesCount: Object.keys(notes).length,
    snapshotDays: Object.keys(prunedSnapshots).length,
    ...(savedScreens.length > 0 ? { savedScreensCount: savedScreens.length } : {}),
    ...(savedStrategies.length > 0 ? { savedStrategiesCount: savedStrategies.length } : {}),
  };

  return {
    ok: true,
    value: {
      data,
      summary,
    },
  };
}

export function importStoreData(
  incoming: LocalStoreData,
  mode: 'replace' | 'merge',
  storage: StorageLike | null = getBrowserStorage()
): LocalStoreData {
  if (mode === 'replace') {
    const next: LocalStoreData = {
      version: STORAGE_VERSION,
      watchlist: [...incoming.watchlist],
      notes: { ...incoming.notes },
      snapshots: pruneSnapshotDays(incoming.snapshots, MAX_SNAPSHOT_DAYS),
      migratedLegacyWatchlist: true,
      migratedLegacyConfigs: true,
      ...(incoming.savedScreens && incoming.savedScreens.length > 0
        ? { savedScreens: [...incoming.savedScreens] }
        : {}),
      ...(incoming.screenerState ? { screenerState: incoming.screenerState } : {}),
      ...(incoming.savedStrategies && incoming.savedStrategies.length > 0
        ? { savedStrategies: [...incoming.savedStrategies] }
        : {}),
    };
    writeStore(next, storage);
    return next;
  }

  const current = migrateLegacyBuilderConfigs(storage);

  // Merge watchlist (preserve existing order, append new)
  const watchlist = [...current.watchlist];
  const seen = new Set(watchlist);
  for (const t of incoming.watchlist) {
    if (!seen.has(t)) {
      seen.add(t);
      watchlist.push(t);
    }
  }

  // Merge notes (keep the newer updated_at if a ticker exists in both)
  const notes: Record<string, ThesisNote> = { ...current.notes };
  for (const [ticker, note] of Object.entries(incoming.notes)) {
    const existing = notes[ticker];
    if (!existing || Date.parse(note.updated_at) >= Date.parse(existing.updated_at)) {
      notes[ticker] = note;
    }
  }

  // Merge snapshots by date & ticker, then enforce 60-day bound
  const mergedSnapshots: Record<string, Record<string, StoredScoreSnapshot>> = {};
  for (const [date, dayMap] of Object.entries(current.snapshots)) {
    mergedSnapshots[date] = { ...dayMap };
  }
  for (const [date, dayMap] of Object.entries(incoming.snapshots)) {
    mergedSnapshots[date] = {
      ...(mergedSnapshots[date] ?? {}),
      ...dayMap,
    };
  }

  // Merge saved screens by name (newer updated_at wins)
  const screenMap = new Map<string, SavedScreen>();
  for (const screen of current.savedScreens ?? []) {
    screenMap.set(screen.name, screen);
  }
  for (const screen of incoming.savedScreens ?? []) {
    const existing = screenMap.get(screen.name);
    if (!existing || Date.parse(screen.updated_at) >= Date.parse(existing.updated_at)) {
      screenMap.set(screen.name, screen);
    }
  }
  const mergedScreens = Array.from(screenMap.values());

  // Merge saved builder strategies by name (newer updated_at wins)
  const strategyMap = new Map<string, SavedBuilderStrategy>();
  for (const strat of current.savedStrategies ?? []) {
    strategyMap.set(strat.name, strat);
  }
  for (const strat of incoming.savedStrategies ?? []) {
    const existing = strategyMap.get(strat.name);
    if (!existing || Date.parse(strat.updated_at) >= Date.parse(existing.updated_at)) {
      strategyMap.set(strat.name, strat);
    }
  }
  const mergedStrategies = Array.from(strategyMap.values());

  const mergedScreenerState = incoming.screenerState ?? current.screenerState;

  const next: LocalStoreData = {
    version: STORAGE_VERSION,
    watchlist,
    notes,
    snapshots: pruneSnapshotDays(mergedSnapshots, MAX_SNAPSHOT_DAYS),
    migratedLegacyWatchlist: true,
    migratedLegacyConfigs: true,
    ...(mergedScreens.length > 0 ? { savedScreens: mergedScreens } : {}),
    ...(mergedScreenerState ? { screenerState: mergedScreenerState } : {}),
    ...(mergedStrategies.length > 0 ? { savedStrategies: mergedStrategies } : {}),
  };
  writeStore(next, storage);
  return next;
}
