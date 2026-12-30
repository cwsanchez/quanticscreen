import { revalidateTag, unstable_cache } from 'next/cache';
import { fetchYahooFundamentals } from '@/lib/yahoo-fundamentals';
import { isEquity } from '@/lib/factors';
import { UNIVERSE_TICKERS } from '@/lib/tickers';
import { fetchPriceHistory, fetchStockMetrics } from '@/lib/yahoo';
import type { PriceHistoryPoint, StockMetrics, YahooFundamentals } from '@/types';

export const CACHE_REVALIDATE_SECONDS = 86_400; // 24 hours
export const CACHE_TTL_MS = CACHE_REVALIDATE_SECONDS * 1000;
export const REFRESH_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes
export const UNIVERSE_CONCURRENCY = 8;

/**
 * Part of the universe cache key, derived from the universe contents. Vercel's Data
 * Cache survives deployments, so without this a changed universe would keep serving
 * the previous ticker list until the 24-hour revalidation.
 */
export const UNIVERSE_CACHE_VERSION = `${UNIVERSE_TICKERS.length}-${UNIVERSE_TICKERS.join(',')}`;

/** Ranges that can be served by trimming the cached 1-year daily history. */
export const CACHED_RANGE_DAYS: Record<string, number> = {
  '1M': 31,
  '3M': 92,
  '6M': 183,
  '1Y': 366,
};

export const CACHE_TAGS = {
  UNIVERSE_METRICS: 'universe-metrics',
  STOCK_METRICS: 'stock-metrics',
  PRICE_HISTORY: 'price-history',
  FUNDAMENTALS: 'yahoo-fundamentals',
} as const;

export function stockMetricsTag(ticker: string): string {
  return `${CACHE_TAGS.STOCK_METRICS}:${normalizeTicker(ticker)}`;
}

export function priceHistoryTag(ticker: string): string {
  return `${CACHE_TAGS.PRICE_HISTORY}:${normalizeTicker(ticker)}`;
}

export function fundamentalsTag(ticker: string): string {
  return `${CACHE_TAGS.FUNDAMENTALS}:${normalizeTicker(ticker)}`;
}

function normalizeTicker(ticker: string): string {
  return ticker.trim().toUpperCase();
}

function ensureTimestamp(metrics: StockMetrics, nowMs = Date.now()): StockMetrics {
  if (metrics.fetch_timestamp) return metrics;
  return { ...metrics, fetch_timestamp: new Date(nowMs).toISOString() };
}

function getTimestampMs(metrics: StockMetrics): number {
  if (!metrics.fetch_timestamp) return 0;
  const parsed = Date.parse(metrics.fetch_timestamp);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Sentinel error thrown inside cache producers so transient failures are never cached for 24h. */
class EmptyFetchError extends Error {
  constructor(message = 'Empty fetch result') {
    super(message);
    this.name = 'EmptyFetchError';
  }
}

function isNextCacheUnavailableError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.message.includes('incrementalCache missing') ||
    err.message.includes('static generation store missing')
  );
}

interface FallbackCacheEntry {
  value: unknown;
  expiresAt: number;
  tags: string[];
}

/**
 * In-process fallback cache used when Next.js's incremental cache is unavailable
 * (e.g. Vitest unit tests or standalone Node scripts).
 */
const fallbackCache = new Map<string, FallbackCacheEntry>();

/**
 * Short-lived overrides populated on explicit force refreshes so immediate reads
 * and the 15-minute cooldown observe the fresh fetch even before Next's async
 * tag revalidation finishes flushing.
 */
const stockRefreshOverrides = new Map<string, { metrics: StockMetrics; expiresAt: number }>();

/** Last known metrics per ticker for stale fallback when Yahoo Finance fails. */
const lastKnownStockMetrics = new Map<string, StockMetrics>();

/** Last known universe snapshot for resilient fallback if all live fetches fail. */
let lastKnownUniverse: StockMetrics[] | null = null;

