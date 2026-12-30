import type { EdgarAnnualRow, EdgarFactPoint, EdgarFundamentals, EdgarTtm } from '@/types';

/** Raw SEC EDGAR companyfacts JSON shape. */
export interface SecFactEntry {
  start?: string;
  end?: string;
  val?: number;
  accn?: string;
  fy?: number | null;
  fp?: string | null;
  form?: string;
  filed?: string;
  frame?: string;
}

export interface SecConceptData {
  label?: string;
  description?: string;
  units?: Record<string, SecFactEntry[]>;
}

export interface SecCompanyFacts {
  cik: number | string;
  entityName?: string;
  facts?: {
    'us-gaap'?: Record<string, SecConceptData>;
    dei?: Record<string, SecConceptData>;
    [taxonomy: string]: Record<string, SecConceptData> | undefined;
  };
}

export type DurationClass = 'quarter' | 'half' | 'nine_months' | 'annual';

const ANNUAL_FORMS = new Set(['10-K', '10-K/A', '20-F', '20-F/A', '40-F', '40-F/A']);
const INTERIM_FORMS = new Set(['10-Q', '10-Q/A']);
const PERIODIC_FORMS = new Set([...ANNUAL_FORMS, ...INTERIM_FORMS]);

interface TagSpec {
  taxonomy: 'us-gaap' | 'dei';
  tag: string;
}

const gaap = (tag: string): TagSpec => ({ taxonomy: 'us-gaap', tag });
const dei = (tag: string): TagSpec => ({ taxonomy: 'dei', tag });

export const CONCEPT_TAGS = {
  revenue: [
    gaap('RevenueFromContractWithCustomerExcludingAssessedTax'),
    gaap('Revenues'),
    gaap('SalesRevenueNet'),
    gaap('RevenueFromContractWithCustomerIncludingAssessedTax'),
    gaap('RevenuesNetOfInterestExpense'),
  ],
  netIncome: [
    gaap('NetIncomeLoss'),
    gaap('ProfitLoss'),
    gaap('NetIncomeLossAvailableToCommonStockholdersBasic'),
  ],
  dilutedEps: [
    gaap('EarningsPerShareDiluted'),
    gaap('EarningsPerShareBasic'),
  ],
  dilutedShares: [
    gaap('WeightedAverageNumberOfDilutedSharesOutstanding'),
    gaap('WeightedAverageNumberOfSharesOutstandingBasic'),
  ],
  sharesOutstanding: [
    dei('EntityCommonStockSharesOutstanding'),
    gaap('CommonStockSharesOutstanding'),
  ],
  stockholdersEquity: [
    gaap('StockholdersEquity'),
    gaap('StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'),
  ],
  cash: [
    gaap('CashAndCashEquivalentsAtCarryingValue'),
    gaap('CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents'),
  ],
  operatingCashFlow: [
    gaap('NetCashProvidedByUsedInOperatingActivities'),
  ],
  capex: [
    gaap('PaymentsToAcquirePropertyPlantAndEquipment'),
  ],
  // Debt tags are combined carefully to avoid double-counting current maturities.
  debtCombinedLongTerm: [
    gaap('LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities'),
    gaap('LongTermDebt'),
  ],
  debtNoncurrent: [
    gaap('LongTermDebtNoncurrent'),
    gaap('LongTermDebtAndCapitalLeaseObligations'),
  ],
  debtCurrentPortion: [
    gaap('LongTermDebtCurrent'),
    gaap('LongTermDebtAndCapitalLeaseObligationsCurrent'),
  ],
  debtCurrentTotal: [
    gaap('DebtCurrent'),
  ],
  shortTermBorrowings: [
    gaap('ShortTermBorrowings'),
  ],
  commercialPaper: [
    gaap('CommercialPaper'),
  ],
  otherShortTermBorrowings: [
    gaap('OtherShortTermBorrowings'),
  ],
} as const;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Parses YYYY-MM-DD as UTC midnight milliseconds, or NaN if invalid. */
function parseIsoDateMs(dateStr: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return Number.NaN;
  return Date.parse(`${dateStr}T00:00:00Z`);
}

