'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Pin, X, ChevronDown, ChevronUp, Loader2, Star } from 'lucide-react';
import { EMPTY, formatMoney } from '@/lib/format';
import { useWatchlist } from '@/lib/useWatchlist';
import type { PriceHistoryPoint, StockFetchResponse } from '@/types';

interface WatchlistStockData {
  symbol: string;
  companyName: string;
  price: number | null;
  high52: number | null;
  low52: number | null;
  sentiment: string | null;
  history: PriceHistoryPoint[];
}

function sentimentStyle(s: string | null | undefined): string {
  const v = (s ?? '').toLowerCase();
  if (v === 'bullish') return 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400';
  if (v === 'bearish') return 'bg-red-500/10 border-red-500/30 text-red-400';
  return 'bg-muted/40 border-border/40 text-muted-foreground';
}

function PriceRangeBar({
  price,
  high,
  low,
}: {
  price: number | null;
  high: number | null;
  low: number | null;
}) {
  if (price === null || high === null || low === null || high <= low) {
    return null;
  }
  const pct = Math.max(2, Math.min(98, ((price - low) / (high - low)) * 100));
  return (
    <div className="w-full">
      <div className="flex items-center justify-between text-[9px] leading-none text-muted-foreground">
        <span>${low.toFixed(0)}</span>
        <span className="uppercase tracking-wide">52W</span>
        <span>${high.toFixed(0)}</span>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-secondary">
        <div
          className="relative h-full rounded-full bg-gradient-to-r from-red-500/80 via-amber-500/80 to-emerald-500/80"
          style={{ width: `${pct}%` }}
        >
          <div className="absolute -right-1 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-background bg-white shadow-sm" />
        </div>
      </div>
    </div>
  );
}

function MiniSparkline({ data }: { data: PriceHistoryPoint[] }) {
  if (!data || data.length < 2) return null;
  const closes = data.slice(-30).map((d) => d.close);
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const range = max - min || 1;
  const w = 70;
  const h = 22;
  const points = closes
    .map((c, i) => `${(i / (closes.length - 1)) * w},${h - ((c - min) / range) * h}`)
    .join(' ');
  const isPositive = closes[closes.length - 1] >= closes[0];

  return (
    <svg width={w} height={h} className="overflow-visible shrink-0">
      <polyline
        fill="none"
        stroke={isPositive ? '#22c55e' : '#ef4444'}
        strokeWidth="1.5"
        points={points}
      />
    </svg>
  );
}

