import { segments } from '@/components/TrendChart';
import type { TrendPoint } from '@/data/types';

import { countGapPeriods, summarizeTrend } from '../model';

const p = (avg: number | null, n = 3): TrendPoint => ({
  bucket_start: '2026-10-07T00:00:00Z',
  min_value: avg === null ? null : avg - 1,
  avg_value: avg,
  max_value: avg === null ? null : avg + 1,
  sample_count: avg === null ? 0 : n,
});

describe('trend summary', () => {
  it('computes min/avg/max ignoring empty buckets', () => {
    const s = summarizeTrend([p(30), p(null), p(32, 1)]);
    expect(s).toEqual({ min: 29, max: 33, avg: 30.5, gaps: 1 });
  });

  it('counts each outage once, not each empty bucket', () => {
    expect(countGapPeriods([p(30), p(null), p(null), p(null), p(31), p(null), p(30)])).toBe(2);
  });

  it('does not count the current, still-empty bucket as a gap', () => {
    expect(countGapPeriods([p(30), p(31), p(null)])).toBe(0);
  });
});

describe('chart segments', () => {
  it('breaks the line at empty buckets instead of connecting across the gap', () => {
    const segs = segments([p(30), p(31), p(null), p(null), p(29)]);
    expect(segs.map((s) => s.map((x) => x.i))).toEqual([[0, 1], [4]]);
  });
});