/** Difference in whole days (`a - b`). */
export function diffDays(a: string, b: string): number {
  return Math.round((parseIsoDateMs(a) - parseIsoDateMs(b)) / MS_PER_DAY);
}

/** Classifies a duration fact by (end - start) days. */
export function classifyDuration(start: string, end: string): DurationClass | null {
  const days = diffDays(end, start);
  if (!Number.isFinite(days) || days <= 0) return null;
  if (days >= 350 && days <= 380) return 'annual';
  if (days >= 260 && days <= 290) return 'nine_months';
  if (days >= 170 && days <= 200) return 'half';
  if (days >= 80 && days <= 100) return 'quarter';
  return null;
}

/**
 * Labels a fiscal year from its period end date.
 * 52/53-week calendar-year filers occasionally close in the first week of January
 * (e.g. 2025-01-03), which belongs to the prior calendar fiscal year (FY2024).
 */
export function fiscalYearFromPeriodEnd(periodEnd: string): number {
  const year = Number(periodEnd.slice(0, 4));
  const month = Number(periodEnd.slice(5, 7));
  const day = Number(periodEnd.slice(8, 10));
  if (month === 1 && day <= 7) return year - 1;
  return year;
}

interface RawDurationFact {
  value: number;
  start: string;
  end: string;
  duration: DurationClass;
  filed: string;
  form: string;
  fp: string;
  accn: string;
  tag: string;
}

interface RawInstantFact {
  value: number;
  end: string;
  filed: string;
  form: string;
  fp: string;
  accn: string;
  tag: string;
}

/** Returns > 0 if `candidate` should replace `existing`. */
function compareFactPriority(
  candidate: { filed: string; form: string; fp: string; accn: string },
  existing: { filed: string; form: string; fp: string; accn: string },
  preferAnnualForm: boolean
): number {
  if (preferAnnualForm) {
    const cAnnual = ANNUAL_FORMS.has(candidate.form) ? 1 : 0;
    const eAnnual = ANNUAL_FORMS.has(existing.form) ? 1 : 0;
    if (cAnnual !== eAnnual) return cAnnual - eAnnual;

    const cFy = candidate.fp === 'FY' ? 1 : 0;
    const eFy = existing.fp === 'FY' ? 1 : 0;
    if (cFy !== eFy) return cFy - eFy;
  }

  const filedCmp = candidate.filed.localeCompare(existing.filed);
  if (filedCmp !== 0) return filedCmp;

  // Tie-break on annual form, then accession number.
  const cAnnual = ANNUAL_FORMS.has(candidate.form) ? 1 : 0;
  const eAnnual = ANNUAL_FORMS.has(existing.form) ? 1 : 0;
  if (cAnnual !== eAnnual) return cAnnual - eAnnual;

  return candidate.accn.localeCompare(existing.accn);
}

function getConceptEntries(
  facts: SecCompanyFacts['facts'],
  spec: TagSpec,
  unit: string
): SecFactEntry[] {
  const taxonomy = facts?.[spec.taxonomy];
  const concept = taxonomy?.[spec.tag];
  const entries = concept?.units?.[unit];
  return Array.isArray(entries) ? entries : [];
}

/**
 * Extracts deduplicated duration facts across a priority list of tags, stitching
 * across tags per `(durationClass, periodEnd)` so tag migrations over time stay seamless.
 */
