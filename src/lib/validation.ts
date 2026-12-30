import type { ConvictionLevel } from '@/types';

export const CONVICTION_LEVELS: readonly ConvictionLevel[] = ['low', 'medium', 'high'];
export const MAX_THESIS_LENGTH = 4000;
export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 32;
export const MAX_TARGET_PRICE = 1_000_000_000;
export const MAX_WATCHLIST_BATCH = 50;

export function isValidTicker(ticker: string): boolean {
  return /^[A-Z0-9^.-]{1,12}$/.test(ticker.trim().toUpperCase());
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export interface ValidatedThesisNoteInput {
  thesis: string;
  target_price: number | null;
  conviction: ConvictionLevel;
  tags: string[];
}

export function normalizeTicker(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed || !isValidTicker(trimmed)) return null;
  return trimmed;
}

export function isValidIsoDate(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const parsed = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === raw;
}

export function validateThesisNoteInput(
  body: unknown
): ValidationResult<ValidatedThesisNoteInput> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const record = body as Record<string, unknown>;

  // Thesis text
  const rawThesis = record.thesis ?? '';
  if (typeof rawThesis !== 'string') {
    return { ok: false, error: 'Thesis must be a string.' };
  }
  const thesis = rawThesis.trim();
  if (thesis.length > MAX_THESIS_LENGTH) {
    return {
      ok: false,
      error: `Thesis must be at most ${MAX_THESIS_LENGTH} characters.`,
    };
  }

  // Target price (positive finite number or null)
  let target_price: number | null = null;
  const rawTarget = record.target_price;
  if (rawTarget !== undefined && rawTarget !== null && rawTarget !== '') {
    if (typeof rawTarget === 'boolean') {
      return { ok: false, error: 'Target price must be a positive number or null.' };
    }
    const num = typeof rawTarget === 'number' ? rawTarget : Number(rawTarget);
    if (!Number.isFinite(num) || num <= 0) {
      return { ok: false, error: 'Target price must be a positive number or null.' };
    }
    if (num > MAX_TARGET_PRICE) {
      return { ok: false, error: 'Target price is unrealistically large.' };
    }
    target_price = Math.round(num * 10000) / 10000;
  }

  // Conviction level
  let conviction: ConvictionLevel = 'medium';
  if (record.conviction !== undefined && record.conviction !== null && record.conviction !== '') {
    if (typeof record.conviction !== 'string') {
      return { ok: false, error: 'Conviction must be low, medium, or high.' };
    }
    const normalized = record.conviction.trim().toLowerCase();
    if (!CONVICTION_LEVELS.includes(normalized as ConvictionLevel)) {
      return { ok: false, error: 'Conviction must be low, medium, or high.' };
    }
    conviction = normalized as ConvictionLevel;
  }

  // Tags: array of short strings, trimmed, case-insensitively deduped, limited
  const tags: string[] = [];
  if (record.tags !== undefined && record.tags !== null) {
    if (!Array.isArray(record.tags)) {
      return { ok: false, error: 'Tags must be an array of strings.' };
    }
    const seen = new Set<string>();
    for (const rawTag of record.tags) {
      if (typeof rawTag !== 'string') {
        return { ok: false, error: 'Each tag must be a string.' };
      }
      const cleaned = rawTag.trim().replace(/\s+/g, ' ');
      if (!cleaned) continue;
      if (cleaned.length > MAX_TAG_LENGTH) {
        return {
          ok: false,
          error: `Each tag must be at most ${MAX_TAG_LENGTH} characters.`,
        };
      }
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        tags.push(cleaned);
      }
    }
    if (tags.length > MAX_TAGS) {
      return { ok: false, error: `At most ${MAX_TAGS} tags are allowed.` };
    }
  }

  if (thesis.length === 0 && target_price === null && tags.length === 0) {
    return {
      ok: false,
      error: 'Provide thesis text, a target price, or at least one tag.',
    };
  }

  return {
    ok: true,
    value: { thesis, target_price, conviction, tags },
  };
}

export function validateWatchlistAddInput(
  body: unknown
): ValidationResult<{ tickers: string[] }> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const record = body as Record<string, unknown>;
  const rawList: unknown[] =
    record.tickers !== undefined
      ? Array.isArray(record.tickers)
        ? record.tickers
        : [Symbol('invalid')]
      : record.ticker !== undefined
        ? [record.ticker]
        : [];

  if (record.tickers !== undefined && !Array.isArray(record.tickers)) {
    return { ok: false, error: 'tickers must be an array of ticker symbols.' };
  }

  if (rawList.length === 0) {
    return { ok: false, error: 'A ticker symbol is required.' };
  }

  if (rawList.length > MAX_WATCHLIST_BATCH) {
    return {
      ok: false,
      error: `At most ${MAX_WATCHLIST_BATCH} tickers can be added at once.`,
    };
  }

  const tickers: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawList) {
    const normalized = normalizeTicker(raw);
    if (!normalized) {
      return { ok: false, error: `Invalid ticker symbol: ${String(raw)}` };
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      tickers.push(normalized);
    }
  }

  return { ok: true, value: { tickers } };
}
