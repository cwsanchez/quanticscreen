import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getLatestMetrics, saveMetrics } from '@/lib/db';
import { getServiceClient } from '@/lib/supabase';
import type { StockMetrics } from '@/types';
import { makeMetrics } from './fixtures';

vi.mock('@/lib/supabase');

const maybeSingle = vi.fn();
const upsert = vi.fn(async () => ({ error: null }));
const insert = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  // A chainable stand-in for the Supabase query builder.
  const query: Record<string, unknown> = { maybeSingle, upsert };
  for (const method of ['select', 'eq', 'order', 'limit']) query[method] = () => query;
  query.single = async () => ({ data: { fetch_id: 7 }, error: null });
  query.insert = insert.mockReturnValue(query);
  vi.mocked(getServiceClient).mockReturnValue({ from: () => query } as never);
});

describe('getLatestMetrics', () => {
  const row = (hoursOld: number) => ({
    ticker: 'AAPL',
    fetch_timestamp: new Date(Date.now() - hoursOld * 3_600_000).toISOString(),
    pe: null,
    roe: 0,
    pb: 'N/A',
    sentiment: 'N/A',
    stocks: { company_name: 'Apple Inc.', sector: 'N/A' },
  });

  it('maps missing and legacy N/A values to null and keeps zeros', async () => {
    maybeSingle.mockResolvedValue({ data: row(1) });
    expect(await getLatestMetrics('AAPL')).toMatchObject({
      'P/E': null, ROE: 0, 'P/B': null, Sentiment: null, 'Company Name': 'Apple Inc.', Sector: null,
    });
  });

  it('applies the age limit unless it is null', async () => {
    maybeSingle.mockResolvedValue({ data: row(100) });
    expect(await getLatestMetrics('AAPL')).toBeNull();
    expect(await getLatestMetrics('AAPL', 101)).not.toBeNull();
    expect(await getLatestMetrics('AAPL', null)).not.toBeNull();
  });
});

describe('saveMetrics', () => {
  it('stores null for missing values and keeps the fetch timestamp', async () => {
    const fetch_timestamp = '2025-01-01T00:00:00.000Z';
    const metrics = { ...makeMetrics({ ROE: 0, fetch_timestamp }), PEG: 'N/A', Beta: NaN };
    expect(await saveMetrics(metrics as unknown as StockMetrics)).toBe(7);
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ fetch_timestamp, roe: 0, pe: null, peg: null, beta: null })
    );
  });
});