function extractDurationFacts(
  facts: SecCompanyFacts['facts'],
  specs: readonly TagSpec[],
  unit: string
): Map<string, RawDurationFact> {
  const stitched = new Map<string, RawDurationFact>();

  for (const spec of specs) {
    const entries = getConceptEntries(facts, spec, unit);
    if (entries.length === 0) continue;

    // Resolve duplicates within this tag first.
    const perTag = new Map<string, RawDurationFact>();
    for (const entry of entries) {
      if (
        typeof entry.val !== 'number' ||
        !Number.isFinite(entry.val) ||
        typeof entry.start !== 'string' ||
        typeof entry.end !== 'string' ||
        typeof entry.form !== 'string' ||
        typeof entry.filed !== 'string' ||
        !PERIODIC_FORMS.has(entry.form)
      ) {
        continue;
      }

      const duration = classifyDuration(entry.start, entry.end);
      if (!duration) continue;

      const key = `${duration}|${entry.end}`;
      const candidate: RawDurationFact = {
        value: entry.val,
        start: entry.start,
        end: entry.end,
        duration,
        filed: entry.filed,
        form: entry.form,
        fp: entry.fp ?? '',
        accn: entry.accn ?? '',
        tag: spec.tag,
      };

      const existing = perTag.get(key);
      if (
        !existing ||
        compareFactPriority(candidate, existing, duration === 'annual') > 0
      ) {
        perTag.set(key, candidate);
      }
    }

    // Stitch: higher-priority tags win for any period they cover; lower-priority
    // tags fill in periods where higher-priority tags have no value.
    for (const [key, fact] of perTag) {
      if (!stitched.has(key)) {
        stitched.set(key, fact);
      }
    }
  }

  return stitched;
}

/**
 * Extracts deduplicated instant facts across a priority list of tags, stitched per `periodEnd`.
 */
function extractInstantFacts(
  facts: SecCompanyFacts['facts'],
  specs: readonly TagSpec[],
  unit: string
): Map<string, RawInstantFact> {
  const stitched = new Map<string, RawInstantFact>();

  for (const spec of specs) {
    const entries = getConceptEntries(facts, spec, unit);
    if (entries.length === 0) continue;

    const perTag = new Map<string, RawInstantFact>();
    for (const entry of entries) {
      if (
        typeof entry.val !== 'number' ||
        !Number.isFinite(entry.val) ||
        entry.start !== undefined ||
        typeof entry.end !== 'string' ||
        typeof entry.form !== 'string' ||
        typeof entry.filed !== 'string' ||
        !PERIODIC_FORMS.has(entry.form) ||
        Number.isNaN(parseIsoDateMs(entry.end))
      ) {
        continue;
      }

      const candidate: RawInstantFact = {
        value: entry.val,
        end: entry.end,
        filed: entry.filed,
        form: entry.form,
        fp: entry.fp ?? '',
        accn: entry.accn ?? '',
        tag: spec.tag,
      };

      const existing = perTag.get(entry.end);
      if (!existing || compareFactPriority(candidate, existing, false) > 0) {
        perTag.set(entry.end, candidate);
      }
    }

    for (const [end, fact] of perTag) {
      if (!stitched.has(end)) {
        stitched.set(end, fact);
      }
    }
  }

  return stitched;
}

/**
 * Computes conservative Total Debt per balance sheet date without double-counting:
 * 1. Long-term debt (total, including current maturities):
 *    - Prefer `LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities` or `LongTermDebt`.
 *    - Else combine noncurrent (`LongTermDebtNoncurrent` / `LongTermDebtAndCapitalLeaseObligations`)
 *      with either `DebtCurrent` (which already includes short-term borrowings & commercial paper)
 *      or the current portion (`LongTermDebtCurrent` / `LongTermDebtAndCapitalLeaseObligationsCurrent`).
 *    - Else if only `DebtCurrent` is present, use it.
 * 2. Short-term debt (added only when `DebtCurrent` was not used):
 *    - Prefer `ShortTermBorrowings`; otherwise sum `CommercialPaper` + `OtherShortTermBorrowings`.
 * Dates with none of these tags produce no entry (treated as null, never invented 0).
 */
