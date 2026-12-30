import fs from 'node:fs/promises';
import path from 'node:path';
import type { EdgarFundamentals, EdgarServiceHealth } from '@/types';
import { padCik, parseCompanyFacts, type SecCompanyFacts } from './edgar-parser';

/**
 * Used only when SEC_USER_AGENT is not set. SEC rejects User-Agents that contain
 * github.com, so this placeholder has none, and a warning is logged instead.
 */
export const DEFAULT_SEC_USER_AGENT = 'QuanticScreen contact@example.com';

const SEC_TICKERS_URL = 'https://www.sec.gov/files/company_tickers.json';
const SEC_COMPANY_FACTS_URL = (cik: string) =>
  `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`;

export const SEC_MIN_INTERVAL_MS = 150;
export const SEC_TIMEOUT_MS = 10_000;
export const TICKER_MAP_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const FACTS_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
export const NEGATIVE_TTL_MS = 15 * 60 * 1000; // 15 minutes

export interface SecTickerEntry {
  cik_str: number | string;
  ticker: string;
  title: string;
}

export interface TickerCikRecord {
  cik: string;
  ticker: string;
  title: string;
}

let warnedMissingUserAgent = false;

export function getSecUserAgent(): string {
  const configured = process.env.SEC_USER_AGENT?.trim();
  if (configured) return configured;
  if (!warnedMissingUserAgent) {
    warnedMissingUserAgent = true;
    console.warn(
      `SEC_USER_AGENT is not set; using placeholder "${DEFAULT_SEC_USER_AGENT}". ` +
        'Set SEC_USER_AGENT to "AppName contact@example.com" with a real contact email so SEC accepts requests.'
    );
  }
  return DEFAULT_SEC_USER_AGENT;
}

export function getSecFixtureDir(): string | null {
  const dir = process.env.SEC_FIXTURE_DIR?.trim();
  return dir || null;
}

/** Normalizes a stock ticker to SEC's format (uppercase, dots converted to dashes e.g. BRK.B -> BRK-B). */
export function normalizeSecTicker(ticker: string): string {
  return ticker.trim().toUpperCase().replace(/\./g, '-');
}

