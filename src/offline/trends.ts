/**
 * Day/week trends from the local readings — the same buckets as the server's
 * get_trends(): aligned to Asia/Manila midnight (UTC+8, no DST; weeks start on
 * Monday), every bucket returned, empty buckets with null values.
 */
import type { Parameter, TrendPeriod, TrendPoint } from '@/data/types';

const ORIGIN = Date.parse('2000-01-03T00:00:00+08:00');
const MIN = 60_000;

const PERIODS: Partial<Record<TrendPeriod, { bucket: number; span: number }>> = {
  day: { bucket: 15 * MIN, span: 24 * 60 * MIN },
  week: { bucket: 120 * MIN, span: 7 * 24 * 60 * MIN },
};

/** Month/year need more history than the phone keeps. */
export const isLocalPeriod = (period: TrendPeriod) => period in PERIODS;

const bin = (t: number, bucket: number) => ORIGIN + Math.floor((t - ORIGIN) / bucket) * bucket;

export function trendWindow(period: TrendPeriod, end: number): { start: number; end: number; bucket: number } {
  const p = PERIODS[period];
  if (!p) throw new Error(`Period ${period} is not available offline`);
  const vEnd = bin(end, p.bucket) + p.bucket;
  return { start: vEnd - p.span, end: vEnd, bucket: p.bucket };
}

export interface ReadingLike {
  recorded_at: string;
  validation_status: string;
  temperature?: number | null;
  humidity?: number | null;
  ammonia_ppm?: number | null;
}

function valueOf(parameter: Parameter, r: ReadingLike): number | null {
  if (parameter === 'temperature') return r.temperature ?? null;
  if (parameter === 'humidity') return r.humidity ?? null;
  return r.ammonia_ppm ?? 0; // below detection counts as 0 ppm, as on the server
}

export function computeTrends(
  readings: ReadingLike[],
  parameter: Parameter,
  period: TrendPeriod,
  now: number,
): TrendPoint[] {
  const { start, end, bucket } = trendWindow(period, now);
  const buckets = new Map<number, number[]>();
  for (let b = start; b < end; b += bucket) buckets.set(b, []);
  for (const r of readings) {
    if (r.validation_status !== 'valid') continue;
    const t = Date.parse(r.recorded_at);
    if (t < start || t >= end) continue;
    const v = valueOf(parameter, r);
    if (v == null) continue;
    buckets.get(bin(t, bucket))?.push(Number(v));
  }
  return [...buckets.entries()].map(([b, vs]) => ({
    bucket_start: new Date(b).toISOString(),
    min_value: vs.length ? Math.min(...vs) : null,
    avg_value: vs.length ? Math.round((vs.reduce((s, v) => s + v, 0) / vs.length) * 100) / 100 : null,
    max_value: vs.length ? Math.max(...vs) : null,
    sample_count: vs.length,
  }));
}
