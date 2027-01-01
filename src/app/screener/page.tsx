'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  createColumnHelper,
  flexRender,
  type SortingState,
  type ColumnFiltersState,
  type VisibilityState,
} from '@tanstack/react-table';
import {
  ArrowUpDown,
  Download,
  AlertTriangle,
  Clock,
  RefreshCw,
  Filter,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { ScorePill } from '@/components/ScorePill';
import { getNullableNumber, NEGATIVE_FLAGS, FLAG_NAMES } from '@/lib/processor';
import { FACTOR_KEYS, FACTORS } from '@/lib/factors';
import {
  DATASETS,
  DEFAULT_SCREENER_STATE,
  METRIC_FILTERS,
  countActiveMetricFilters,
  getScore,
  matchesDataset,
  meetsMetricFilters,
  meetsMinScores,
  type Dataset,
  type MetricFilterKey,
  type ScreenerFilterState,
  type ScoreKey,
} from '@/lib/screener';
import {
  EMPTY,
  formatDateTime,
  formatLarge,
  formatMoney,
  formatNumber,
  formatPercent,
  formatRelativeTime,
} from '@/lib/format';
import { toCsv } from '@/lib/utils';
import {
  MAX_SAVED_NAME_LENGTH,
  deleteNamedScreen,
  getLocalCalendarDate,
  recordDailySnapshot,
  saveNamedScreen,
  saveScreenerState,
} from '@/lib/local-store';
import { useLocalStore } from '@/lib/useLocalStore';
import { buildSnapshotsFromScreenerResults } from '@/lib/snapshots';
import type { ScreenerResult } from '@/types';
import { toast } from 'sonner';

const columnHelper = createColumnHelper<ScreenerResult>();

const SCORES: { key: ScoreKey; label: string }[] = [
  { key: 'composite', label: 'Composite' },
  ...FACTOR_KEYS.map((key) => ({ key, label: FACTORS[key].label })),
];

/** A sortable numeric column. Missing values show as "—" and always sort last. */
function numberColumn(
  id: string,
  label: string,
  getValue: (row: ScreenerResult) => number | null,
  format: (value: number | null) => string,
  className = '',
  pill?: 'factor' | 'composite'
) {
  return columnHelper.accessor((row) => getValue(row) ?? undefined, {
    id,
    header: ({ column }) => (
      <Button variant="ghost" size="sm" onClick={() => column.toggleSorting()}>
        {label} <ArrowUpDown className="ml-1 h-3 w-3" />
      </Button>
    ),
    cell: (info) => (
      pill ? (
        <ScorePill
          score={info.getValue() ?? null}
          strong={pill === 'composite'}
        />
      ) : (
        <span className={`tabular-nums ${className}`}>{format(info.getValue() ?? null)}</span>
      )
    ),
    sortingFn: 'basic',
    sortUndefined: 'last',
  });
}

const metric = (key: string) => (row: ScreenerResult) => getNullableNumber(row.metrics, key);

interface ScreenerResponse {
  /** Identifies the request this answers, so we can tell when it's outdated. */
  key: string;
  results: ScreenerResult[];
  sectors: string[];
  error: string | null;
}

const NO_RESULTS: ScreenerResult[] = [];

async function fetchScreener(key: string, preset: string): Promise<ScreenerResponse> {
  try {
    const res = await fetch(`/api/stocks/process?preset=${preset}`);
    if (!res.ok) throw new Error(`The server responded with an error (${res.status}).`);
    const { results, sectors } = await res.json();
    return { key, results, sectors: sectors ?? [], error: null };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Unknown error';
    return { key, results: [], sectors: [], error };
  }
}

export default function ScreenerPage() {
  const router = useRouter();
  const store = useLocalStore();
  const [response, setResponse] = useState<ScreenerResponse | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [localFilterState, setLocalFilterState] = useState<ScreenerFilterState | null>(null);
  const [activeSavedScreen, setActiveSavedScreen] = useState<string>('');
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [screenNameDraft, setScreenNameDraft] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [sorting, setSorting] = useState<SortingState>([{ id: 'composite', desc: true }]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const [showFilters, setShowFilters] = useState(false);
  const [showColumns, setShowColumns] = useState(false);

  // Hydrate last-used filter state from localStorage after mount via useLocalStore
  // (which returns null during SSR/hydration to prevent hydration mismatch).
  const filterState: ScreenerFilterState =
    localFilterState ?? store?.screenerState ?? DEFAULT_SCREENER_STATE;

  const {
    preset,
    search,
    dataset,
    selectedSector,
    excludeNegative,
    requireFlags,
    minScores,
    flagMatch,
    metricFilters,
  } = filterState;

  const savedScreens = useMemo(() => store?.savedScreens ?? [], [store]);
  const activeMetricFilterCount = useMemo(
    () => countActiveMetricFilters(metricFilters),
    [metricFilters]
  );

  const selectedSavedScreen = useMemo(
    () => savedScreens.find((s) => s.name === activeSavedScreen) ?? null,
    [savedScreens, activeSavedScreen]
  );

  const updateFilterState = (
    updater: (prev: ScreenerFilterState) => ScreenerFilterState
  ) => {
    const next = updater(filterState);
    setLocalFilterState(next);
    saveScreenerState(next);
  };

  const updateMetricFilter = (
    key: MetricFilterKey,
    bound: 'min' | 'max',
    rawValue: string
  ) => {
    updateFilterState((prev) => {
      const current = prev.metricFilters[key] ?? {};
      const parsed = rawValue === '' ? undefined : Number(rawValue);
      const nextVal = parsed !== undefined && Number.isFinite(parsed) ? parsed : undefined;
      const nextRange = { ...current, [bound]: nextVal };
      const nextFilters = { ...prev.metricFilters };
      if (nextRange.min === undefined && nextRange.max === undefined) {
        delete nextFilters[key];
      } else {
        nextFilters[key] = nextRange;
      }
      return { ...prev, metricFilters: nextFilters };
    });
  };

  const clearMetricFilters = () => {
    updateFilterState((prev) => ({ ...prev, metricFilters: {} }));
  };

  const handleApplySavedScreen = (name: string) => {
    const target = savedScreens.find((s) => s.name === name);
    if (!target) return;
    setLocalFilterState(target.state);
    saveScreenerState(target.state);
    setActiveSavedScreen(target.name);
    toast.success(`Applied screen "${target.name}"`);
  };

  const openSaveDialog = () => {
    setScreenNameDraft(selectedSavedScreen?.name ?? '');
    setSaveError(null);
    setSaveDialogOpen(true);
  };

  const handleSaveScreen = (e: React.FormEvent) => {
    e.preventDefault();
    const res = saveNamedScreen(screenNameDraft, filterState);
    if (!res.ok) {
      setSaveError(res.error);
      return;
    }
    const existed = savedScreens.some((s) => s.name === res.value.name);
    setActiveSavedScreen(res.value.name);
    setSaveDialogOpen(false);
    setSaveError(null);
    toast.success(
      existed ? `Updated screen "${res.value.name}"` : `Saved screen "${res.value.name}"`
    );
  };

  const handleDeleteSavedScreen = () => {
    if (!selectedSavedScreen) return;
    const name = selectedSavedScreen.name;
    deleteNamedScreen(name);
    setActiveSavedScreen('');
    toast.success(`Deleted screen "${name}"`);
  };

  // Load once hydrated, and again whenever the preset changes or a reload is requested.
  const storeReady = store !== null;
  const requestKey = `${preset}:${reloadCount}`;
  useEffect(() => {
    if (!storeReady) return;
    let cancelled = false;
    fetchScreener(requestKey, preset).then((res) => {
      if (!cancelled) {
        setResponse(res);
        if (!res.error && res.results.length > 0) {
          const today = getLocalCalendarDate();
          recordDailySnapshot(buildSnapshotsFromScreenerResults(res.results, today), today);
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [storeReady, requestKey, preset]);

  const reload = () => setReloadCount((n) => n + 1);
  const loading = response?.key !== requestKey;
  const error = loading ? null : response.error;
  const results = response?.results ?? NO_RESULTS;
  const sectors = response?.sectors ?? [];

  // ISO timestamps share one format, so they sort as text.
  const fetchTimes = results.flatMap((r) => r.metrics.fetch_timestamp || []).sort();
  const oldestFetch = fetchTimes[0];
  const newestFetch = fetchTimes[fetchTimes.length - 1];

  const filteredResults = useMemo(() => {
    let r = [...results];

    if (search) {
      const q = search.toLowerCase();
      r = r.filter(
        (x) =>
          x.metrics.Ticker.toLowerCase().includes(q) ||
          (x.metrics['Company Name'] ?? '').toLowerCase().includes(q)
      );
    }

    r = r.filter((x) => matchesDataset(x, dataset, selectedSector));

    r = r.filter((x) => meetsMinScores(x.factors, minScores));

    if (activeMetricFilterCount > 0) {
      r = r.filter((x) => meetsMetricFilters(x.metrics, metricFilters));
    }

    if (excludeNegative) {
      r = r.filter((x) => !x.flags.some((f) => NEGATIVE_FLAGS.has(f)));
    }

    if (requireFlags.length > 0) {
      if (flagMatch === 'Any') {
        r = r.filter((x) => requireFlags.some((f) => x.flags.includes(f)));
      } else {
        r = r.filter((x) => requireFlags.every((f) => x.flags.includes(f)));
      }
    }

    return r;
  }, [
    results,
    search,
    dataset,
    selectedSector,
    minScores,
    metricFilters,
    activeMetricFilterCount,
    excludeNegative,
    requireFlags,
    flagMatch,
  ]);

  const columns = useMemo(
    () => [
      columnHelper.accessor((row) => row.metrics.Ticker, {
        id: 'ticker',
        header: 'Ticker',
        cell: (info) => (
          <button
            className="font-semibold text-primary hover:underline"
            onClick={() => router.push(`/ticker/${encodeURIComponent(info.getValue())}`)}
          >
            {info.getValue()}
          </button>
        ),
      }),
      columnHelper.accessor((row) => row.metrics['Company Name'], {
        id: 'company',
        header: 'Company',
        cell: (info) => (
          <span className="block max-w-[120px] truncate text-sm sm:max-w-[200px]">{info.getValue() ?? EMPTY}</span>
        ),
      }),
      ...SCORES.map(({ key, label }) =>
        numberColumn(
          key,
          label,
          (row) => getScore(row.factors, key),
          (v) => formatNumber(v, 1),
          '',
          key === 'composite' ? 'composite' : 'factor'
        )
      ),
      columnHelper.accessor((row) => row.factors.coverage.available, {
        id: 'factorCoverage',
        header: ({ column }) => (
          <Button variant="ghost" size="sm" onClick={() => column.toggleSorting()}>
            Factors <ArrowUpDown className="ml-1 h-3 w-3" />
          </Button>
        ),
        cell: (info) => (
          <span className="tabular-nums text-muted-foreground" title="Factors with enough data to score">
            {info.getValue()}/{info.row.original.factors.coverage.total}
          </span>
        ),
      }),
      columnHelper.accessor((row) => row.final_score, {
        id: 'presetScore',
        header: ({ column }) => (
          <Button variant="ghost" size="sm" onClick={() => column.toggleSorting()}>
            Preset Score <ArrowUpDown className="ml-1 h-3 w-3" />
          </Button>
        ),
        cell: (info) => (
          <span
            className="tabular-nums"
            title="Threshold-based score for the selected preset. Not sector-relative."
          >
            {info.getValue().toFixed(1)}
          </span>
        ),
      }),
      numberColumn('price', 'Price', metric('Current Price'), (v) => formatMoney(v)),
      numberColumn('mcap', 'MC', metric('Market Cap'), formatLarge),
      numberColumn('pe', 'P/E', metric('P/E'), (v) => formatNumber(v, 1)),
      numberColumn('roe', 'ROE%', metric('ROE'), (v) => formatPercent(v, 1)),
      numberColumn('pb', 'P/B', metric('P/B'), (v) => formatNumber(v)),
      numberColumn('peg', 'PEG', metric('PEG'), (v) => formatNumber(v)),
      numberColumn('grossMargin', 'Gross%', metric('Gross Margin'), (v) => formatPercent(v, 1)),
      numberColumn('de', 'D/E', metric('D/E'), (v) => formatNumber(v)),
      numberColumn('fcfev', 'FCF/EV%', metric('FCF % EV TTM'), (v) => formatPercent(v, 1)),
      columnHelper.accessor((row) => row.data_coverage.available, {
        id: 'presetCoverage',
        header: 'Preset Metrics',
        cell: (info) => (
          <span
            className="tabular-nums text-muted-foreground"
            title="Metrics available for the preset score"
          >
            {info.getValue()}/{info.row.original.data_coverage.total}
          </span>
        ),
        enableSorting: false,
      }),
      columnHelper.accessor((row) => row.metrics.fetch_timestamp, {
        id: 'updated',
        header: 'Updated',
        cell: (info) => (
          <span
            className="whitespace-nowrap text-xs text-muted-foreground"
            title={formatDateTime(info.getValue())}
          >
            {formatRelativeTime(info.getValue())}
          </span>
        ),
        enableSorting: false,
      }),
      columnHelper.accessor((row) => row.flags, {
        id: 'flags',
        header: 'Flags',
        cell: (info) => (
          <div className="flex flex-nowrap gap-1">
            {info.getValue().map((f) => (
              <Badge
                key={f}
                variant={NEGATIVE_FLAGS.has(f) ? 'destructive' : 'success'}
                className="text-[10px] whitespace-nowrap"
              >
                {f}
              </Badge>
            ))}
          </div>
        ),
        enableSorting: false,
      }),
    ],
    [router]
  );

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table opts out of React Compiler memoization
  const table = useReactTable({
    data: filteredResults,
    columns,
    state: { sorting, columnFilters, columnVisibility },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 50 } },
  });

  const exportCSV = () => {
    const headers = table.getVisibleFlatColumns().map((c) => c.id);
    const rows = table.getPrePaginationRowModel().rows.map((row) =>
      headers.map((id) => {
        const value = row.getValue(id);
        return Array.isArray(value) ? value.join('; ') : value;
      })
    );

    const csv = toCsv([headers, ...rows]);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `screener_${preset}_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Stock Screener</h1>
          <p className="text-sm text-muted-foreground">
            {loading ? 'Loading…' : `${filteredResults.length} stocks`} • {preset} preset
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Composite and factor scores are 0–100 percentiles within each stock&apos;s sector, or
            among all stocks where the sector is too small.
          </p>
          {!loading && newestFetch && (
            <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
              <Clock className="h-3 w-3" />
              Data as of {formatDateTime(newestFetch)} • oldest {formatRelativeTime(oldestFetch)}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={reload} disabled={loading}>
            {loading ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1 h-3 w-3" />}
            Reload
          </Button>
          <Button variant="outline" size="sm" onClick={() => setShowFilters(!showFilters)}>
            <Filter className="mr-1 h-3 w-3" />
            Filters
            {activeMetricFilterCount > 0 && (
              <Badge variant="secondary" className="ml-1.5 h-4 px-1.5 text-[10px] tabular-nums">
                {activeMetricFilterCount}
              </Badge>
            )}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setShowColumns(!showColumns)}>
            <Columns3 className="mr-1 h-3 w-3" />
            Columns
          </Button>
          <Button variant="outline" size="sm" onClick={exportCSV} disabled={loading || filteredResults.length === 0}>
            <Download className="mr-1 h-3 w-3" />
            CSV
          </Button>
        </div>
      </div>

      {showFilters && (
        <Card className="border-border/30 bg-card/50">
          <CardContent className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="min-w-0">
              <Label className="mb-1.5 block text-xs">Preset</Label>
              <Select
                value={preset}
                onValueChange={(v) => updateFilterState((prev) => ({ ...prev, preset: v }))}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {['Overall', 'Value', 'Growth', 'Momentum', 'Quality'].map((p) => (
                    <SelectItem key={p} value={p}>{p}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-0">
              <Label className="mb-1.5 block text-xs">Dataset</Label>
              <Select
                value={dataset}
                onValueChange={(v) =>
                  updateFilterState((prev) => ({ ...prev, dataset: v as Dataset }))
                }
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {DATASETS.map((d) => (
                    <SelectItem key={d} value={d}>{d}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {dataset === 'Sector' && (
              <div className="min-w-0">
                <Label className="mb-1.5 block text-xs">Sector</Label>
                <Select
                  value={selectedSector}
                  onValueChange={(v) =>
                    updateFilterState((prev) => ({ ...prev, selectedSector: v }))
                  }
                >
                  <SelectTrigger><SelectValue placeholder="Select sector" /></SelectTrigger>
                  <SelectContent>
                    {sectors.map((s) => (
                      <SelectItem key={s} value={s}>{s}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="min-w-0">
              <Label className="mb-1.5 block text-xs">Require Flags</Label>
              <div className="flex flex-wrap gap-1">
                {FLAG_NAMES.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() =>
                      updateFilterState((prev) => ({
                        ...prev,
                        requireFlags: prev.requireFlags.includes(f)
                          ? prev.requireFlags.filter((x) => x !== f)
                          : [...prev.requireFlags, f],
                      }))
                    }
                    className={`rounded-full border px-2 py-0.5 text-[10px] transition-colors ${
                      requireFlags.includes(f)
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border text-muted-foreground hover:border-primary/50'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
              {requireFlags.length > 0 && (
                <div className="mt-1.5 flex items-center gap-2">
                  <button
                    type="button"
                    className={`text-[10px] ${flagMatch === 'Any' ? 'text-primary' : 'text-muted-foreground'}`}
                    onClick={() => updateFilterState((prev) => ({ ...prev, flagMatch: 'Any' }))}
                  >
                    Match Any
                  </button>
                  <span className="text-[10px] text-muted-foreground">/</span>
                  <button
                    type="button"
                    className={`text-[10px] ${flagMatch === 'All' ? 'text-primary' : 'text-muted-foreground'}`}
                    onClick={() => updateFilterState((prev) => ({ ...prev, flagMatch: 'All' }))}
                  >
                    Match All
                  </button>
                </div>
              )}
            </div>
            <div className="min-w-0 sm:col-span-2">
              <Label className="mb-1.5 block text-xs">Minimum Scores (0–100)</Label>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {SCORES.map(({ key, label }) => (
                  <label key={key} className="min-w-0 text-[10px] text-muted-foreground">
                    {label}
                    <Input
                      type="number"
                      min={0}
                      max={100}
                      placeholder="Any"
                      className="mt-0.5 h-8 min-w-0 text-xs text-foreground"
                      value={minScores[key] ?? ''}
                      onChange={(e) => {
                        const { value } = e.target;
                        const parsed = value === '' ? undefined : Number(value);
                        const nextVal =
                          parsed !== undefined && Number.isFinite(parsed) ? parsed : undefined;
                        updateFilterState((prev) => ({
                          ...prev,
                          minScores: {
                            ...prev.minScores,
                            [key]: nextVal,
                          },
                        }));
                      }}
                    />
                  </label>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="excludeNeg"
                checked={excludeNegative}
                onCheckedChange={(v) =>
                  updateFilterState((prev) => ({ ...prev, excludeNegative: !!v }))
                }
              />
              <Label htmlFor="excludeNeg" className="text-xs">
                Exclude negative flags
              </Label>
            </div>

            <div className="min-w-0 border-t border-border/30 pt-4 sm:col-span-2 lg:col-span-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Label className="text-xs font-medium">Metric filters</Label>
                  {activeMetricFilterCount > 0 && (
                    <Badge variant="secondary" className="h-4 px-1.5 text-[10px] tabular-nums">
                      {activeMetricFilterCount} active
                    </Badge>
                  )}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
                  onClick={clearMetricFilters}
                  disabled={activeMetricFilterCount === 0}
                >
                  Clear metric filters
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                {METRIC_FILTERS.map((def) => {
                  const range = metricFilters[def.key];
                  return (
                    <div key={def.key} className="min-w-0 space-y-1">
                      <span
                        className="block truncate text-[10px] font-medium text-muted-foreground"
                        title={def.title ?? def.label}
                      >
                        {def.label}
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        <Input
                          type="number"
                          step="any"
                          placeholder="Min"
                          aria-label={`${def.label} Min`}
                          className="h-8 min-w-0 px-2 text-xs text-foreground tabular-nums"
                          value={range?.min ?? ''}
                          onChange={(e) => updateMetricFilter(def.key, 'min', e.target.value)}
                        />
                        <Input
                          type="number"
                          step="any"
                          placeholder="Max"
                          aria-label={`${def.label} Max`}
                          className="h-8 min-w-0 px-2 text-xs text-foreground tabular-nums"
                          value={range?.max ?? ''}
                          onChange={(e) => updateMetricFilter(def.key, 'max', e.target.value)}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {showColumns && (
        <Card className="border-border/30 bg-card/50">
          <CardContent className="flex flex-wrap gap-3 p-4">
            {table.getAllLeafColumns().map((col) => (
              <label key={col.id} className="flex items-center gap-1.5 text-xs">
                <Checkbox
                  checked={col.getIsVisible()}
                  onCheckedChange={(v) => col.toggleVisibility(!!v)}
                />
                {col.id}
              </label>
            ))}
          </CardContent>
        </Card>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-initial">
          <Input
            placeholder="Search ticker or company..."
            value={search}
            onChange={(e) =>
              updateFilterState((prev) => ({ ...prev, search: e.target.value }))
            }
            className="w-full min-w-0 sm:w-64"
          />
          {search && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => updateFilterState((prev) => ({ ...prev, search: '' }))}
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="min-w-0 flex-1 sm:w-48 sm:flex-initial">
            <Select
              value={selectedSavedScreen ? selectedSavedScreen.name : ''}
              onValueChange={handleApplySavedScreen}
              disabled={savedScreens.length === 0}
            >
              <SelectTrigger className="h-9 text-xs" aria-label="Saved screens">
                <SelectValue
                  placeholder={
                    savedScreens.length > 0 ? 'Saved screens…' : 'No saved screens'
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {savedScreens.map((s) => (
                  <SelectItem key={s.name} value={s.name}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button variant="outline" size="sm" onClick={openSaveDialog}>
            <Save className="mr-1 h-3 w-3" />
            Save screen
          </Button>
          {selectedSavedScreen && (
            <Button
              variant="outline"
              size="sm"
              className="text-muted-foreground hover:text-destructive"
              onClick={handleDeleteSavedScreen}
              aria-label={`Delete saved screen ${selectedSavedScreen.name}`}
            >
              <Trash2 className="mr-1 h-3 w-3" />
              Delete
            </Button>
          )}
        </div>
      </div>

      <Dialog open={saveDialogOpen} onOpenChange={setSaveDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Save screen</DialogTitle>
            <DialogDescription>
              Save the current preset, dataset, flags, minimum scores, search, and metric
              filters in this browser.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveScreen} className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="saved-screen-name" className="text-xs">
                  Screen name
                </Label>
                <span className="text-[10px] tabular-nums text-muted-foreground">
                  {screenNameDraft.trim().length}/{MAX_SAVED_NAME_LENGTH}
                </span>
              </div>
              <Input
                id="saved-screen-name"
                value={screenNameDraft}
                onChange={(e) => {
                  setScreenNameDraft(e.target.value);
                  if (saveError) setSaveError(null);
                }}
                maxLength={MAX_SAVED_NAME_LENGTH + 10}
                placeholder="e.g. Quality GARP Large Cap"
                autoFocus
              />
              {saveError && <p className="text-xs text-destructive">{saveError}</p>}
              {!saveError &&
                screenNameDraft.trim().length > 0 &&
                savedScreens.some((s) => s.name === screenNameDraft.trim()) && (
                  <p className="text-xs text-amber-400">
                    A screen with this name already exists and will be overwritten.
                  </p>
                )}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSaveDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm">
                <Save className="mr-1 h-3 w-3" />
                {savedScreens.some((s) => s.name === screenNameDraft.trim())
                  ? 'Overwrite'
                  : 'Save'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-500/30 bg-red-500/5 p-4"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <div>
              <p className="text-sm font-medium">Could not load screener results</p>
              <p className="text-xs text-muted-foreground">{error}</p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={reload}>
            <RefreshCw className="mr-1 h-3 w-3" />
            Retry
          </Button>
        </div>
      ) : loading ? (
        <div
          className="overflow-hidden rounded-lg border border-border/30"
          aria-busy="true"
          aria-label="Loading screener results"
        >
          <div className="flex items-center gap-4 border-b bg-card px-3 py-2.5">
            {['w-12', 'w-40', 'w-14', 'w-14', 'w-14', 'w-14', 'w-14', 'w-16'].map((w, i) => (
              <Skeleton key={i} className={`h-3 ${w}`} />
            ))}
          </div>
          {Array.from({ length: 14 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 border-b border-border/20 px-3 py-2.5">
              <Skeleton className="h-4 w-12" />
              <Skeleton className="h-4 w-40" />
              {Array.from({ length: 6 }).map((_, j) => (
                <Skeleton key={j} className="h-5 w-14 rounded" />
              ))}
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="table-scroll rounded-lg border border-border/30">
            <table className="screener-table w-full text-sm">
              <thead>
                {table.getHeaderGroups().map((hg) => (
                  <tr key={hg.id} className="border-b bg-muted/30">
                    {hg.headers.map((header) => (
                      <th
                        key={header.id}
                        className="px-3 py-2 text-left text-xs font-medium text-muted-foreground"
                      >
                        {header.isPlaceholder
                          ? null
                          : flexRender(header.column.columnDef.header, header.getContext())}
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody>
                {table.getRowModel().rows.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b border-border/20 transition-colors hover:bg-muted/20"
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="px-3 py-2">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                ))}
                {filteredResults.length === 0 && (
                  <tr>
                    <td
                      colSpan={table.getVisibleLeafColumns().length}
                      className="px-3 py-12 text-center text-muted-foreground"
                    >
                      {results.length === 0
                        ? 'No stocks loaded yet. Refresh or search for a ticker.'
                        : 'No stocks match these filters.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">
              Page {table.getState().pagination.pageIndex + 1} of{' '}
              {Math.max(1, table.getPageCount())} ({filteredResults.length} results)
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => table.previousPage()}
                disabled={!table.getCanPreviousPage()}
              >
                <ChevronLeft className="h-3 w-3" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => table.nextPage()}
                disabled={!table.getCanNextPage()}
              >
                <ChevronRight className="h-3 w-3" />
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
