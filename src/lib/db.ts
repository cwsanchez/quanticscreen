import { getServiceClient } from './supabase';
import type { StockMetrics, PriceHistoryPoint } from '@/types';

/** Normalizes missing values (including legacy 'N/A' strings) to null before writing. */
function val<T>(v: T): T | null {
  if (v === undefined || v === 'N/A' || Number.isNaN(v)) return null;
  return v;
}

function toNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '' || v === 'N/A') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toText(v: unknown): string | null {
  return v === null || v === undefined || v === '' || v === 'N/A' ? null : String(v);
}

export async function saveMetrics(metrics: StockMetrics): Promise<number | null> {
  const sb = getServiceClient();

  const { error: stockError } = await sb
    .from('stocks')
    .upsert(
      {
        ticker: metrics.Ticker,
        company_name: val(metrics['Company Name']),
        industry: val(metrics.Industry),
        sector: val(metrics.Sector),
        quote_type: metrics.quoteType ?? 'EQUITY',
      },
      { onConflict: 'ticker' }
    );
  if (stockError) console.error('Stock upsert error:', stockError);

  const { data, error } = await sb
    .from('metric_fetches')
    .insert({
      ticker: metrics.Ticker,
      fetch_timestamp: metrics.fetch_timestamp ?? new Date().toISOString(),
      pe: val(metrics['P/E']),
      roe: val(metrics.ROE),
      de: val(metrics['D/E']),
      pb: val(metrics['P/B']),
      peg: val(metrics.PEG),
      gross_margin: val(metrics['Gross Margin']),
      net_profit_margin: val(metrics['Net Profit Margin']),
      fcf_ev: val(metrics['FCF % EV TTM']),
      ebitda_ev: val(metrics['EBITDA % EV TTM']),
      current_price: val(metrics['Current Price']),
      w52_high: val(metrics['52W High']),
      w52_low: val(metrics['52W Low']),
      market_cap: val(metrics['Market Cap']),
      ev: val(metrics.EV),
      total_cash: val(metrics['Total Cash']),
      total_debt: val(metrics['Total Debt']),
      fcf_actual: val(metrics['FCF Actual']),
      ebitda_actual: val(metrics['EBITDA Actual']),
      p_fcf: val(metrics['P/FCF']),
      beta: val(metrics.Beta),
      dividend_yield: val(metrics['Dividend Yield']),
      avg_volume: val(metrics['Average Volume']),
      rsi: val(metrics.RSI),
      revenue_growth: val(metrics['Revenue Growth']),
      earnings_growth: val(metrics['Earnings Growth']),
      forward_pe: val(metrics['Forward P/E']),
      analyst_rating: val(metrics['Analyst Rating']),
      analyst_mean: val(metrics['Analyst Mean']),
      target_price: val(metrics['Target Price']),
      sentiment: val(metrics.Sentiment),
    })
    .select('fetch_id')
    .single();

  if (error) {
    console.error('Metric insert error:', error);
    return null;
  }
  return data?.fetch_id ?? null;
}

function rowToMetrics(row: Record<string, unknown>, stock?: Record<string, unknown>): StockMetrics {
  const v = (k: string) => toNumber(row[k]);

  return {
    Ticker: String(row.ticker),
    'Company Name': toText(stock?.company_name),
    Industry: toText(stock?.industry),
    Sector: toText(stock?.sector),
    quoteType: toText(stock?.quote_type) ?? undefined,
    'P/E': v('pe'),
    ROE: v('roe'),
    'D/E': v('de'),
    'P/B': v('pb'),
    PEG: v('peg'),
    'Gross Margin': v('gross_margin'),
    'Net Profit Margin': v('net_profit_margin'),
    'FCF % EV TTM': v('fcf_ev'),
    'EBITDA % EV TTM': v('ebitda_ev'),
    'Current Price': v('current_price'),
    '52W High': v('w52_high'),
    '52W Low': v('w52_low'),
    'Market Cap': v('market_cap'),
    EV: v('ev'),
    'Total Cash': v('total_cash'),
    'Total Debt': v('total_debt'),
    'FCF Actual': v('fcf_actual'),
    'EBITDA Actual': v('ebitda_actual'),
    'P/FCF': v('p_fcf'),
    Beta: v('beta'),
    'Dividend Yield': v('dividend_yield'),
    'Average Volume': v('avg_volume'),
    RSI: v('rsi'),
    'Revenue Growth': v('revenue_growth'),
    'Earnings Growth': v('earnings_growth'),
    'Forward P/E': v('forward_pe'),
    'Analyst Rating': toText(row.analyst_rating),
    'Analyst Mean': v('analyst_mean'),
    'Target Price': v('target_price'),
    Sentiment: toText(row.sentiment),
    fetch_timestamp: String(row.fetch_timestamp ?? ''),
    fetch_id: Number(row.fetch_id ?? 0),
  };
}

/**
 * Returns the most recent metrics for a ticker, or null if there are none newer
 * than `maxAgeHours`. Pass `null` to accept a row of any age.
 */
