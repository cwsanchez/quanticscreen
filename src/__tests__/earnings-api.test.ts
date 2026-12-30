import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/earnings/route';
import { fetchEarningsForTickers } from '@/lib/earnings';

vi.mock('@/lib/earnings', () => ({
  fetchEarningsForTickers: vi.fn(),
}));

const req = (query = '') => new NextRequest(`http://localhost/api/earnings${query}`);

beforeEach(() => {
  vi.mocked(fetchEarningsForTickers).mockResolvedValue({
    status: 'ok',
    byTicker: new Map(),
  });
});

afterEach(() => vi.resetAllMocks());

describe('GET /api/earnings', () => {
  it('returns empty ok response when no tickers are supplied', async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', earnings: {} });
    expect(fetchEarningsForTickers).not.toHaveBeenCalled();
  });

  it('rejects invalid tickers, invalid from date, or too many tickers', async () => {
    expect((await GET(req('?tickers=BAD%20TICKER'))).status).toBe(400);
    expect((await GET(req('?tickers=AAPL&from=not-a-date'))).status).toBe(400);

    const tooMany = Array.from({ length: 51 }, (_, i) => `T${i}`).join(',');
    expect((await GET(req(`?tickers=${tooMany}`))).status).toBe(400);
    expect(fetchEarningsForTickers).not.toHaveBeenCalled();
  });

  it('normalizes, dedupes, and returns earnings from Yahoo without touching any DB', async () => {
    vi.mocked(fetchEarningsForTickers).mockResolvedValue({
      status: 'partial',
      byTicker: new Map([
        ['AAPL', { earningsDate: '2027-01-28', earningsDateEnd: null, isEstimate: true }],
        ['MSFT', null],
      ]),
    });

    const res = await GET(req('?tickers=aapl,MSFT,AAPL&from=2026-12-30'));
    expect(res.status).toBe(200);
    expect(fetchEarningsForTickers).toHaveBeenCalledWith(['AAPL', 'MSFT'], '2026-12-30');
    expect(await res.json()).toEqual({
      status: 'partial',
      earnings: {
        AAPL: { earningsDate: '2027-01-28', earningsDateEnd: null, isEstimate: true },
        MSFT: null,
      },
    });
  });
});
