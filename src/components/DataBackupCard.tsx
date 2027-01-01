'use client';

import { useRef, useState } from 'react';
import { AlertTriangle, Download, HardDrive, Upload } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  MAX_SNAPSHOT_DAYS,
  exportStoreToJson,
  getLocalCalendarDate,
  hasExistingStoreData,
  importStoreData,
  validateImportJson,
} from '@/lib/local-store';
import type { ImportSummary, LocalStoreData } from '@/types';
import { toast } from 'sonner';

interface PendingImport {
  fileName: string;
  data: LocalStoreData;
  summary: ImportSummary;
}

export function DataBackupCard({ store }: { store: LocalStoreData }) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingImport | null>(null);

  const watchlistCount = store.watchlist.length;
  const notesCount = Object.keys(store.notes).length;
  const snapshotDays = Object.keys(store.snapshots).length;
  const savedScreensCount = store.savedScreens?.length ?? 0;
  const savedStrategiesCount = store.savedStrategies?.length ?? 0;

  const handleExport = () => {
    const json = exportStoreToJson(store);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `quanticscreen-backup-${getLocalCalendarDate()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success('Exported browser data as JSON');
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input so selecting the same file again still triggers onChange
    e.target.value = '';
    if (!file) return;

    setImportError(null);
    setPending(null);

    try {
      const text = await file.text();
      const validated = validateImportJson(text);
      if (!validated.ok) {
        setImportError(validated.error);
        return;
      }

      if (hasExistingStoreData(store)) {
        setPending({
          fileName: file.name,
          data: validated.value.data,
          summary: validated.value.summary,
        });
      } else {
        importStoreData(validated.value.data, 'replace');
        toast.success(
          `Imported ${validated.value.summary.watchlistCount} watchlist stocks, ${validated.value.summary.notesCount} notes, and ${validated.value.summary.snapshotDays} snapshot days`
        );
      }
    } catch {
      setImportError('Could not read the selected file.');
    }
  };

  const confirmImport = (mode: 'replace' | 'merge') => {
    if (!pending) return;
    importStoreData(pending.data, mode);
    const label = mode === 'replace' ? 'Replaced data from' : 'Merged data from';
    toast.success(`${label} ${pending.fileName}`);
    setPending(null);
    setImportError(null);
  };

  return (
    <Card className="border-border/30 bg-card/30">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <HardDrive className="h-4 w-4 text-primary" /> My Data (Browser Storage)
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={handleExport}>
              <Download className="mr-1.5 h-3.5 w-3.5" /> Export JSON
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="mr-1.5 h-3.5 w-3.5" /> Import JSON
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleFileSelected}
            />
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>
            Watchlist:{' '}
            <strong className="text-foreground tabular-nums">{watchlistCount}</strong>
          </span>
          <span>
            Thesis notes:{' '}
            <strong className="text-foreground tabular-nums">{notesCount}</strong>
          </span>
          <span>
            Snapshots:{' '}
            <strong className="text-foreground tabular-nums">
              {snapshotDays}/{MAX_SNAPSHOT_DAYS} days
            </strong>
          </span>
          {savedScreensCount > 0 && (
            <span>
              Saved screens:{' '}
              <strong className="text-foreground tabular-nums">{savedScreensCount}</strong>
            </span>
          )}
          {savedStrategiesCount > 0 && (
            <span>
              Strategies:{' '}
              <strong className="text-foreground tabular-nums">{savedStrategiesCount}</strong>
            </span>
          )}
          <span className="text-[11px]">
            Stored locally in this browser — export periodically to back up or transfer devices.
          </span>
        </div>

        {importError && (
          <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{importError}</span>
          </div>
        )}

        {pending && (
          <div className="space-y-2.5 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-xs">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div className="space-y-1">
                <p className="font-medium text-foreground">
                  Import <code className="rounded bg-secondary px-1 py-0.5">{pending.fileName}</code>?
                </p>
                <p className="text-muted-foreground">
                  Backup contains{' '}
                  <strong className="text-foreground tabular-nums">
                    {pending.summary.watchlistCount}
                  </strong>{' '}
                  watchlist stock{pending.summary.watchlistCount === 1 ? '' : 's'},{' '}
                  <strong className="text-foreground tabular-nums">
                    {pending.summary.notesCount}
                  </strong>{' '}
                  thesis note{pending.summary.notesCount === 1 ? '' : 's'}, and{' '}
                  <strong className="text-foreground tabular-nums">
                    {pending.summary.snapshotDays}
                  </strong>{' '}
                  snapshot day{pending.summary.snapshotDays === 1 ? '' : 's'}. You already have
                  local data in this browser — choose whether to replace it or merge.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                onClick={() => setPending(null)}
              >
                Cancel
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => confirmImport('merge')}
              >
                Merge with Existing
              </Button>
              <Button
                variant="destructive"
                size="sm"
                className="h-7 text-xs"
                onClick={() => confirmImport('replace')}
              >
                Replace Existing Data
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