export async function getLatestMetrics(
  ticker: string,
  maxAgeHours: number | null = 72
): Promise<StockMetrics | null> {
  const sb = getServiceClient();
  const { data } = await sb
    .from('metric_fetches')
    .select('*, stocks(*)')
    .eq('ticker', ticker)
    .order('fetch_timestamp', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!data) return null;

  if (maxAgeHours !== null) {
    const ageMs = Date.now() - new Date(data.fetch_timestamp).getTime();
    if (ageMs > maxAgeHours * 60 * 60 * 1000) return null;
  }

  return rowToMetrics(data, data.stocks);
}

/** Maps each ticker that has metrics to the timestamp of its latest fetch. */
export async function getLatestFetchTimes(): Promise<Map<string, string>> {
  const sb = getServiceClient();
  const { data, error } = await sb.from('latest_metrics').select('ticker, fetch_timestamp');
  if (error) throw new Error(`Failed to load fetch times: ${error.message}`);
  return new Map((data ?? []).map((r) => [r.ticker, r.fetch_timestamp]));
}

export async function getAllLatestMetrics(): Promise<StockMetrics[]> {
  const sb = getServiceClient();
  const { data: fetches, error } = await sb.from('latest_metrics').select('*, stocks(*)');
  if (error) throw new Error(`Failed to load latest metrics: ${error.message}`);

  const allMetrics: StockMetrics[] = [];
  for (const row of fetches) {
    // Only equities are useful in the screener / fundamental rankings — ETFs,
    // mutual funds and indices don't report the metrics we score on, so they'd
    // either get artificially low scores or pollute sector aggregates. Rows
    // without a quote_type set yet (legacy/un-backfilled) are still treated
    // as equities so we don't accidentally hide valid stocks.
    const stockRow = row.stocks as { quote_type?: string | null } | null | undefined;
    const qt = (stockRow?.quote_type ?? 'EQUITY').toUpperCase();
    if (qt !== 'EQUITY') continue;
    allMetrics.push(rowToMetrics(row, row.stocks));
  }

  return allMetrics;
}

export async function getAllTickers(): Promise<string[]> {
  const sb = getServiceClient();
  const { data } = await sb.from('stocks').select('ticker').order('ticker');
  return data?.map((r) => r.ticker) ?? [];
}

export async function getUniqueSectors(): Promise<string[]> {
  const sb = getServiceClient();
  // Only count sectors from equities; ETFs/funds don't have a meaningful sector.
  const { data } = await sb
    .from('stocks')
    .select('sector, quote_type')
    .or('quote_type.is.null,quote_type.eq.EQUITY');
  if (!data) return [];
  const sectors = [...new Set(data.map((r) => r.sector).filter((s) => s && s !== 'N/A'))];
  return sectors.sort();
}

export async function getPriceHistory(ticker: string): Promise<PriceHistoryPoint[] | null> {
  const sb = getServiceClient();
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const { data } = await sb
    .from('price_history')
    .select('*')
    .eq('ticker', ticker)
    .gte('fetch_timestamp', cutoff)
    .order('fetch_timestamp', { ascending: false })
    .limit(1)
    .single();

  if (!data) return null;
  return JSON.parse(data.history_json);
}

export async function savePriceHistory(ticker: string, history: PriceHistoryPoint[]): Promise<void> {
  const sb = getServiceClient();
  await sb.from('price_history').insert({
    ticker,
    fetch_timestamp: new Date().toISOString(),
    history_json: JSON.stringify(history),
  });
}

export async function touchStockView(ticker: string): Promise<void> {
  const sb = getServiceClient();
  await sb
    .from('stocks')
    .update({ last_viewed_at: new Date().toISOString() })
    .eq('ticker', ticker);
}

export async function getRecentlyViewedTickers(limit: number = 50): Promise<string[]> {
  const sb = getServiceClient();
  const { data } = await sb
    .from('stocks')
    .select('ticker, last_viewed_at')
    .not('last_viewed_at', 'is', null)
    .order('last_viewed_at', { ascending: false })
    .limit(limit);
  return data?.map((r) => r.ticker) ?? [];
}

export async function setMetadata(key: string, value: string): Promise<void> {
  const sb = getServiceClient();
  await sb.from('metadata').upsert({ key, value }, { onConflict: 'key' });
}

export async function pruneOldMetrics(
  tickers?: string[],
  keepDays: number = 7
): Promise<number> {
  const sb = getServiceClient();
  const cutoff = new Date(Date.now() - keepDays * 24 * 60 * 60 * 1000).toISOString();

  let query = sb
    .from('metric_fetches')
    .select('fetch_id, ticker, fetch_timestamp')
    .lt('fetch_timestamp', cutoff);

  if (tickers && tickers.length > 0) {
    query = query.in('ticker', tickers);
  }

  const { data: oldFetches } = await query;
  if (!oldFetches || oldFetches.length === 0) return 0;

  // Get latest fetch per ticker to keep
  const { data: latest } = await sb.from('latest_metrics').select('fetch_id');
  const latestIds = new Set(latest?.map((l) => l.fetch_id) ?? []);

  const toDelete = oldFetches
    .filter((f) => !latestIds.has(f.fetch_id))
    .map((f) => f.fetch_id);

  if (toDelete.length === 0) return 0;

  const { error } = await sb
    .from('metric_fetches')
    .delete()
    .in('fetch_id', toDelete);

  if (error) console.error('Prune error:', error);
  return toDelete.length;
}