/**
 * Freshly warmed universe batch from `/api/cron` so the next request after
 * `revalidateTag('universe-metrics', { expire: 0 })` can persist it into Next's
 * Data Cache immediately without double-fetching Yahoo Finance on a warm instance.
 */
const PENDING_WARM_TTL_MS = 5 * 60 * 1000;
let pendingWarmUniverse: { metrics: StockMetrics[]; warmedAt: number } | null = null;

function makeCacheKey(keyParts: string[]): string {
  return keyParts.join('::');
}

function setFallbackEntry(
  keyParts: string[],
  tags: string[],
  value: unknown,
  revalidateSeconds: number,
  nowMs = Date.now()
): void {
  fallbackCache.set(makeCacheKey(keyParts), {
    value,
    expiresAt: nowMs + revalidateSeconds * 1000,
    tags,
  });
}

function invalidateFallbackTag(tag: string): void {
  for (const [key, entry] of fallbackCache.entries()) {
    if (entry.tags.includes(tag)) {
      fallbackCache.delete(key);
    }
  }
}

/**
 * Revalidates a cache tag immediately using Next.js 16's two-argument
 * `revalidateTag(tag, { expire: 0 })` signature, falling back cleanly outside
 * Next.js request contexts (such as Vitest).
 */
export function safeRevalidateTag(tag: string): void {
  invalidateFallbackTag(tag);

  if (tag === CACHE_TAGS.UNIVERSE_METRICS) {
    pendingWarmUniverse = null;
  } else if (tag === CACHE_TAGS.STOCK_METRICS) {
    stockRefreshOverrides.clear();
  } else if (tag.startsWith(`${CACHE_TAGS.STOCK_METRICS}:`)) {
    const ticker = tag.slice(`${CACHE_TAGS.STOCK_METRICS}:`.length);
    stockRefreshOverrides.delete(ticker);
  }

  try {
    revalidateTag(tag, { expire: 0 });
  } catch (err) {
    if (!isNextCacheUnavailableError(err)) {
      console.error("Failed to revalidate cache tag \"%s\":", tag, err);
    }
  }
}

async function runCached<T>(
  keyParts: string[],
  tags: string[],
  revalidateSeconds: number,
  producer: () => Promise<T>,
  nowMs = Date.now()
): Promise<{ value: T; fromCache: boolean }> {
  let produced = false;
  const cachedFn = unstable_cache(
    async () => {
      produced = true;
      return producer();
    },
    keyParts,
    { revalidate: revalidateSeconds, tags }
  );

  try {
    const value = await cachedFn();
    return { value, fromCache: !produced };
  } catch (err) {
    if (!isNextCacheUnavailableError(err)) {
      throw err;
    }

    const key = makeCacheKey(keyParts);
    const existing = fallbackCache.get(key);
    if (existing && existing.expiresAt > nowMs) {
      return { value: existing.value as T, fromCache: true };
    }

    const value = await producer();
    setFallbackEntry(keyParts, tags, value, revalidateSeconds, nowMs);
    return { value, fromCache: false };
  }
}

/**
 * Executes an async worker over `items` with a bounded concurrency pool,
 * preserving result ordering.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await worker(items[current], current);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

async function fetchTickersConcurrently(
  tickers: readonly string[],
  options: { concurrency?: number; deadlineMs?: number } = {}
): Promise<{ metrics: StockMetrics[]; failed: number; timedOut: boolean }> {
  const concurrency = options.concurrency ?? UNIVERSE_CONCURRENCY;
  const deadlineMs = options.deadlineMs ?? Infinity;
  let timedOut = false;

  const outcomes = await mapWithConcurrency(tickers, concurrency, async (ticker) => {
    if (Date.now() >= deadlineMs) {
      timedOut = true;
      return null;
    }
    try {
      const fetched = await fetchStockMetrics(ticker);
      if (!fetched) return null;
      return ensureTimestamp(fetched);
    } catch (err) {
      console.error("Failed to fetch metrics for %s:", ticker, err);
      return null;
    }
  });

  const metrics: StockMetrics[] = [];
  let failed = 0;
  for (const item of outcomes) {
    if (item) {
      metrics.push(item);
      lastKnownStockMetrics.set(item.Ticker.toUpperCase(), item);
    } else {
      failed += 1;
    }
  }

  return { metrics, failed, timedOut };
}

/**
 * Loads metrics for the curated built-in universe, cached for 24 hours in
 * Next.js's Data Cache under tag `'universe-metrics'`.
 * Resilient to partial ticker failures: if individual tickers fail, the rest
 * still succeed.
 */
