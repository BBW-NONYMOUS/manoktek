import type { TrendPoint } from '@/data/types';

export interface TrendSummary {
  min: number | null;
  avg: number | null;
  max: number | null;
  /** Buckets with no valid data (power outage, sensor off) */
  gaps: number;
}

/** Min / sample-weighted average / max over a period, ignoring empty buckets. */
export function summarizeTrend(points: TrendPoint[]): TrendSummary {
  let min: number | null = null;
  let max: number | null = null;
  let sum = 0;
  let n = 0;
  let gaps = 0;
  for (const p of points) {
    if (p.avg_value === null || p.sample_count === 0) {
      gaps++;
      continue;
    }
    if (p.min_value !== null) min = min === null ? p.min_value : Math.min(min, p.min_value);
    if (p.max_value !== null) max = max === null ? p.max_value : Math.max(max, p.max_value);
    sum += p.avg_value * p.sample_count;
    n += p.sample_count;
  }
  return { min, max, avg: n ? Math.round((sum / n) * 100) / 100 : null, gaps };
}

/**
 * Number of separate gap PERIODS (consecutive empty buckets count once),
 * ignoring the still-filling bucket at the very end.
 */
export function countGapPeriods(points: TrendPoint[]): number {
  let count = 0;
  let inGap = false;
  const lastIdx = points.length - 1;
  points.forEach((p, i) => {
    const empty = p.avg_value === null;
    if (empty && i === lastIdx) return;
    if (empty && !inGap) count++;
    inGap = empty;
  });
  return count;
}