/** Builds a ticker -> CIK map from SEC's `company_tickers.json` payload. */
export function parseTickerMap(
  raw: Record<string, SecTickerEntry>
): Map<string, TickerCikRecord> {
  const map = new Map<string, TickerCikRecord>();
  for (const entry of Object.values(raw)) {
    if (!entry || typeof entry.ticker !== 'string' || entry.cik_str == null) continue;
    const normalized = normalizeSecTicker(entry.ticker);
    const cik = padCik(entry.cik_str);
    if (!normalized || !cik) continue;
    map.set(normalized, {
      cik,
      ticker: normalized,
      title: typeof entry.title === 'string' ? entry.title : '',
    });
  }
  return map;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

type FetchFn = typeof fetch;

export interface EdgarClientOptions {
  fetchImpl?: FetchFn;
  minIntervalMs?: number;
  timeoutMs?: number;
  tickerMapTtlMs?: number;
  factsTtlMs?: number;
  negativeTtlMs?: number;
  now?: () => number;
  fixtureDir?: string | null;
}

/**
 * Serialized, rate-limited, in-memory-cached SEC EDGAR client.
 * - Sends the required User-Agent and Accept-Encoding headers on every request.
 * - Enforces at least `minIntervalMs` (default 150ms) between SEC request starts (< 7 req/s).
 * - Deduplicates concurrent requests for the ticker map and for each CIK.
 * - Caches ticker map (~24h), parsed company facts (~12h), and negative lookups (~15m).
 * - Treats non-200 responses and network errors as unavailable (`null`), never throwing.
 */
export class EdgarClient {
  private readonly fetchImpl: FetchFn;
  private readonly minIntervalMs: number;
  private readonly timeoutMs: number;
  private readonly tickerMapTtlMs: number;
  private readonly factsTtlMs: number;
  private readonly negativeTtlMs: number;
  private readonly now: () => number;
  private readonly explicitFixtureDir: string | null | undefined;

  private queueTail: Promise<void> = Promise.resolve();
  private lastRequestStart = 0;

  private tickerMapCache: CacheEntry<Map<string, TickerCikRecord>> | null = null;
  private inFlightTickerMap: Promise<Map<string, TickerCikRecord> | null> | null = null;

  private factsCache = new Map<string, CacheEntry<EdgarFundamentals | null>>();
  private negativeTickerCache = new Map<string, number>();
  private inFlightFacts = new Map<string, Promise<EdgarFundamentals | null>>();
  private tickerToCikIndex = new Map<string, string>();

  private lastSuccessAt: string | null = null;
  private lastErrorAt: string | null = null;
  private lastErrorReason: string | null = null;
  private consecutiveFailures = 0;

  private recordSuccess(): void {
    this.lastSuccessAt = new Date(this.now()).toISOString();
    this.consecutiveFailures = 0;
  }

  private recordFailure(reason: string): void {
    this.lastErrorAt = new Date(this.now()).toISOString();
    this.lastErrorReason = reason;
    this.consecutiveFailures += 1;
  }

  constructor(options: EdgarClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.minIntervalMs = options.minIntervalMs ?? SEC_MIN_INTERVAL_MS;
    this.timeoutMs = options.timeoutMs ?? SEC_TIMEOUT_MS;
    this.tickerMapTtlMs = options.tickerMapTtlMs ?? TICKER_MAP_TTL_MS;
    this.factsTtlMs = options.factsTtlMs ?? FACTS_TTL_MS;
    this.negativeTtlMs = options.negativeTtlMs ?? NEGATIVE_TTL_MS;
    this.now = options.now ?? (() => Date.now());
    this.explicitFixtureDir = options.fixtureDir;
  }

  private resolveFixtureDir(): string | null {
    if (this.explicitFixtureDir !== undefined) return this.explicitFixtureDir;
    return getSecFixtureDir();
  }

  private async scheduleSecFetch(url: string): Promise<Response | null> {
    const waitTurn = this.queueTail.then(async () => {
      const elapsed = this.now() - this.lastRequestStart;
      const waitMs = this.minIntervalMs - elapsed;
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
      this.lastRequestStart = this.now();
    });
    // Ensure queue continues even if a prior turn rejected.
    this.queueTail = waitTurn.catch(() => {});
    await waitTurn;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(url, {
        headers: {
          'User-Agent': getSecUserAgent(),
          'Accept-Encoding': 'gzip, deflate',
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      return res;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async readFixtureJson<T>(filename: string): Promise<T | null> {
    const dir = this.resolveFixtureDir();
    if (!dir) return null;
    try {
      const fullPath = path.join(dir, filename);
      const raw = await fs.readFile(fullPath, 'utf8');
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async getTickerMap(): Promise<Map<string, TickerCikRecord> | null> {
    const now = this.now();
    if (this.tickerMapCache && this.tickerMapCache.expiresAt > now) {
      return this.tickerMapCache.value;
    }
    if (this.inFlightTickerMap) return this.inFlightTickerMap;

    const promise = (async () => {
      try {
        let raw: Record<string, SecTickerEntry> | null = null;
        if (this.resolveFixtureDir()) {
          raw = await this.readFixtureJson<Record<string, SecTickerEntry>>(
            'company_tickers.json'
          );
        } else {
          const res = await this.scheduleSecFetch(SEC_TICKERS_URL);
          if (!res || !res.ok) {
            this.recordFailure(
              res ? `SEC ticker map HTTP ${res.status}` : 'SEC ticker map unreachable'
            );
            return null;
          }
          raw = (await res.json()) as Record<string, SecTickerEntry>;
        }
        if (!raw) return null;
        const map = parseTickerMap(raw);
        this.recordSuccess();
        this.tickerMapCache = {
          value: map,
          expiresAt: this.now() + this.tickerMapTtlMs,
        };
        return map;
      } catch {
        this.recordFailure('Failed to parse SEC ticker map');
        return null;
      } finally {
        this.inFlightTickerMap = null;
      }
    })();

    this.inFlightTickerMap = promise;
    return promise;
  }

  async lookupCik(ticker: string): Promise<string | null> {
    const normalized = normalizeSecTicker(ticker);
    if (!normalized) return null;

    const negExp = this.negativeTickerCache.get(normalized);
    if (negExp && negExp > this.now()) {
      return null;
    }

    const map = await this.getTickerMap();
    if (!map) return null;

    const entry = map.get(normalized);
    if (!entry) {
      this.negativeTickerCache.set(normalized, this.now() + this.negativeTtlMs);
      return null;
    }

    this.tickerToCikIndex.set(normalized, entry.cik);
    return entry.cik;
  }

  async fetchCompanyFactsByCik(cik: string): Promise<EdgarFundamentals | null> {
    const padded = padCik(cik);
    const now = this.now();
    const cached = this.factsCache.get(padded);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }

    const existing = this.inFlightFacts.get(padded);
    if (existing) return existing;

    const promise = (async () => {
      try {
        let raw: SecCompanyFacts | null = null;
        if (this.resolveFixtureDir()) {
          raw = await this.readFixtureJson<SecCompanyFacts>(`CIK${padded}.json`);
        } else {
          const res = await this.scheduleSecFetch(SEC_COMPANY_FACTS_URL(padded));
          if (!res || !res.ok) {
            // 404 simply means the entity has no XBRL companyfacts; other errors indicate SEC degradation.
            if (!res || res.status !== 404) {
              this.recordFailure(
                res
                  ? `SEC company facts HTTP ${res.status}`
                  : 'SEC company facts unreachable'
              );
            }
            // Cache 404 or failures briefly to avoid hammering SEC.
            this.factsCache.set(padded, {
              value: null,
              expiresAt: this.now() + this.negativeTtlMs,
            });
            return null;
          }
          raw = (await res.json()) as SecCompanyFacts;
        }

        if (!raw) {
          this.factsCache.set(padded, {
            value: null,
            expiresAt: this.now() + this.negativeTtlMs,
          });
          return null;
        }

        const parsed = parseCompanyFacts(raw, {
          fetchedAt: new Date(this.now()).toISOString(),
        });
        this.recordSuccess();
        this.factsCache.set(padded, {
          value: parsed,
          expiresAt: this.now() + this.factsTtlMs,
        });
        return parsed;
      } catch {
        this.recordFailure('Failed to parse SEC company facts');
        this.factsCache.set(padded, {
          value: null,
          expiresAt: this.now() + this.negativeTtlMs,
        });
        return null;
      } finally {
        this.inFlightFacts.delete(padded);
      }
    })();

    this.inFlightFacts.set(padded, promise);
    return promise;
  }

  async fetchFundamentals(ticker: string): Promise<EdgarFundamentals | null> {
    const normalized = normalizeSecTicker(ticker);
    if (!normalized) return null;
    const cik = await this.lookupCik(normalized);
    if (!cik) return null;
    return this.fetchCompanyFactsByCik(cik);
  }

  /**
   * Synchronous cache lookup without triggering any network or disk I/O.
   * - Returns `EdgarFundamentals` if cached and valid.
   * - Returns `null` if negatively cached (unknown ticker or 404/unavailable).
   * - Returns `undefined` if not yet fetched or expired.
   */
  getCachedFundamentals(ticker: string): EdgarFundamentals | null | undefined {
    const normalized = normalizeSecTicker(ticker);
    if (!normalized) return undefined;

    const now = this.now();
    const negExp = this.negativeTickerCache.get(normalized);
    if (negExp && negExp > now) return null;

    const cik =
      this.tickerToCikIndex.get(normalized) ??
      (this.tickerMapCache && this.tickerMapCache.expiresAt > now
        ? this.tickerMapCache.value.get(normalized)?.cik
        : undefined);
    if (!cik) return undefined;

    const cached = this.factsCache.get(cik);
    if (!cached || cached.expiresAt <= now) return undefined;
    return cached.value;
  }

  getHealthStatus(): EdgarServiceHealth {
    const status =
      this.consecutiveFailures > 0
        ? 'degraded'
        : this.lastSuccessAt !== null
          ? 'live'
          : 'idle';
    return {
      status,
      userAgentConfigured: Boolean(process.env.SEC_USER_AGENT?.trim()),
      lastSuccessAt: this.lastSuccessAt,
      lastErrorAt: this.lastErrorAt,
      lastErrorReason: this.lastErrorReason,
      consecutiveFailures: this.consecutiveFailures,
    };
  }

  clearCache(): void {
    this.tickerMapCache = null;
    this.inFlightTickerMap = null;
    this.factsCache.clear();
    this.negativeTickerCache.clear();
    this.inFlightFacts.clear();
    this.tickerToCikIndex.clear();
    this.lastSuccessAt = null;
    this.lastErrorAt = null;
    this.lastErrorReason = null;
    this.consecutiveFailures = 0;
  }
}

const defaultClient = new EdgarClient();

export function lookupCik(ticker: string): Promise<string | null> {
  return defaultClient.lookupCik(ticker);
}

export function fetchEdgarFundamentals(
  ticker: string
): Promise<EdgarFundamentals | null> {
  return defaultClient.fetchFundamentals(ticker);
}

export function getCachedEdgarFundamentals(
  ticker: string
): EdgarFundamentals | null | undefined {
  return defaultClient.getCachedFundamentals(ticker);
}

export function getEdgarServiceHealth(): EdgarServiceHealth {
  return defaultClient.getHealthStatus();
}

export function clearEdgarCache(): void {
  defaultClient.clearCache();
}
