import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyDuration,
  fiscalYearFromPeriodEnd,
  padCik,
  parseCompanyFacts,
  type SecCompanyFacts,
} from '@/lib/edgar-parser';

const FIXTURE_DIR = path.join(__dirname, 'fixtures', 'edgar');

function loadFixture(filename: string): SecCompanyFacts {
  return JSON.parse(
    fs.readFileSync(path.join(FIXTURE_DIR, filename), 'utf8')
  ) as SecCompanyFacts;
}

describe('EDGAR parser helpers', () => {
  it('pads CIK strings and numbers to 10 digits', () => {
    expect(padCik(320193)).toBe('0000320193');
    expect(padCik('21344')).toBe('0000021344');
    expect(padCik('0000789019')).toBe('0000789019');
  });

  it('classifies duration lengths into quarter, half, nine_months, and annual', () => {
    expect(classifyDuration('2025-01-01', '2025-03-31')).toBe('quarter'); // 89d
    expect(classifyDuration('2025-01-01', '2025-03-28')).toBe('quarter'); // 86d (KO 52-wk)
    expect(classifyDuration('2025-01-01', '2025-06-30')).toBe('half'); // 180d
    expect(classifyDuration('2025-01-01', '2025-09-30')).toBe('nine_months'); // 272d
    expect(classifyDuration('2025-09-28', '2026-09-26')).toBe('annual'); // 363d
    expect(classifyDuration('2025-01-01', '2025-02-01')).toBeNull(); // 31d
    expect(classifyDuration('2025-01-01', '2027-01-01')).toBeNull(); // 730d
  });

  it('labels fiscal years from period end dates including early-January 52-week close', () => {
    expect(fiscalYearFromPeriodEnd('2026-09-26')).toBe(2026); // AAPL
    expect(fiscalYearFromPeriodEnd('2026-06-30')).toBe(2026); // MSFT
    expect(fiscalYearFromPeriodEnd('2025-12-31')).toBe(2025); // KO/JPM
    expect(fiscalYearFromPeriodEnd('2025-01-03')).toBe(2024); // 52-week calendar spillover
    expect(fiscalYearFromPeriodEnd('2026-01-31')).toBe(2026); // Jan 31 fiscal year (e.g. WMT)
  });
});