function extractTotalDebtFacts(
  facts: SecCompanyFacts['facts']
): Map<string, RawInstantFact> {
  const combinedLt = extractInstantFacts(facts, CONCEPT_TAGS.debtCombinedLongTerm, 'USD');
  const noncurrent = extractInstantFacts(facts, CONCEPT_TAGS.debtNoncurrent, 'USD');
  const currentPortion = extractInstantFacts(facts, CONCEPT_TAGS.debtCurrentPortion, 'USD');
  const debtCurrent = extractInstantFacts(facts, CONCEPT_TAGS.debtCurrentTotal, 'USD');
  const stBorrowings = extractInstantFacts(facts, CONCEPT_TAGS.shortTermBorrowings, 'USD');
  const commercialPaper = extractInstantFacts(facts, CONCEPT_TAGS.commercialPaper, 'USD');
  const otherSt = extractInstantFacts(facts, CONCEPT_TAGS.otherShortTermBorrowings, 'USD');

  const allDates = new Set<string>([
    ...combinedLt.keys(),
    ...noncurrent.keys(),
    ...currentPortion.keys(),
    ...debtCurrent.keys(),
    ...stBorrowings.keys(),
    ...commercialPaper.keys(),
    ...otherSt.keys(),
  ]);

  const result = new Map<string, RawInstantFact>();

  for (const end of allDates) {
    const parts: RawInstantFact[] = [];
    let usedDebtCurrent = false;

    const comb = combinedLt.get(end);
    const nc = noncurrent.get(end);
    const cp = currentPortion.get(end);
    const dc = debtCurrent.get(end);

    if (comb) {
      parts.push(comb);
    } else if (nc) {
      parts.push(nc);
      if (dc) {
        parts.push(dc);
        usedDebtCurrent = true;
      } else if (cp) {
        parts.push(cp);
      }
    } else if (dc) {
      parts.push(dc);
      usedDebtCurrent = true;
    } else if (cp) {
      parts.push(cp);
    }

    if (!usedDebtCurrent) {
      const stb = stBorrowings.get(end);
      if (stb) {
        parts.push(stb);
      } else {
        const paper = commercialPaper.get(end);
        const other = otherSt.get(end);
        if (paper) parts.push(paper);
        if (other) parts.push(other);
      }
    }

    if (parts.length === 0) continue;

    const total = parts.reduce((sum, p) => sum + p.value, 0);
    const latestPart = parts.reduce((a, b) => (b.filed > a.filed ? b : a));
    const tags = parts.map((p) => p.tag).join(' + ');

    result.set(end, {
      value: total,
      end,
      filed: latestPart.filed,
      form: latestPart.form,
      fp: latestPart.fp,
      accn: latestPart.accn,
      tag: tags,
    });
  }

  return result;
}

function toDurationPoint(fact: RawDurationFact): EdgarFactPoint {
  return {
    value: fact.value,
    periodEnd: fact.end,
    periodStart: fact.start,
    filed: fact.filed,
    tag: fact.tag,
    form: fact.form,
  };
}

function toInstantPoint(fact: RawInstantFact): EdgarFactPoint {
  return {
    value: fact.value,
    periodEnd: fact.end,
    filed: fact.filed,
    tag: fact.tag,
    form: fact.form,
  };
}

/**
 * Extracts annual duration facts sorted chronologically (oldest -> newest).
 * Prefers facts from annual forms (10-K/20-F/40-F).
 */
