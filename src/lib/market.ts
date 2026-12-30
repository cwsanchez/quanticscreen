const NY_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  hourCycle: 'h23',
});

function getNewYorkParts(date: Date) {
  const parts = NY_PARTS.formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') };
}

/**
 * Returns the most recent weekday 16:00 America/New_York at or before `now`, as
 * an exact instant independent of the server timezone. Market holidays and
 * early closes are not modelled.
 */
export function getLastCloseDate(now: Date = new Date()): Date {
  const today = getNewYorkParts(now);

  for (let daysBack = 0; ; daysBack++) {
    // 16:00 in New York is 20:00 UTC during EDT and 21:00 UTC during EST.
    const close = new Date(Date.UTC(today.year, today.month - 1, today.day - daysBack, 20));
    if (getNewYorkParts(close).hour !== 16) close.setUTCHours(21);

    const weekday = close.getUTCDay();
    if (weekday !== 0 && weekday !== 6 && close <= now) return close;
  }
}
