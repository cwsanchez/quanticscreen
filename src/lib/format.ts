/** Shown wherever a value is missing, so "unknown" never looks like zero. */
export const EMPTY = '—';

type Nullable = number | null | undefined;

function isNumber(value: Nullable): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function formatNumber(value: Nullable, digits = 2): string {
  return isNumber(value) ? value.toFixed(digits) : EMPTY;
}

export function formatPercent(value: Nullable, digits = 2): string {
  return isNumber(value) ? `${value.toFixed(digits)}%` : EMPTY;
}

export function formatMoney(value: Nullable, digits = 2): string {
  return isNumber(value) ? `$${value.toFixed(digits)}` : EMPTY;
}

export function formatLarge(value: Nullable): string {
  if (!isNumber(value)) return EMPTY;
  const abs = Math.abs(value);
  if (abs >= 1e12) return `${(value / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  return value.toFixed(2);
}

export function formatDateTime(iso: string | null | undefined): string {
  const date = new Date(iso ?? '');
  if (Number.isNaN(date.getTime())) return EMPTY;
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatRelativeTime(iso: string | null | undefined): string {
  const then = new Date(iso ?? '').getTime();
  if (Number.isNaN(then)) return EMPTY;
  const mins = Math.round((Date.now() - then) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}