describe('parseCompanyFacts with real trimmed SEC fixtures', () => {
  it('parses AAPL annuals and uses latest annual as TTM when annual >= latest interim', () => {
    const parsed = parseCompanyFacts(loadFixture('CIK0000320193.json'));

    expect(parsed.cik).toBe('0000320193');
    expect(parsed.entityName).toBe('Apple Inc.');
    expect(parsed.annual.length).toBeGreaterThanOrEqual(5);

    const latestFy = parsed.annual[parsed.annual.length - 1];
    expect(latestFy.label).toBe('FY2026');
    expect(latestFy.periodEnd).toBe('2026-09-26');
    expect(latestFy.revenue?.value).toBeGreaterThan(400e9);
    expect(latestFy.revenue?.tag).toBe(
      'RevenueFromContractWithCustomerExcludingAssessedTax'
    );
    expect(latestFy.dilutedEps?.value).toBeCloseTo(8.98, 2);
    expect(latestFy.operatingCashFlow?.value).toBeGreaterThan(140e9);
    expect(latestFy.capex?.value).toBeGreaterThan(8e9);
    expect(latestFy.freeCashFlow?.value).toBe(
      latestFy.operatingCashFlow!.value - latestFy.capex!.value
    );

    // Total debt = LongTermDebt (78.11B) + CommercialPaper (2.00B), NOT double-counting LongTermDebtCurrent
    expect(latestFy.totalDebt?.value).toBeGreaterThan(79e9);
    expect(latestFy.totalDebt?.value).toBeLessThan(82e9);
    expect(latestFy.totalDebt?.tag).toContain('LongTermDebt');
    expect(latestFy.totalDebt?.tag).toContain('CommercialPaper');

    // AAPL FY2026 ended 2026-09-26, after Q3 2026-06-27 -> TTM equals FY2026
    expect(parsed.ttm.revenue?.periodEnd).toBe('2026-09-26');
    expect(parsed.ttm.revenue?.value).toBe(latestFy.revenue?.value);
    expect(parsed.ttm.freeCashFlow?.value).toBe(latestFy.freeCashFlow?.value);

    // Cover-page shares outstanding (instant, dei)
    expect(parsed.ttm.sharesOutstanding?.value).toBeGreaterThan(10e9);
    expect(parsed.ttm.sharesOutstanding?.tag).toBe(
      'EntityCommonStockSharesOutstanding'
    );
  });

  it('parses MSFT June fiscal year and computes Q1 YTD TTM (FY2026 + Q1_2027 - Q1_2026)', () => {
    const parsed = parseCompanyFacts(loadFixture('CIK0000789019.json'));
    const latestFy = parsed.annual[parsed.annual.length - 1];

    expect(latestFy.label).toBe('FY2026');
    expect(latestFy.periodEnd).toBe('2026-06-30');

    // TTM should advance to Q1 FY2027 (2026-09-30) via YTD method
    expect(parsed.ttm.revenue?.periodEnd).toBe('2026-09-30');
    expect(parsed.ttm.revenue!.value).toBeGreaterThan(latestFy.revenue!.value);

    // OCF TTM = FY2026 (182.94B) + Q1_2027 (58.00B) - Q1_2026 (45.06B) ~= 195.88B
    expect(parsed.ttm.operatingCashFlow?.periodEnd).toBe('2026-09-30');
    expect(parsed.ttm.operatingCashFlow!.value / 1e9).toBeCloseTo(195.88, 1);

    // Diluted EPS TTM = 17.95 + 4.92 - 3.72 = 19.15
    expect(parsed.ttm.dilutedEps?.periodEnd).toBe('2026-09-30');
    expect(parsed.ttm.dilutedEps!.value).toBeCloseTo(19.15, 2);

    // FCF TTM = OCF TTM - Capex TTM
    expect(parsed.ttm.freeCashFlow?.periodEnd).toBe('2026-09-30');
    expect(parsed.ttm.freeCashFlow?.value).toBe(
      parsed.ttm.operatingCashFlow!.value - parsed.ttm.capex!.value
    );

    // Non-additive diluted weighted shares must NOT be summed (~7.4B, not ~30B)
    expect(parsed.ttm.dilutedShares?.value).toBeGreaterThan(6e9);
    expect(parsed.ttm.dilutedShares?.value).toBeLessThan(10e9);
  });

  it('parses KO: ignores pure EPS unit, handles 53-week YTD TTM for cash flow, and stitches debt tag switch', () => {
    const parsed = parseCompanyFacts(loadFixture('CIK0000021344.json'));

    // Every annual EPS must be in USD/shares (never polluted by early `pure` unit)
    for (const row of parsed.annual) {
      if (row.dilutedEps) {
        expect(row.dilutedEps.value).toBeGreaterThan(0);
        expect(row.dilutedEps.value).toBeLessThan(20);
      }
    }

    // KO Q3 2026 ends 2026-10-02 vs prior-year Q3 2025-09-26 (371 days apart — 53-week shift)
    // OCF TTM = FY2025 (7.41B) + 9M_2026 (12.47B) - 9M_2025 (3.65B) ~= 16.23B
    expect(parsed.ttm.operatingCashFlow?.periodEnd).toBe('2026-10-02');
    expect(parsed.ttm.operatingCashFlow!.value / 1e9).toBeCloseTo(16.23, 1);
    expect(parsed.ttm.freeCashFlow?.periodEnd).toBe('2026-10-02');

    // KO switched from LongTermDebt (pre-2024) to LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities (2024+)
    const fy2023 = parsed.annual.find((r) => r.fiscalYear === 2023);
    const fy2024 = parsed.annual.find((r) => r.fiscalYear === 2024);
    const fy2025 = parsed.annual.find((r) => r.fiscalYear === 2025);
    expect(fy2023?.totalDebt?.value).toBeGreaterThan(35e9);
    expect(fy2025?.totalDebt?.value).toBeGreaterThan(43e9);
    expect(fy2025?.totalDebt?.tag).toContain(
      'LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities'
    );

    // KO has no us-gaap:CommonStockSharesOutstanding; annual shares must fall back to
    // 10-K cover-page dei:EntityCommonStockSharesOutstanding (~46-53 days after FY end)
    // without picking the next quarter's 10-Q cover count (~118 days after FY end).
    for (const row of parsed.annual) {
      expect(row.sharesOutstanding).not.toBeNull();
      expect(row.sharesOutstanding?.tag).toBe('EntityCommonStockSharesOutstanding');
      expect(row.sharesOutstanding?.form).toBe('10-K');
    }
    expect(fy2023?.sharesOutstanding).toMatchObject({
      value: 4_312_456_168,
      periodEnd: '2024-02-16',
      tag: 'EntityCommonStockSharesOutstanding',
      form: '10-K',
    });
    expect(fy2024?.sharesOutstanding).toMatchObject({
      value: 4_301_000_395,
      periodEnd: '2025-02-18',
      tag: 'EntityCommonStockSharesOutstanding',
      form: '10-K',
    });
    expect(fy2025?.sharesOutstanding).toMatchObject({
      value: 4_300_723_069,
      periodEnd: '2026-02-18',
      tag: 'EntityCommonStockSharesOutstanding',
      form: '10-K',
    });
  });

  it('prefers balance-sheet CommonStockSharesOutstanding at period end for AAPL, MSFT, JPM, and RIVN', () => {
    const cases = [
      { file: 'CIK0000320193.json', fy: 2026, expected: 14_532_259_000, periodEnd: '2026-09-26' },
      { file: 'CIK0000789019.json', fy: 2026, expected: 7_427_000_000, periodEnd: '2026-06-30' },
      { file: 'CIK0000019617.json', fy: 2025, expected: 2_696_200_000, periodEnd: '2025-12-31' },
      { file: 'CIK0001874178.json', fy: 2025, expected: 1_240_000_000, periodEnd: '2025-12-31' },
    ];

    for (const c of cases) {
      const parsed = parseCompanyFacts(loadFixture(c.file));
      for (const row of parsed.annual) {
        expect(row.sharesOutstanding).not.toBeNull();
        expect(row.sharesOutstanding?.tag).toBe('CommonStockSharesOutstanding');
        expect(row.sharesOutstanding?.periodEnd).toBe(row.periodEnd);
      }
      const target = parsed.annual.find((r) => r.fiscalYear === c.fy);
      expect(target?.sharesOutstanding).toMatchObject({
        value: c.expected,
        periodEnd: c.periodEnd,
        tag: 'CommonStockSharesOutstanding',
      });
    }
  });

  it('parses bank JPM: stitches Revenues annuals with RevenuesNetOfInterestExpense interims and keeps missing capex/FCF null', () => {
    const parsed = parseCompanyFacts(loadFixture('CIK0000019617.json'));
    const latestFy = parsed.annual[parsed.annual.length - 1];

    expect(latestFy.label).toBe('FY2025');
    expect(latestFy.revenue?.value).toBe(182_447_000_000);

    // TTM stitches FY2025 Revenues with Q3 2026/2025 RevenuesNetOfInterestExpense
    expect(parsed.ttm.revenue?.periodEnd).toBe('2026-09-30');
    expect(parsed.ttm.revenue!.value).toBeGreaterThan(180e9);

    // Bank does not report capex -> capex & FCF must be null, never 0
    expect(latestFy.capex).toBeNull();
    expect(latestFy.freeCashFlow).toBeNull();
    expect(parsed.ttm.capex).toBeNull();
    expect(parsed.ttm.freeCashFlow).toBeNull();

    // Cash falls back to CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents
    expect(parsed.ttm.cash?.value).toBeGreaterThan(100e9);
    expect(parsed.ttm.cash?.tag).toBe(
      'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents'
    );
  });

  it('parses RIVN: handles negative net income/EPS/FCF and stitches equity tag switch', () => {
    const parsed = parseCompanyFacts(loadFixture('CIK0001874178.json'));
    const fy2023 = parsed.annual.find((r) => r.fiscalYear === 2023);
    const fy2025 = parsed.annual.find((r) => r.fiscalYear === 2025);

    expect(fy2025?.netIncome?.value).toBeLessThan(0);
    expect(fy2025?.dilutedEps?.value).toBeLessThan(0);
    expect(fy2025?.freeCashFlow?.value).toBeLessThan(0);

    // RIVN used StockholdersEquity through 2024 and switched to StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest
    expect(fy2023?.stockholdersEquity?.tag).toBe('StockholdersEquity');
    expect(fy2025?.stockholdersEquity?.tag).toBe(
      'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'
    );
    expect(parsed.ttm.stockholdersEquity?.periodEnd).toBe('2026-09-30');
  });
});