export function WatchlistSidebar({
  onSelectStock,
  selectedSymbol,
}: {
  onSelectStock?: (symbol: string) => void;
  selectedSymbol?: string;
}) {
  const router = useRouter();
  const { tickers: pins, loading, removeTicker } = useWatchlist();
  const [stockData, setStockData] = useState<Record<string, WatchlistStockData>>({});
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [collapsed, setCollapsed] = useState(false);

  const symbols = pins ?? [];

  useEffect(() => {
    let cancelled = false;
    const fetchAllData = async () => {
      for (const sym of symbols) {
        if (cancelled) return;
        if (stockData[sym]) continue;
        try {
          const res = await fetch(`/api/stocks/fetch?ticker=${encodeURIComponent(sym)}&factors=false`);
          if (!res.ok) throw new Error(`fetch ${res.status}`);
          const { processed, history } = (await res.json()) as StockFetchResponse;
          const m = processed.metrics;
          setStockData((prev) => ({
            ...prev,
            [sym]: {
              symbol: sym,
              companyName: m['Company Name'] ?? sym,
              price: m['Current Price'],
              high52: m['52W High'],
              low52: m['52W Low'],
              sentiment: m.Sentiment,
              history,
            },
          }));
        } catch {
          setFailed((prev) => ({ ...prev, [sym]: true }));
        }
      }
    };
    fetchAllData();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbols.join(',')]);

  const handleRemove = (symbol: string) => removeTicker(symbol);

  const handleClick = (symbol: string) => {
    if (onSelectStock) onSelectStock(symbol);
    else router.push(`/ticker/${encodeURIComponent(symbol)}`);
  };

  if (symbols.length === 0 && !loading) {
    return (
      <div className="w-full">
        <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground mb-2">
          <Star className="h-4 w-4 text-primary" />
          My Watchlist
        </div>
        <p className="text-xs text-muted-foreground py-4 text-center">
          Pin stocks to build your watchlist
        </p>
        <p className="text-[10px] text-muted-foreground/60 text-center">
          Saved in your browser · Used by Daily Digest
        </p>
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="flex items-center justify-between mb-2">
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="flex items-center gap-1.5 text-sm font-semibold text-foreground hover:text-primary transition-colors"
        >
          <Star className="h-4 w-4 text-primary" />
          My Watchlist
          {collapsed ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
        </button>
        <span className="text-xs text-muted-foreground">
          {symbols.length} stock{symbols.length === 1 ? '' : 's'}
        </span>
      </div>

      {!collapsed && (
        <div className="space-y-2">
          {loading ? (
            Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-24 w-full rounded-lg" />
            ))
          ) : (
            symbols.map((sym) => {
              const sd = stockData[sym];
              const isSelected = selectedSymbol === sym;
              return (
                <button
                  key={sym}
                  onClick={() => handleClick(sym)}
                  className={`group flex w-full flex-col gap-2 rounded-lg border px-3 py-2.5 text-left transition-all hover:border-primary/30 hover:bg-accent/50 ${
                    isSelected ? 'border-primary/50 bg-primary/5' : 'border-border/30'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="text-sm font-semibold">{sym}</span>
                      <span className="block text-[10px] text-muted-foreground truncate">
                        {sd?.companyName ?? (failed[sym] ? 'Data unavailable' : '...')}
                      </span>
                    </div>
                    <div className="flex items-start gap-1">
                      <div className="text-right">
                        {sd ? (
                          <span className="text-sm font-medium tabular-nums">
                            {formatMoney(sd.price)}
                          </span>
                        ) : failed[sym] ? (
                          <span className="text-sm text-muted-foreground">{EMPTY}</span>
                        ) : (
                          <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
                        )}
                      </div>
                      <span
                        onClick={(e) => { e.stopPropagation(); handleRemove(sym); }}
                        className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 rounded hover:bg-destructive/10 hover:text-destructive"
                      >
                        <X className="h-3 w-3" />
                      </span>
                    </div>
                  </div>

                  {sd && (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <PriceRangeBar
                          price={sd.price}
                          high={sd.high52}
                          low={sd.low52}
                        />
                        <MiniSparkline data={sd.history} />
                      </div>

                      {sd.sentiment && (
                        <span
                          className={`self-start rounded border px-1.5 py-0 text-[9px] font-medium leading-tight ${sentimentStyle(sd.sentiment)}`}
                          title="Analyst sentiment"
                        >
                          {sd.sentiment}
                        </span>
                      )}
                    </>
                  )}
                </button>
              );
            })
          )}
        </div>
      )}
      {!collapsed && !loading && (
        <p className="mt-2 text-[10px] text-muted-foreground/60 text-center">
          Saved in your browser · Used by Daily Digest
        </p>
      )}
    </div>
  );
}

export function PinButton({
  symbol,
  size = 'sm',
}: {
  symbol: string;
  size?: 'sm' | 'icon';
}) {
  const { tickers: pins, loading, toggleTicker } = useWatchlist();
  const normalized = symbol.trim().toUpperCase();
  const isPinned = pins?.includes(normalized) ?? false;

  const toggle = () => {
    if (loading) return;
    toggleTicker(normalized);
  };

  if (size === 'icon') {
    return (
      <button
        onClick={(e) => { e.stopPropagation(); toggle(); }}
        disabled={loading}
        className={`p-1 rounded transition-colors ${
          isPinned ? 'text-primary' : 'text-muted-foreground hover:text-primary'
        }`}
        title={isPinned ? 'Unpin from watchlist' : 'Pin to watchlist'}
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Pin className={`h-4 w-4 ${isPinned ? 'fill-current' : ''}`} />
        )}
      </button>
    );
  }

  return (
    <Button
      variant={isPinned ? 'default' : 'outline'}
      size="sm"
      onClick={(e) => { e.stopPropagation(); toggle(); }}
      disabled={loading}
    >
      {loading ? (
        <Loader2 className="mr-1 h-3 w-3 animate-spin" />
      ) : (
        <Pin className={`mr-1 h-3 w-3 ${isPinned ? 'fill-current' : ''}`} />
      )}
      {isPinned ? 'Pinned' : 'Pin'}
    </Button>
  );
}
