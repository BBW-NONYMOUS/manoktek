/**
 * Analytics chart points for a sensor connected directly over Bluetooth (no
 * registered house, so no server history):
 *
 *  - Recent (day): the live raw samples, about the last 10 minutes
 *  - Week: the 5-minute records saved on this phone, in 2-hour buckets
 *  - Month / Year: 12-hour summaries saved on this phone (see local-records),
 *    plus the 5-minute records not summarized yet
 *
 * A record counts when its value passed validation: Valid records, and
 * Incomplete ones (fewer than 24 good samples, e.g. the phone connected in
 * the middle of a 5-minute window) whose value is still the median of good
 * samples. Invalid records are gaps.
 */
import type { TrendPeriod, TrendPoint } from '@/data/types';
import { bin, computeTrends, trendWindow } from '@/offline/trends';
import { PARAMETERS, type Parameter, type ReadingRecord } from '@/shared/risk';

import type { LinkSnapshot } from './link';

/** Summary bucket: divides both Month (12 h) and Year (7 days) buckets. */
export const ROLLUP_MS = 12 * 60 * 60_000;

export interface RollupStat {
  n: number;
  sum: number;
  min: number;
  max: number;
}

/** Every usable 5-minute value of one 12-hour bucket. */
export interface Rollup {
  bucket_start: string;
  temperature?: RollupStat;
  humidity?: RollupStat;
  ammonia?: RollupStat;
}

/** The record's validated value, or null when it is a gap. */
export function recordValue(r: ReadingRecord, parameter: Parameter): number | null {
  if (parameter === 'ammonia') {
    if (r.ammonia_status === 'invalid') return null;
    return r.ammonia_ppm ?? 0; // below detection counts as 0 ppm, as on the server
  }
  if (r.dht_status === 'invalid') return null;
  return parameter === 'temperature' ? r.temperature : r.humidity;
}

/** Summarize 5-minute records into 12-hour buckets (oldest first). */
export function rollupRecords(records: readonly ReadingRecord[]): Rollup[] {
  const buckets = new Map<number, Rollup>();
  for (const r of records) {
    const b = bin(Date.parse(r.recorded_at), ROLLUP_MS);
    for (const p of PARAMETERS) {
      const v = recordValue(r, p);
      if (v === null || !Number.isFinite(v)) continue;
      const rollup = buckets.get(b) ?? { bucket_start: new Date(b).toISOString() };
      const s = rollup[p];
      rollup[p] = s
        ? { n: s.n + 1, sum: s.sum + v, min: Math.min(s.min, v), max: Math.max(s.max, v) }
        : { n: 1, sum: v, min: v, max: v };
      buckets.set(b, rollup);
    }
  }
  return [...buckets.entries()].sort(([a], [b]) => a - b).map(([, r]) => r);
}

/** Saved summaries, with the ones computed from current records taking precedence. */
export function mergeRollups(saved: readonly Rollup[], fresh: readonly Rollup[]): Rollup[] {
  const byBucket = new Map(saved.map((r) => [r.bucket_start, r]));
  for (const r of fresh) byBucket.set(r.bucket_start, r);
  return [...byBucket.values()].sort((a, b) => a.bucket_start.localeCompare(b.bucket_start));
}

/** Month/Year points from 12-hour summaries — every bucket, empty ones null. */
export function rollupTrendPoints(
  rollups: readonly Rollup[],
  parameter: Parameter,
  period: TrendPeriod,
  now: number,
): TrendPoint[] {
  const { start, end, bucket } = trendWindow(period, now);
  const buckets = new Map<number, RollupStat | null>();
  for (let b = start; b < end; b += bucket) buckets.set(b, null);
  for (const r of rollups) {
    const t = Date.parse(r.bucket_start);
    const s = r[parameter];
    if (!s || t < start || t >= end) continue;
    const b = bin(t, bucket);
    const acc = buckets.get(b);
    buckets.set(
      b,
      acc ? { n: acc.n + s.n, sum: acc.sum + s.sum, min: Math.min(acc.min, s.min), max: Math.max(acc.max, s.max) } : s,
    );
  }
  return [...buckets.entries()].map(([b, s]) => ({
    bucket_start: new Date(b).toISOString(),
    min_value: s ? s.min : null,
    avg_value: s ? Math.round((s.sum / s.n) * 100) / 100 : null,
    max_value: s ? s.max : null,
    sample_count: s ? s.n : 0,
  }));
}

export function bleTrendPoints(
  parameter: Parameter,
  period: TrendPeriod,
  recentSamples: LinkSnapshot['recentSamples'],
  localRecords: ReadingRecord[],
  now: number,
  savedRollups: readonly Rollup[] = [],
): TrendPoint[] {
  if (period === 'day') {
    return recentSamples.map((sample) => {
      const value = Number.isFinite(sample[parameter]) ? sample[parameter] : null;
      return {
        bucket_start: new Date(sample.at).toISOString(),
        min_value: value,
        avg_value: value,
        max_value: value,
        sample_count: value === null ? 0 : 1,
      };
    });
  }
  if (period === 'week') {
    const readings = localRecords.map((r) => {
      const value = recordValue(r, parameter);
      return {
        recorded_at: r.recorded_at,
        validation_status: value === null ? 'invalid' : 'valid',
        temperature: r.temperature,
        humidity: r.humidity,
        ammonia_ppm: value,
      };
    });
    return computeTrends(readings, parameter, 'week', now);
  }
  return rollupTrendPoints(mergeRollups(savedRollups, rollupRecords(localRecords)), parameter, period, now);
}
