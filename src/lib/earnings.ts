import YahooFinance from 'yahoo-finance2';
import type { EarningsAvailability } from '@/types';

const yahooFinance = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

export const EARNINGS_TIMEOUT_MS = 4000;
export const EARNINGS_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const EARNINGS_ERROR_TTL_MS = 15 * 60 * 1000; // 15 minutes
const EARNINGS_CONCURRENCY = 4;

export interface UpcomingEarningsInfo {
  earningsDate: string; // YYYY-MM-DD
  earningsDateEnd: string | null;
  isEstimate: boolean;
}

interface CacheEntry {
  ok: boolean;
  value: UpcomingEarningsInfo | null;
  expiresAt: number;
}

const earningsCache = new Map<string, CacheEntry>();

export function clearEarningsCache(): void {
  earningsCache.clear();
}

function toIsoDate(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10);
    }
  }
  return null;
}

interface CalendarEventsLike {
  earnings?: {
    earningsDate?: unknown[];
    earningsCallDate?: unknown[];
    isEarningsDateEstimate?: boolean;
  };
}

/**
 * Extracts the next upcoming earnings date (on or after `todayIso`) from
 * Yahoo Finance's `calendarEvents` module.
 */
export function extractEarningsFromCalendarEvents(
  calendarEvents: CalendarEventsLike | null | undefined,
  todayIso: string
): UpcomingEarningsInfo | null {
  const earnings = calendarEvents?.earnings;
  if (!earnings) return null;

  const rawDates =
    Array.isArray(earnings.earningsDate) && earnings.earningsDate.length > 0
      ? earnings.earningsDate
      : Array.isArray(earnings.earningsCallDate)
        ? earnings.earningsCallDate
        : [];

  const upcoming = [...new Set(rawDates.map(toIsoDate).filter((d): d is string => d !== null))]
    .filter((d) => d >= todayIso)
    .sort((a, b) => a.localeCompare(b));

  if (upcoming.length === 0) return null;

  const start = upcoming[0];
  const end = upcoming.length > 1 && upcoming[1] !== start ? upcoming[1] : null;

  return {
    earningsDate: start,
    earningsDateEnd: end,
    isEstimate: Boolean(earnings.isEarningsDateEstimate),
  };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Earnings request timed out')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchOneTickerEarnings(
  ticker: string,
  todayIso: string
): Promise<{ ok: boolean; value: UpcomingEarningsInfo | null }> {
  const now = Date.now();
  const cached = earningsCache.get(ticker);
  if (cached && cached.expiresAt > now) {
    // Re-filter cached entry in case the date rolled past today
    const value =
      cached.value && cached.value.earningsDate >= todayIso ? cached.value : null;
    return { ok: cached.ok, value };
  }

  try {
    const quote = await withTimeout(
      yahooFinance.quoteSummary(ticker, { modules: ['calendarEvents'] }),
      EARNINGS_TIMEOUT_MS
    );
    const info = extractEarningsFromCalendarEvents(quote.calendarEvents, todayIso);
    earningsCache.set(ticker, {
      ok: true,
      value: info,
      expiresAt: now + EARNINGS_CACHE_TTL_MS,
    });
    return { ok: true, value: info };
  } catch {
    earningsCache.set(ticker, {
      ok: false,
      value: null,
      expiresAt: now + EARNINGS_ERROR_TTL_MS,
    });
    return { ok: false, value: null };
  }
}

/**
 * Fetches upcoming earnings dates for the digest universe only, using bounded
 * concurrency, per-request timeouts, and an in-memory TTL cache.
 * Never throws; failures are reflected in `status`.
 */
export async function fetchEarningsForTickers(
  tickers: string[],
  todayIso: string = new Date().toISOString().slice(0, 10)
): Promise<{
  status: EarningsAvailability;
  byTicker: Map<string, UpcomingEarningsInfo | null>;
}> {
  const unique = [...new Set(tickers)];
  const byTicker = new Map<string, UpcomingEarningsInfo | null>();
  if (unique.length === 0) {
    return { status: 'ok', byTicker };
  }

  let succeeded = 0;
  let failed = 0;

  for (let i = 0; i < unique.length; i += EARNINGS_CONCURRENCY) {
    const batch = unique.slice(i, i + EARNINGS_CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (ticker) => ({
        ticker,
        res: await fetchOneTickerEarnings(ticker, todayIso),
      }))
    );

    for (const { ticker, res } of results) {
      byTicker.set(ticker, res.value);
      if (res.ok) succeeded += 1;
      else failed += 1;
    }
  }

  const status: EarningsAvailability =
    failed === 0 ? 'ok' : succeeded === 0 ? 'unavailable' : 'partial';

  return { status, byTicker };
}