function getAnnualDurationFacts(
  map: Map<string, RawDurationFact>
): RawDurationFact[] {
  const annuals = [...map.values()].filter((f) => f.duration === 'annual');
  // Prefer annual forms; only keep 10-Q annuals if no annual form exists for that fiscal year.
  const byFy = new Map<number, RawDurationFact>();
  for (const fact of annuals) {
    const fy = fiscalYearFromPeriodEnd(fact.end);
    const existing = byFy.get(fy);
    if (!existing) {
      byFy.set(fy, fact);
      continue;
    }
    const cAnnual = ANNUAL_FORMS.has(fact.form) ? 1 : 0;
    const eAnnual = ANNUAL_FORMS.has(existing.form) ? 1 : 0;
    if (cAnnual > eAnnual || (cAnnual === eAnnual && fact.end > existing.end)) {
      byFy.set(fy, fact);
    }
  }
  return [...byFy.values()].sort((a, b) => a.end.localeCompare(b.end));
}

/**
 * Computes TTM for an additive duration metric (revenue, net income, EPS, OCF, capex):
 * 1. If latest annual ends >= latest interim end, TTM = latest annual.
 * 2. Else YTD method: TTM = latest annual + current YTD - prior-year YTD (same duration class,
 *    current YTD starts right after latest annual end, prior YTD ends ~1 year earlier).
 * 3. Fallback: sum of the last 4 contiguous discrete quarters.
 * 4. Otherwise null.
 */
function computeAdditiveTtm(
  map: Map<string, RawDurationFact>
): EdgarFactPoint | null {
  const all = [...map.values()];
  if (all.length === 0) return null;

  const annuals = getAnnualDurationFacts(map);
  const latestAnnual = annuals.length > 0 ? annuals[annuals.length - 1] : null;
  const interims = all
    .filter((f) => f.duration !== 'annual')
    .sort((a, b) => b.end.localeCompare(a.end));

  const latestInterimEnd = interims.length > 0 ? interims[0].end : null;

  // Case 1: Latest annual is already at or after the latest interim period.
  if (latestAnnual && (!latestInterimEnd || latestAnnual.end >= latestInterimEnd)) {
    return toDurationPoint(latestAnnual);
  }

  // Case 2: YTD method (latestAnnual + currentYTD - priorYTD).
  if (latestAnnual && latestInterimEnd && latestInterimEnd > latestAnnual.end) {
    // Current YTD must end after latestAnnual and start immediately after latestAnnual.end.
    const ytdCandidates = interims.filter((f) => {
      if (f.end <= latestAnnual.end) return false;
      const startGap = diffDays(f.start, latestAnnual.end);
      return startGap >= 0 && startGap <= 10;
    });

    for (const currentYtd of ytdCandidates) {
      // Find matching prior-year YTD with the same duration class ending ~1 year earlier.
      const priorMatches = interims.filter((f) => {
        if (f.duration !== currentYtd.duration) return false;
        const endDiff = diffDays(currentYtd.end, f.end);
        if (endDiff < 340 || endDiff > 390) return false;
        const startOffset = Math.abs(diffDays(f.start, latestAnnual.start));
        return startOffset <= 15;
      });

      if (priorMatches.length > 0) {
        // Pick the closest to 365 days prior.
        priorMatches.sort(
          (a, b) =>
            Math.abs(diffDays(currentYtd.end, a.end) - 365) -
            Math.abs(diffDays(currentYtd.end, b.end) - 365)
        );
        const priorYtd = priorMatches[0];
        const filed =
          currentYtd.filed >= latestAnnual.filed ? currentYtd.filed : latestAnnual.filed;
        const tag =
          currentYtd.tag === latestAnnual.tag
            ? currentYtd.tag
            : `${latestAnnual.tag} / ${currentYtd.tag}`;

        return {
          value: latestAnnual.value + currentYtd.value - priorYtd.value,
          periodEnd: currentYtd.end,
          periodStart: priorYtd.end,
          filed,
          tag,
          form: `${latestAnnual.form}+${currentYtd.form}`,
        };
      }
    }
  }

  // Case 3: Fallback to summing 4 contiguous discrete quarters.
  const quarters = interims
    .filter((f) => f.duration === 'quarter')
    .sort((a, b) => b.end.localeCompare(a.end));

  if (quarters.length >= 4) {
    const recent4 = quarters.slice(0, 4);
    let contiguous = true;
    for (let i = 0; i < 3; i++) {
      const gap = diffDays(recent4[i].start, recent4[i + 1].end);
      if (gap < 0 || gap > 10) {
        contiguous = false;
        break;
      }
    }
    const totalSpan = diffDays(recent4[0].end, recent4[3].start);
    if (contiguous && totalSpan >= 345 && totalSpan <= 385) {
      const sum = recent4.reduce((acc, q) => acc + q.value, 0);
      const latestFiled = recent4.reduce((a, b) => (b.filed > a.filed ? b : a)).filed;
      return {
        value: sum,
        periodEnd: recent4[0].end,
        periodStart: recent4[3].start,
        filed: latestFiled,
        tag: recent4[0].tag,
        form: recent4[0].form,
      };
    }
  }

  return null;
}

