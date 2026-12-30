'use client';

import { useCallback } from 'react';
import {
  addWatchlistTicker,
  removeWatchlistTicker,
  toggleWatchlistTicker,
} from '@/lib/local-store';
import { useLocalStore } from '@/lib/useLocalStore';

/**
 * Shared watchlist hook backed by the versioned browser localStorage store
 * (`quanticscreen.v1`), with automatic one-time migration from
 * `qs_local_watchlist` and cross-component / cross-tab sync.
 */
export function useWatchlist() {
  const store = useLocalStore();

  const addTicker = useCallback((symbol: string) => {
    addWatchlistTicker(symbol);
  }, []);

  const removeTicker = useCallback((symbol: string) => {
    removeWatchlistTicker(symbol);
  }, []);

  const toggleTicker = useCallback((symbol: string) => {
    toggleWatchlistTicker(symbol);
  }, []);

  return {
    tickers: store ? store.watchlist : null,
    loading: store === null,
    addTicker,
    removeTicker,
    toggleTicker,
  };
}