export async function getUniverseMetrics(): Promise<StockMetrics[]> {
  try {
    const { value } = await runCached(
      ['universe-metrics', UNIVERSE_CACHE_VERSION],
      [CACHE_TAGS.UNIVERSE_METRICS],
      CACHE_REVALIDATE_SECONDS,
      async () => {
        if (
          pendingWarmUniverse &&
          Date.now() - pendingWarmUniverse.warmedAt < PENDING_WARM_TTL_MS
        ) {
          const warmed = pendingWarmUniverse.metrics;
          pendingWarmUniverse = null;
          return warmed;
        }

        const { metrics } = await fetchTickersConcurrently(UNIVERSE_TICKERS);
        const equities = metrics.filter((m) => isEquity(m));
        if (equities.length === 0) {
          throw new EmptyFetchError('No universe metrics could be fetched');
        }
        return equities;
      }
    );

    lastKnownUniverse = value;
    for (const m of value) {
      lastKnownStockMetrics.set(m.Ticker.toUpperCase(), m);
    }
    return value;
  } catch (err) {
    if (err instanceof EmptyFetchError) {
      return lastKnownUniverse ?? [];
    }
    throw err;
  }
}

/** Derives sorted unique sectors from the given metrics or the cached universe. */
export async function getUniverseSectors(metrics?: StockMetrics[]): Promise<string[]> {
  const source = metrics ?? (await getUniverseMetrics());
  const sectors = new Set<string>();
  for (const m of source) {
    if (!isEquity(m)) continue;
    const sector = m.Sector?.trim();
    if (sector && sector !== 'N/A') {
      sectors.add(sector);
    }
  }
  return [...sectors].sort();
}

export interface StockMetricsLookupResult {
  metrics: StockMetrics | null;
  /** True when a live fetch failed and previously cached metrics were returned. */
  stale: boolean;
  /** True when `forceRefresh` was requested within the 15-minute cooldown window. */
  cooldown: boolean;
}

/**
 * Fetches and caches metrics for any ticker (curated universe or on-demand
 * out-of-universe lookup) with a 24-hour TTL and 15-minute force-refresh cooldown.
 */
