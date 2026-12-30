'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  LEGACY_WATCHLIST_KEY,
  STORAGE_KEY,
  STORE_CHANGE_EVENT,
  migrateLegacyWatchlist,
  parseStoreRaw,
} from '@/lib/local-store';
import type { LocalStoreData } from '@/types';

const EMPTY_RAW = '__EMPTY__';

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === STORAGE_KEY || e.key === LEGACY_WATCHLIST_KEY) {
      onChange();
    }
  };
  window.addEventListener(STORE_CHANGE_EVENT, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(STORE_CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onStorage);
  };
}

function getRawSnapshot(): string {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? EMPTY_RAW;
  } catch {
    return EMPTY_RAW;
  }
}

function getServerRawSnapshot(): null {
  return null;
}

/**
 * Subscribes to the versioned browser localStorage store (`quanticscreen.v1`).
 * Returns `null` during SSR/before hydration so client components never hit
 * hydration mismatches. Triggers one-time migration from `qs_local_watchlist`
 * on client mount.
 */
export function useLocalStore(): LocalStoreData | null {
  const raw = useSyncExternalStore(subscribe, getRawSnapshot, getServerRawSnapshot);

  useEffect(() => {
    migrateLegacyWatchlist();
  }, []);

  return useMemo(() => {
    if (raw === null) return null;
    return parseStoreRaw(raw === EMPTY_RAW ? null : raw);
  }, [raw]);
}