/**
 * Latest value for a non-additive duration metric (e.g. weighted average diluted shares).
 * Never sums quarters; returns the latest annual or most recent interim value.
 */
function computeLatestDuration(
  map: Map<string, RawDurationFact>
): EdgarFactPoint | null {
  const annuals = getAnnualDurationFacts(map);
  const latestAnnual = annuals.length > 0 ? annuals[annuals.length - 1] : null;
  const interims = [...map.values()]
    .filter((f) => f.duration !== 'annual')
    .sort((a, b) => b.end.localeCompare(a.end));

  const latestInterim = interims[0] ?? null;
  if (latestAnnual && (!latestInterim || latestAnnual.end >= latestInterim.end)) {
    return toDurationPoint(latestAnnual);
  }
  if (!latestInterim) return null;

  // Prefer the longest YTD duration ending on the latest interim date.
  const sameEnd = interims.filter((f) => f.end === latestInterim.end);
  const durationRank: Record<DurationClass, number> = {
    annual: 4,
    nine_months: 3,
    half: 2,
    quarter: 1,
  };
  sameEnd.sort((a, b) => durationRank[b.duration] - durationRank[a.duration]);
  return toDurationPoint(sameEnd[0]);
}

function getLatestInstant(
  map: Map<string, RawInstantFact>
): EdgarFactPoint | null {
  let latest: RawInstantFact | null = null;
  for (const fact of map.values()) {
    if (!latest || fact.end > latest.end) {
      latest = fact;
    }
  }
  return latest ? toInstantPoint(latest) : null;
}

/**
 * Matches an instant fact to a fiscal year end date, preferring the closest date.
 * When `annualFormsOnly` is true, only facts from annual forms (10-K/20-F/40-F)
 * are considered (used for cover-page share counts reported weeks after FY end
 * so an interim 10-Q count is never misattributed to a fiscal year).
 */
function matchInstantToPeriodEnd(
  map: Map<string, RawInstantFact>,
  periodEnd: string,
  maxBeforeDays = 10,
  maxAfterDays = 10,
  annualFormsOnly = false
): EdgarFactPoint | null {
  let best: { fact: RawInstantFact; absDiff: number } | null = null;
  for (const fact of map.values()) {
    if (annualFormsOnly && !ANNUAL_FORMS.has(fact.form)) continue;
    const diff = diffDays(fact.end, periodEnd); // positive means fact.end is after periodEnd
    if (diff < -maxBeforeDays || diff > maxAfterDays) continue;
    const absDiff = Math.abs(diff);
    if (
      !best ||
      absDiff < best.absDiff ||
      (absDiff === best.absDiff &&
        compareFactPriority(fact, best.fact, true) > 0)
    ) {
      best = { fact, absDiff };
    }
  }
  return best ? toInstantPoint(best.fact) : null;
}