export async function getStockMetrics(
  ticker: string,
  options: { forceRefresh?: boolean; nowMs?: number } = {}
): Promise<StockMetricsLookupResult> {
  const normalized = normalizeTicker(ticker);
  const forceRefresh = options.forceRefresh ?? false;
  const nowMs = options.nowMs ?? Date.now();
  const keyParts = ['stock-metrics', normalized];
  const tags = [CACHE_TAGS.STOCK_METRICS, stockMetricsTag(normalized)];

  const override = stockRefreshOverrides.get(normalized);
  if (override && override.expiresAt > nowMs) {
    const overrideAgeMs = nowMs - getTimestampMs(override.metrics);
    if (!forceRefresh) {
      return { metrics: override.metrics, stale: false, cooldown: false };
    }
    if (overrideAgeMs < REFRESH_COOLDOWN_MS) {
      return { metrics: override.metrics, stale: false, cooldown: true };
    }
  }

  let cached: StockMetrics | null = null;
  let fromCache = false;

  try {
    const result = await runCached(
      keyParts,
      tags,
      CACHE_REVALIDATE_SECONDS,
      async () => {
        const fetched = await fetchStockMetrics(normalized);
        if (!fetched) throw new EmptyFetchError(`No metrics for ${normalized}`);
        return ensureTimestamp(fetched, nowMs);
      },
      nowMs
    );
    cached = ensureTimestamp(result.value, nowMs);
    fromCache = result.fromCache;
    lastKnownStockMetrics.set(normalized, cached);
  } catch (err) {
    if (!(err instanceof EmptyFetchError)) throw err;
    const fallback = lastKnownStockMetrics.get(normalized) ?? null;
    if (fallback) {
      return { metrics: fallback, stale: true, cooldown: false };
    }
    return { metrics: null, stale: false, cooldown: false };
  }

  // If this invocation just fetched fresh data (cache miss), return it immediately.
  if (!fromCache) {
    if (forceRefresh) {
      stockRefreshOverrides.set(normalized, {
        metrics: cached,
        expiresAt: nowMs + REFRESH_COOLDOWN_MS,
      });
    }
    return { metrics: cached, stale: false, cooldown: false };
  }

  const cacheAgeMs = nowMs - getTimestampMs(cached);

  if (forceRefresh) {
    if (cacheAgeMs < REFRESH_COOLDOWN_MS) {
      return { metrics: cached, stale: false, cooldown: true };
    }

    const fresh = await fetchStockMetrics(normalized);
    if (!fresh) {
      return { metrics: cached, stale: true, cooldown: false };
    }

    const freshWithTs = ensureTimestamp(fresh, nowMs);
    safeRevalidateTag(stockMetricsTag(normalized));
    setFallbackEntry(keyParts, tags, freshWithTs, CACHE_REVALIDATE_SECONDS, nowMs);
    lastKnownStockMetrics.set(normalized, freshWithTs);
    stockRefreshOverrides.set(normalized, {
      metrics: freshWithTs,
      expiresAt: nowMs + REFRESH_COOLDOWN_MS,
    });
    return { metrics: freshWithTs, stale: false, cooldown: false };
  }

  // Regular read: if the cached entry is older than 24 hours, try refreshing live.
  if (cacheAgeMs >= CACHE_TTL_MS) {
    const fresh = await fetchStockMetrics(normalized);
    if (!fresh) {
      return { metrics: cached, stale: true, cooldown: false };
    }
    const freshWithTs = ensureTimestamp(fresh, nowMs);
    safeRevalidateTag(stockMetricsTag(normalized));
    setFallbackEntry(keyParts, tags, freshWithTs, CACHE_REVALIDATE_SECONDS, nowMs);
    lastKnownStockMetrics.set(normalized, freshWithTs);
    return { metrics: freshWithTs, stale: false, cooldown: false };
  }

  return { metrics: cached, stale: false, cooldown: false };
}

export interface PriceHistoryLookupResult {
  history: PriceHistoryPoint[];
  range: string;
  /** True when fetched live from Yahoo Finance; false when served from cache. */
  fresh: boolean;
}

/**
 * Loads price history for any ticker.
 * - For `1M`, `3M`, `6M`, and `1Y`: caches the full 1-year daily series for 24h
 *   and trims subsets cleanly without extra Yahoo requests.
 * - For `1D`, `1W`, `5Y`, and `MAX`: fetches live from Yahoo Finance.
 */
export async function getCachedPriceHistory(
  ticker: string,
  range: string = '1Y',
  nowMs = Date.now()
): Promise<PriceHistoryLookupResult> {
  const normalized = normalizeTicker(ticker);
  const normalizedRange = range.toUpperCase();
  const days = CACHED_RANGE_DAYS[normalizedRange];

  if (days) {
    try {
      const { value, fromCache } = await runCached(
        ['price-history', normalized, '1Y'],
        [CACHE_TAGS.PRICE_HISTORY, priceHistoryTag(normalized)],
        CACHE_REVALIDATE_SECONDS,
        async () => {
          const history = await fetchPriceHistory(normalized, '1Y');
          if (history.length === 0) {
            throw new EmptyFetchError(`Empty 1Y history for ${normalized}`);
          }
          return history;
        },
        nowMs
      );

      const cutoff = new Date(nowMs - days * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);
      const trimmed = value.filter((point) => point.date >= cutoff);
      return { history: trimmed, range: normalizedRange, fresh: !fromCache };
    } catch (err) {
      if (err instanceof EmptyFetchError) {
        return { history: [], range: normalizedRange, fresh: true };
      }
      throw err;
    }
  }

  const history = await fetchPriceHistory(normalized, normalizedRange);
  return { history, range: normalizedRange, fresh: true };
}

