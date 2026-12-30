'use client';

import { useState } from 'react';
import {
  BookOpen,
  Edit3,
  Plus,
  Save,
  Tag,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { comparePriceToTarget } from '@/lib/digest';
import { formatDateTime, formatMoney, formatRelativeTime } from '@/lib/format';
import { deleteThesisNote, upsertThesisNote } from '@/lib/local-store';
import { useLocalStore } from '@/lib/useLocalStore';
import { CONVICTION_LEVELS, MAX_TAGS, MAX_TAG_LENGTH, MAX_THESIS_LENGTH } from '@/lib/validation';
import type { ConvictionLevel } from '@/types';
import { toast } from 'sonner';

interface ThesisCardProps {
  symbol: string;
  currentPrice: number | null;
}

function convictionBadgeVariant(
  conviction: ConvictionLevel
): 'success' | 'warning' | 'secondary' {
  if (conviction === 'high') return 'success';
  if (conviction === 'medium') return 'warning';
  return 'secondary';
}

function convictionLabel(conviction: ConvictionLevel): string {
  return conviction.charAt(0).toUpperCase() + conviction.slice(1);
}

export function ThesisCard({ symbol, currentPrice }: ThesisCardProps) {
  const store = useLocalStore();
  const normalizedSymbol = symbol.trim().toUpperCase();
  const note = store ? (store.notes[normalizedSymbol] ?? null) : null;

  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Edit form fields
  const [thesis, setThesis] = useState('');
  const [targetInput, setTargetInput] = useState('');
  const [conviction, setConviction] = useState<ConvictionLevel>('medium');
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');

  const startEdit = () => {
    setThesis(note?.thesis ?? '');
    setTargetInput(note?.target_price != null ? String(note.target_price) : '');
    setConviction(note?.conviction ?? 'medium');
    setTags(note?.tags ?? []);
    setTagDraft('');
    setFormError(null);
    setConfirmDelete(false);
    setEditing(true);
  };

  const cancelEdit = () => {
    setEditing(false);
    setFormError(null);
  };

  const addDraftTags = (raw: string) => {
    const pieces = raw
      .split(',')
      .map((s) => s.trim().replace(/\s+/g, ' '))
      .filter(Boolean);
    if (pieces.length === 0) return;

    const next = [...tags];
    const seen = new Set(next.map((t) => t.toLowerCase()));
    for (const p of pieces) {
      if (p.length > MAX_TAG_LENGTH) {
        setFormError(`Each tag must be at most ${MAX_TAG_LENGTH} characters.`);
        return;
      }
      if (next.length >= MAX_TAGS) {
        setFormError(`At most ${MAX_TAGS} tags are allowed.`);
        return;
      }
      if (!seen.has(p.toLowerCase())) {
        seen.add(p.toLowerCase());
        next.push(p);
      }
    }
    setFormError(null);
    setTags(next);
    setTagDraft('');
  };

  const removeTag = (tagToRemove: string) => {
    setTags((prev) => prev.filter((t) => t !== tagToRemove));
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    // Flush any pending tag draft text
    let finalTags = tags;
    if (tagDraft.trim()) {
      const pending = tagDraft
        .split(',')
        .map((s) => s.trim().replace(/\s+/g, ' '))
        .filter(Boolean);
      const seen = new Set(tags.map((t) => t.toLowerCase()));
      finalTags = [...tags];
      for (const p of pending) {
        if (p.length > MAX_TAG_LENGTH) {
          setFormError(`Each tag must be at most ${MAX_TAG_LENGTH} characters.`);
          return;
        }
        if (!seen.has(p.toLowerCase())) {
          seen.add(p.toLowerCase());
          finalTags.push(p);
        }
      }
      if (finalTags.length > MAX_TAGS) {
        setFormError(`At most ${MAX_TAGS} tags are allowed.`);
        return;
      }
    }

    const trimmedTarget = targetInput.trim();
    let parsedTarget: number | null = null;
    if (trimmedTarget !== '') {
      const n = Number(trimmedTarget);
      if (!Number.isFinite(n) || n <= 0) {
        setFormError('Target price must be a positive number.');
        return;
      }
      parsedTarget = n;
    }

    const result = upsertThesisNote(normalizedSymbol, {
      thesis: thesis.trim(),
      target_price: parsedTarget,
      conviction,
      tags: finalTags,
    });

    if (!result.ok) {
      setFormError(result.error);
      return;
    }

    setTags(result.value.tags);
    setTagDraft('');
    setEditing(false);
    toast.success(`Saved thesis note for ${normalizedSymbol}`);
  };

  const handleDelete = () => {
    deleteThesisNote(normalizedSymbol);
    setEditing(false);
    setConfirmDelete(false);
    toast.success(`Deleted thesis note for ${normalizedSymbol}`);
  };

  if (store === null) {
    return (
      <Card className="border-border/30 bg-card/30">
        <CardContent className="p-4">
          <Skeleton className="h-24 w-full" />
        </CardContent>
      </Card>
    );
  }

  const parsedDraftTarget =
    targetInput.trim() !== '' && Number.isFinite(Number(targetInput)) && Number(targetInput) > 0
      ? Number(targetInput)
      : null;
  const draftComparison = comparePriceToTarget(currentPrice, parsedDraftTarget);
  const viewComparison = comparePriceToTarget(currentPrice, note?.target_price ?? null);

  return (
    <Card className="border-border/30 bg-card/30">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <BookOpen className="h-4 w-4 text-primary" /> Thesis
            </CardTitle>
            {note && !editing && (
              <Badge variant={convictionBadgeVariant(note.conviction)} className="text-[11px]">
                {convictionLabel(note.conviction)} conviction
              </Badge>
            )}
          </div>

          {!editing && note && (
            <div className="flex items-center gap-1.5">
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={startEdit}>
                <Edit3 className="mr-1 h-3 w-3" /> Edit
              </Button>
              {confirmDelete ? (
                <div className="flex items-center gap-1">
                  <Button
                    variant="destructive"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={handleDelete}
                  >
                    Confirm
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => setConfirmDelete(false)}
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                  onClick={() => setConfirmDelete(true)}
                  aria-label="Delete thesis note"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        {editing ? (
          <form onSubmit={handleSave} className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="thesis-text" className="text-xs">
                  Investment Thesis
                </Label>
                <span className="text-[10px] tabular-nums text-muted-foreground">
                  {thesis.length}/{MAX_THESIS_LENGTH}
                </span>
              </div>
              <textarea
                id="thesis-text"
                value={thesis}
                onChange={(e) => setThesis(e.target.value)}
                rows={4}
                maxLength={MAX_THESIS_LENGTH}
                placeholder={`Why own or watch ${normalizedSymbol}? Key catalysts, moat, valuation assumptions, and risks to monitor...`}
                className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="thesis-target" className="text-xs">
                  Target / Fair-Value Price (USD)
                </Label>
                <Input
                  id="thesis-target"
                  type="number"
                  step="any"
                  min="0.0001"
                  value={targetInput}
                  onChange={(e) => setTargetInput(e.target.value)}
                  placeholder="e.g. 220.00"
                  className="h-8 text-sm tabular-nums"
                />
                {draftComparison && (
                  <p
                    className={`text-[11px] ${
                      draftComparison.direction === 'below'
                        ? 'text-emerald-400'
                        : draftComparison.direction === 'above'
                          ? 'text-amber-400'
                          : 'text-muted-foreground'
                    }`}
                  >
                    Current {formatMoney(currentPrice)} is {draftComparison.label}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Conviction</Label>
                <div className="grid grid-cols-3 gap-1.5">
                  {CONVICTION_LEVELS.map((level) => (
                    <button
                      key={level}
                      type="button"
                      onClick={() => setConviction(level)}
                      className={`h-8 rounded-md border text-xs font-medium capitalize transition-colors ${
                        conviction === level
                          ? 'border-primary bg-primary/15 text-primary'
                          : 'border-border/50 text-muted-foreground hover:bg-accent hover:text-foreground'
                      }`}
                    >
                      {level}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="thesis-tags" className="text-xs">
                  Tags
                </Label>
                <span className="text-[10px] tabular-nums text-muted-foreground">
                  {tags.length}/{MAX_TAGS}
                </span>
              </div>
              <div className="flex gap-2">
                <Input
                  id="thesis-tags"
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      addDraftTags(tagDraft);
                    }
                  }}
                  placeholder="Type a tag and press Enter (e.g. compounder, margin-expansion)"
                  className="h-8 text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => addDraftTags(tagDraft)}
                >
                  Add
                </Button>
              </div>
              {tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {tags.map((tag) => (
                    <Badge key={tag} variant="secondary" className="gap-1 text-xs font-normal">
                      {tag}
                      <button
                        type="button"
                        onClick={() => removeTag(tag)}
                        className="rounded hover:text-destructive"
                        aria-label={`Remove tag ${tag}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  ))}
                </div>
              )}
            </div>

            {formError && (
              <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {formError}
              </p>
            )}

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-muted-foreground">
                Saved locally in this browser
              </span>
              <div className="flex items-center gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={cancelEdit}>
                  Cancel
                </Button>
                <Button type="submit" size="sm">
                  <Save className="mr-1.5 h-3.5 w-3.5" />
                  Save Thesis
                </Button>
              </div>
            </div>
          </form>
        ) : note ? (
          <div className="space-y-3">
            {note.target_price !== null && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/30 bg-background/40 px-3 py-2">
                <div className="flex items-center gap-2 text-xs">
                  <Target className="h-3.5 w-3.5 text-primary" />
                  <span className="text-muted-foreground">Target / Fair Value</span>
                  <span className="font-bold tabular-nums text-foreground">
                    {formatMoney(note.target_price)}
                  </span>
                </div>
                {viewComparison && (
                  <span
                    className={`text-xs font-semibold tabular-nums ${
                      viewComparison.direction === 'below'
                        ? 'text-emerald-400'
                        : viewComparison.direction === 'above'
                          ? 'text-amber-400'
                          : 'text-muted-foreground'
                    }`}
                  >
                    {viewComparison.label}
                  </span>
                )}
              </div>
            )}

            {note.thesis ? (
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
                {note.thesis}
              </p>
            ) : (
              <p className="text-xs italic text-muted-foreground">No written thesis text.</p>
            )}

            {note.tags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Tag className="h-3 w-3 text-muted-foreground" />
                {note.tags.map((tag) => (
                  <Badge key={tag} variant="outline" className="text-[11px] font-normal">
                    {tag}
                  </Badge>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/20 pt-2 text-[11px] text-muted-foreground">
              <span>Created {formatDateTime(note.created_at)}</span>
              <span>
                Updated {formatDateTime(note.updated_at)} ({formatRelativeTime(note.updated_at)})
              </span>
              <span className="ml-auto">Saved in browser</span>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 py-1">
            <p className="text-xs text-muted-foreground">
              No thesis note yet for {normalizedSymbol}. Add your thesis, fair-value target,
              conviction, and tags — saved in your browser and included in your Daily Digest.
            </p>
            <Button variant="outline" size="sm" className="h-7 text-xs shrink-0" onClick={startEdit}>
              <Plus className="mr-1 h-3.5 w-3.5" /> Add Thesis
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