/**
 * Matches an annual shares-outstanding instant fact to a fiscal year end:
 * 1. Prefer balance-sheet `us-gaap:CommonStockSharesOutstanding` within ±10 days of FY end.
 * 2. Otherwise fall back to the closest annual-filing cover-page
 *    `dei:EntityCommonStockSharesOutstanding` within [-10, +90] days of FY end
 *    (covers 60/75/90-day SEC 10-K deadlines without picking a Q1 10-Q count).
 */
function matchAnnualSharesOutstanding(
  balanceSheetSharesMap: Map<string, RawInstantFact>,
  coverSharesMap: Map<string, RawInstantFact>,
  periodEnd: string
): EdgarFactPoint | null {
  return (
    matchInstantToPeriodEnd(balanceSheetSharesMap, periodEnd, 10, 10) ??
    matchInstantToPeriodEnd(coverSharesMap, periodEnd, 10, 90, true)
  );
}

function computeFreeCashFlow(
  ocf: EdgarFactPoint | null,
  capex: EdgarFactPoint | null
): EdgarFactPoint | null {
  if (!ocf || !capex) return null;
  // Require both components to describe the same reporting period end (within 10 days).
  if (Math.abs(diffDays(ocf.periodEnd, capex.periodEnd)) > 10) return null;
  return {
    value: ocf.value - capex.value,
    periodEnd: ocf.periodEnd,
    periodStart: ocf.periodStart,
    filed: ocf.filed >= capex.filed ? ocf.filed : capex.filed,
    tag: `${ocf.tag} - ${capex.tag}`,
    form: ocf.form,
  };
}

export function padCik(cik: number | string): string {
  return String(cik).replace(/\D/g, '').padStart(10, '0');
}

/**
 * Parses a raw SEC EDGAR `companyfacts` JSON document into clean annual series and TTM metrics.
 * Missing concepts are always `null`, never `0`.
 */