/**
 * Loads Yahoo Finance fundamentals history (annual + trailing) for any ticker,
 * cached for 24 hours in Next.js's Data Cache. Returns `null` when Yahoo has none.
 */
export async function getCachedYahooFundamentals(
  ticker: string,
  nowMs = Date.now()
): Promise<YahooFundamentals | null> {
  const normalized = normalizeTicker(ticker);
  try {
    const { value } = await runCached(
      ['yahoo-fundamentals', normalized],
      [CACHE_TAGS.FUNDAMENTALS, fundamentalsTag(normalized)],
      CACHE_REVALIDATE_SECONDS,
      async () => {
        const data = await fetchYahooFundamentals(normalized);
        if (!data) throw new EmptyFetchError(`No Yahoo fundamentals for ${normalized}`);
        return data;
      },
      nowMs
    );
    return value;
  } catch (err) {
    if (!(err instanceof EmptyFetchError)) {
      console.error("Yahoo fundamentals fetch failed for %s:", normalized, err);
    }
    return null;
  }
}

export interface WarmUniverseOptions {
  tickers?: readonly string[];
  concurrency?: number;
  timeBudgetMs?: number;
  revalidate?: boolean;
}

export interface WarmUniverseResult {
  refreshed: number;
  failed: number;
  universeSize: number;
  refreshedAt: string;
  timedOut: boolean;
}

/**
 * Revalidates the universe & per-stock cache tags and warms the curated
 * universe concurrently within an optional wall-clock time budget.
 */
export async function warmUniverseCache(
  options: WarmUniverseOptions = {}
): Promise<WarmUniverseResult> {
  const tickers = options.tickers ?? UNIVERSE_TICKERS;
  const concurrency = options.concurrency ?? UNIVERSE_CONCURRENCY;
  const deadlineMs =
    options.timeBudgetMs != null ? Date.now() + options.timeBudgetMs : Infinity;

  if (options.revalidate !== false) {
    safeRevalidateTag(CACHE_TAGS.UNIVERSE_METRICS);
    safeRevalidateTag(CACHE_TAGS.STOCK_METRICS);
  }

  const { metrics, failed, timedOut } = await fetchTickersConcurrently(tickers, {
    concurrency,
    deadlineMs,
  });

  const nowMs = Date.now();
  const refreshedAt = new Date(nowMs).toISOString();
  const equities = metrics.filter((m) => isEquity(m));

  if (equities.length > 0) {
    lastKnownUniverse = equities;
    pendingWarmUniverse = { metrics: equities, warmedAt: nowMs };
    setFallbackEntry(
      ['universe-metrics', UNIVERSE_CACHE_VERSION],
      [CACHE_TAGS.UNIVERSE_METRICS],
      equities,
      CACHE_REVALIDATE_SECONDS,
      nowMs
    );
  }

  for (const m of metrics) {
    const t = m.Ticker.toUpperCase();
    setFallbackEntry(
      ['stock-metrics', t],
      [CACHE_TAGS.STOCK_METRICS, stockMetricsTag(t)],
      m,
      CACHE_REVALIDATE_SECONDS,
      nowMs
    );
  }

  return {
    refreshed: metrics.length,
    failed,
    universeSize: tickers.length,
    refreshedAt,
    timedOut,
  };
}

/** Clears all in-process fallback caches and overrides (used in tests). */
export function clearMarketCache(): void {
  fallbackCache.clear();
  stockRefreshOverrides.clear();
  lastKnownStockMetrics.clear();
  lastKnownUniverse = null;
  pendingWarmUniverse = null;
}
