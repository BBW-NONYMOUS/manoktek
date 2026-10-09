import { computeTrends, isLocalPeriod, trendWindow } from '../trends';

// 2026-10-08 14:07 in Manila (06:07 UTC)
const NOW = Date.parse('2026-10-08T06:07:00Z');

describe('local trends', () => {
  it('day = 96 buckets of 15 minutes ending at the current bucket, aligned to Manila time', () => {
    const w = trendWindow('day', NOW);
    expect(new Date(w.end).toISOString()).toBe('2026-10-08T06:15:00.000Z'); // 14:15 Manila
    expect((w.end - w.start) / w.bucket).toBe(96);
    expect(computeTrends([], 'temperature', 'day', NOW)).toHaveLength(96);
  });

  it('week buckets are 2 hours from Manila midnight', () => {
    const w = trendWindow('week', NOW);
    expect(new Date(w.end).toISOString()).toBe('2026-10-08T08:00:00.000Z'); // 16:00 Manila
    expect((w.end - w.start) / w.bucket).toBe(84);
  });

  it('aggregates valid readings per bucket; empty buckets stay null (chart gap)', () => {
    const points = computeTrends(
      [
        { recorded_at: '2026-10-08T06:00:00Z', validation_status: 'valid', temperature: 30 },
        { recorded_at: '2026-10-08T06:05:00Z', validation_status: 'valid', temperature: 31.255 },
        { recorded_at: '2026-10-08T06:06:00Z', validation_status: 'invalid', temperature: 99 },
      ],
      'temperature',
      'day',
      NOW,
    );
    const last = points[points.length - 1];
    expect(last).toEqual({
      bucket_start: '2026-10-08T06:00:00.000Z',
      min_value: 30,
      avg_value: 30.63,
      max_value: 31.255,
      sample_count: 2,
    });
    expect(points[0]).toMatchObject({ min_value: null, avg_value: null, max_value: null, sample_count: 0 });
  });

  it('ammonia below detection counts as 0 ppm', () => {
    const points = computeTrends(
      [{ recorded_at: '2026-10-08T06:00:00Z', validation_status: 'valid', ammonia_ppm: null }],
      'ammonia',
      'day',
      NOW,
    );
    expect(points[points.length - 1]).toMatchObject({ avg_value: 0, sample_count: 1 });
  });

  it('month and year need the server', () => {
    expect(isLocalPeriod('day')).toBe(true);
    expect(isLocalPeriod('week')).toBe(true);
    expect(isLocalPeriod('month')).toBe(false);
    expect(isLocalPeriod('year')).toBe(false);
  });
});