export function parseCompanyFacts(
  raw: SecCompanyFacts,
  options?: { maxAnnualYears?: number; fetchedAt?: string }
): EdgarFundamentals {
  const maxAnnualYears = options?.maxAnnualYears ?? 8;
  const facts = raw.facts ?? {};

  const revenueMap = extractDurationFacts(facts, CONCEPT_TAGS.revenue, 'USD');
  const netIncomeMap = extractDurationFacts(facts, CONCEPT_TAGS.netIncome, 'USD');
  const epsMap = extractDurationFacts(facts, CONCEPT_TAGS.dilutedEps, 'USD/shares');
  const dilutedSharesMap = extractDurationFacts(facts, CONCEPT_TAGS.dilutedShares, 'shares');
  const ocfMap = extractDurationFacts(facts, CONCEPT_TAGS.operatingCashFlow, 'USD');
  const capexMap = extractDurationFacts(facts, CONCEPT_TAGS.capex, 'USD');

  const coverSharesMap = extractInstantFacts(
    facts,
    CONCEPT_TAGS.sharesOutstanding.filter((spec) => spec.taxonomy === 'dei'),
    'shares'
  );
  const balanceSheetSharesMap = extractInstantFacts(
    facts,
    CONCEPT_TAGS.sharesOutstanding.filter((spec) => spec.taxonomy === 'us-gaap'),
    'shares'
  );
  // Stitch for latest/TTM shares with dei taking precedence over us-gaap on identical end dates.
  const sharesOutMap = new Map<string, RawInstantFact>([
    ...balanceSheetSharesMap,
    ...coverSharesMap,
  ]);
  const equityMap = extractInstantFacts(facts, CONCEPT_TAGS.stockholdersEquity, 'USD');
  const cashMap = extractInstantFacts(facts, CONCEPT_TAGS.cash, 'USD');
  const debtMap = extractTotalDebtFacts(facts);

  const annualRevenue = getAnnualDurationFacts(revenueMap);
  const annualNetIncome = getAnnualDurationFacts(netIncomeMap);
  const annualEps = getAnnualDurationFacts(epsMap);
  const annualDilutedShares = getAnnualDurationFacts(dilutedSharesMap);
  const annualOcf = getAnnualDurationFacts(ocfMap);
  const annualCapex = getAnnualDurationFacts(capexMap);

  // Build fiscal-year spine from annual duration facts.
  const fyPeriodEnds = new Map<number, string>();
  const registerAnnuals = (list: RawDurationFact[]) => {
    for (const f of list) {
      const fy = fiscalYearFromPeriodEnd(f.end);
      const existing = fyPeriodEnds.get(fy);
      if (!existing || f.end > existing) {
        fyPeriodEnds.set(fy, f.end);
      }
    }
  };
  registerAnnuals(annualRevenue);
  registerAnnuals(annualNetIncome);
  registerAnnuals(annualOcf);
  registerAnnuals(annualEps);
  registerAnnuals(annualDilutedShares);
  registerAnnuals(annualCapex);

  // Index annual duration facts by fiscal year for O(1) lookup.
  const indexByFy = (list: RawDurationFact[]): Map<number, EdgarFactPoint> => {
    const out = new Map<number, EdgarFactPoint>();
    for (const f of list) {
      out.set(fiscalYearFromPeriodEnd(f.end), toDurationPoint(f));
    }
    return out;
  };

  const revByFy = indexByFy(annualRevenue);
  const niByFy = indexByFy(annualNetIncome);
  const epsByFy = indexByFy(annualEps);
  const dSharesByFy = indexByFy(annualDilutedShares);
  const ocfByFy = indexByFy(annualOcf);
  const capexByFy = indexByFy(annualCapex);

  const sortedYears = [...fyPeriodEnds.keys()].sort((a, b) => a - b);
  const selectedYears = sortedYears.slice(-maxAnnualYears);

  const annual: EdgarAnnualRow[] = selectedYears.map((fy) => {
    const periodEnd = fyPeriodEnds.get(fy)!;
    const ocf = ocfByFy.get(fy) ?? null;
    const capex = capexByFy.get(fy) ?? null;
    return {
      fiscalYear: fy,
      label: `FY${fy}`,
      periodEnd,
      revenue: revByFy.get(fy) ?? null,
      netIncome: niByFy.get(fy) ?? null,
      dilutedEps: epsByFy.get(fy) ?? null,
      dilutedShares: dSharesByFy.get(fy) ?? null,
      sharesOutstanding: matchAnnualSharesOutstanding(
        balanceSheetSharesMap,
        coverSharesMap,
        periodEnd
      ),
      stockholdersEquity: matchInstantToPeriodEnd(equityMap, periodEnd),
      totalDebt: matchInstantToPeriodEnd(debtMap, periodEnd),
      cash: matchInstantToPeriodEnd(cashMap, periodEnd),
      operatingCashFlow: ocf,
      capex,
      freeCashFlow: computeFreeCashFlow(ocf, capex),
    };
  });

  const ttmOcf = computeAdditiveTtm(ocfMap);
  const ttmCapex = computeAdditiveTtm(capexMap);

  const ttm: EdgarTtm = {
    revenue: computeAdditiveTtm(revenueMap),
    netIncome: computeAdditiveTtm(netIncomeMap),
    dilutedEps: computeAdditiveTtm(epsMap),
    dilutedShares: computeLatestDuration(dilutedSharesMap),
    sharesOutstanding: getLatestInstant(sharesOutMap),
    stockholdersEquity: getLatestInstant(equityMap),
    totalDebt: getLatestInstant(debtMap),
    cash: getLatestInstant(cashMap),
    operatingCashFlow: ttmOcf,
    capex: ttmCapex,
    freeCashFlow: computeFreeCashFlow(ttmOcf, ttmCapex),
  };

  return {
    cik: padCik(raw.cik),
    entityName: raw.entityName ?? '',
    fetchedAt: options?.fetchedAt ?? new Date().toISOString(),
    annual,
    ttm,
  };
}