describe('parseCompanyFacts synthetic edge cases', () => {
  it('resolves duplicate filings to the latest filed date (restated value) and prefers 10-K FY for annuals', () => {
    const raw: SecCompanyFacts = {
      cik: 999999,
      entityName: 'Test Corp',
      facts: {
        'us-gaap': {
          Revenues: {
            units: {
              USD: [
                {
                  start: '2024-01-01',
                  end: '2024-12-31',
                  val: 100,
                  form: '10-K',
                  fp: 'FY',
                  filed: '2025-02-15',
                  accn: '0001',
                },
                {
                  start: '2024-01-01',
                  end: '2024-12-31',
                  val: 112, // Restated in later 10-K/A
                  form: '10-K/A',
                  fp: 'FY',
                  filed: '2025-04-10',
                  accn: '0002',
                },
                {
                  start: '2024-01-01',
                  end: '2024-12-31',
                  val: 999, // Spurious 10-Q row filed even later should not beat 10-K FY
                  form: '10-Q',
                  fp: 'Q1',
                  filed: '2025-05-01',
                  accn: '0003',
                },
              ],
            },
          },
        },
      },
    };

    const parsed = parseCompanyFacts(raw);
    expect(parsed.annual).toHaveLength(1);
    expect(parsed.annual[0].revenue?.value).toBe(112);
    expect(parsed.annual[0].revenue?.filed).toBe('2025-04-10');
  });

  it('ignores non-matching units and stitches revenue across tag migrations', () => {
    const raw: SecCompanyFacts = {
      cik: 888888,
      entityName: 'Stitch Inc',
      facts: {
        'us-gaap': {
          RevenueFromContractWithCustomerExcludingAssessedTax: {
            units: {
              EUR: [
                {
                  start: '2024-01-01',
                  end: '2024-12-31',
                  val: 9999,
                  form: '10-K',
                  fp: 'FY',
                  filed: '2025-02-01',
                },
              ],
              USD: [
                {
                  start: '2024-01-01',
                  end: '2024-12-31',
                  val: 200,
                  form: '10-K',
                  fp: 'FY',
                  filed: '2025-02-01',
                },
              ],
            },
          },
          SalesRevenueNet: {
            units: {
              USD: [
                {
                  start: '2023-01-01',
                  end: '2023-12-31',
                  val: 150,
                  form: '10-K',
                  fp: 'FY',
                  filed: '2024-02-01',
                },
              ],
            },
          },
        },
      },
    };

    const parsed = parseCompanyFacts(raw);
    expect(parsed.annual.map((r) => [r.fiscalYear, r.revenue?.value, r.revenue?.tag])).toEqual([
      [2023, 150, 'SalesRevenueNet'],
      [2024, 200, 'RevenueFromContractWithCustomerExcludingAssessedTax'],
    ]);
  });

  it('falls back to summing 4 contiguous quarters for TTM when no annual fact exists, and returns null if non-contiguous', () => {
    const contiguous: SecCompanyFacts = {
      cik: 777777,
      entityName: 'FourQ Corp',
      facts: {
        'us-gaap': {
          Revenues: {
            units: {
              USD: [
                { start: '2025-01-01', end: '2025-03-31', val: 10, form: '10-Q', fp: 'Q1', filed: '2025-05-01' },
                { start: '2025-04-01', end: '2025-06-30', val: 20, form: '10-Q', fp: 'Q2', filed: '2025-08-01' },
                { start: '2025-07-01', end: '2025-09-30', val: 30, form: '10-Q', fp: 'Q3', filed: '2025-11-01' },
                { start: '2025-10-01', end: '2025-12-31', val: 40, form: '10-Q', fp: 'Q4', filed: '2026-02-01' },
              ],
            },
          },
        },
      },
    };
    const parsedOk = parseCompanyFacts(contiguous);
    expect(parsedOk.ttm.revenue?.value).toBe(100);
    expect(parsedOk.ttm.revenue?.periodEnd).toBe('2025-12-31');

    // Gap between Q2 and Q4 (missing Q3) -> TTM must be null
    const gapped: SecCompanyFacts = {
      cik: 777778,
      entityName: 'Gap Corp',
      facts: {
        'us-gaap': {
          Revenues: {
            units: {
              USD: [
                { start: '2024-10-01', end: '2024-12-31', val: 5, form: '10-Q', fp: 'Q4', filed: '2025-02-01' },
                { start: '2025-01-01', end: '2025-03-31', val: 10, form: '10-Q', fp: 'Q1', filed: '2025-05-01' },
                { start: '2025-04-01', end: '2025-06-30', val: 20, form: '10-Q', fp: 'Q2', filed: '2025-08-01' },
                { start: '2025-10-01', end: '2025-12-31', val: 40, form: '10-Q', fp: 'Q4', filed: '2026-02-01' },
              ],
            },
          },
        },
      },
    };
    expect(parseCompanyFacts(gapped).ttm.revenue).toBeNull();
  });

  it('matches annual shares outstanding sensibly: prefers balance-sheet count, falls back to 10-K cover count, never picks Q1 10-Q count', () => {
    const raw: SecCompanyFacts = {
      cik: 666666,
      entityName: 'Shares Edge Corp',
      facts: {
        'us-gaap': {
          Revenues: {
            units: {
              USD: [
                { start: '2023-01-01', end: '2023-12-31', val: 100, form: '10-K', fp: 'FY', filed: '2024-02-20' },
                { start: '2024-01-01', end: '2024-12-31', val: 110, form: '10-K', fp: 'FY', filed: '2025-02-20' },
                { start: '2025-01-01', end: '2025-12-31', val: 120, form: '10-K', fp: 'FY', filed: '2026-02-20' },
              ],
            },
          },
          CommonStockSharesOutstanding: {
            units: {
              shares: [
                // FY2023 has a balance-sheet count at period end -> should beat cover-page count
                { end: '2023-12-31', val: 1_000_000, form: '10-K', fp: 'FY', filed: '2024-02-20' },
                // FY2025 only has Q1 2026 balance-sheet shares (+90d) -> must not match FY2025
                { end: '2026-03-31', val: 1_250_000, form: '10-Q', fp: 'Q1', filed: '2026-05-01' },
              ],
            },
          },
        },
        dei: {
          EntityCommonStockSharesOutstanding: {
            units: {
              shares: [
                // FY2023 cover count (+49d): balance-sheet count at 2023-12-31 should still win
                { end: '2024-02-18', val: 1_005_000, form: '10-K', fp: 'FY', filed: '2024-02-20' },
                // FY2024 cover count (+55d) + Q1 2025 cover count (+118d): 10-K cover count should win
                { end: '2025-02-24', val: 1_100_000, form: '10-K', fp: 'FY', filed: '2025-02-26' },
                { end: '2025-04-28', val: 1_120_000, form: '10-Q', fp: 'Q1', filed: '2025-05-01' },
                // FY2025 has NO 10-K cover count, only Q1 2026 10-Q cover counts (+90d and +118d): must stay null
                { end: '2026-03-31', val: 1_240_000, form: '10-Q', fp: 'Q1', filed: '2026-05-01' },
                { end: '2026-04-28', val: 1_260_000, form: '10-Q', fp: 'Q1', filed: '2026-05-01' },
              ],
            },
          },
        },
      },
    };

    const parsed = parseCompanyFacts(raw);
    const fy2023 = parsed.annual.find((r) => r.fiscalYear === 2023);
    const fy2024 = parsed.annual.find((r) => r.fiscalYear === 2024);
    const fy2025 = parsed.annual.find((r) => r.fiscalYear === 2025);

    expect(fy2023?.sharesOutstanding).toMatchObject({
      value: 1_000_000,
      periodEnd: '2023-12-31',
      tag: 'CommonStockSharesOutstanding',
    });
    expect(fy2024?.sharesOutstanding).toMatchObject({
      value: 1_100_000,
      periodEnd: '2025-02-24',
      tag: 'EntityCommonStockSharesOutstanding',
    });
    expect(fy2025?.sharesOutstanding).toBeNull();
  });

  it('returns null (never 0) for every missing concept', () => {
    const parsed = parseCompanyFacts({ cik: 123, entityName: 'Empty Inc', facts: {} });
    expect(parsed.annual).toEqual([]);
    expect(parsed.ttm.revenue).toBeNull();
    expect(parsed.ttm.netIncome).toBeNull();
    expect(parsed.ttm.dilutedEps).toBeNull();
    expect(parsed.ttm.dilutedShares).toBeNull();
    expect(parsed.ttm.sharesOutstanding).toBeNull();
    expect(parsed.ttm.stockholdersEquity).toBeNull();
    expect(parsed.ttm.totalDebt).toBeNull();
    expect(parsed.ttm.cash).toBeNull();
    expect(parsed.ttm.operatingCashFlow).toBeNull();
    expect(parsed.ttm.capex).toBeNull();
    expect(parsed.ttm.freeCashFlow).toBeNull();
  });
});
