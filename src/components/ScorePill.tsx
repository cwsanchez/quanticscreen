import { EMPTY } from '@/lib/format';

/** Band for a 0–100 score: high ≥ 70, mid ≥ 40, otherwise low. */
export function scoreBand(score: number | null | undefined): 'high' | 'mid' | 'low' | 'none' {
  if (score === null || score === undefined || !Number.isFinite(score)) return 'none';
  if (score >= 70) return 'high';
  if (score >= 40) return 'mid';
  return 'low';
}

/** Compact tinted pill for a 0–100 score, colored by band. */
export function ScorePill({
  score,
  digits = 1,
  strong = false,
  title,
}: {
  score: number | null | undefined;
  digits?: number;
  strong?: boolean;
  title?: string;
}) {
  const band = scoreBand(score);
  return (
    <span
      title={title}
      className={`score-pill score-pill-${band}${strong && band !== 'none' ? ' score-pill-strong' : ''}`}
    >
      {band === 'none' ? EMPTY : (score as number).toFixed(digits)}
    </span>
  );
}
