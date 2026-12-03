import type { ReadingRecord } from '@/shared/risk';

import { bleTrendPoints, rollupRecords } from '../trends';

const NOW = Date.parse('2026-10-19T06:00:00Z'); // 14:00 Manila

const sample = (at: number, temperature: number, ammonia = NaN) => ({
  serial: null,
  temperature,
  humidity: 65,
  ammonia,
  at,
});

const record = (recorded_at: string, temperature: number, dht_status: ReadingRecord['dht_status']): ReadingRecord => ({
  recorded_at,
  temperature,
  humidity: 60,
  dht_status,
  dht_valid_samples: 30,
  ammonia_ppm: null,
  below_detection: false,
  ammonia_status: 'invalid',
  ammonia_valid_samples: 0,
});

describe('bleTrendPoints', () => {
  it('charts the live samples for Recent; a failed read is a gap', () => {
    const points = bleTrendPoints(
      'temperature',
      'day',
      [sample(NOW - 20_000, 29.5), sample(NOW - 10_000, NaN)],
      [],
      NOW,
    );
    expect(points).toEqual([
      {
        bucket_start: new Date(NOW - 20_000).toISOString(),
        min_value: 29.5,
        avg_value: 29.5,
        max_value: 29.5,
        sample_count: 1,
      },
      {
        bucket_start: new Date(NOW - 10_000).toISOString(),
        min_value: null,
        avg_value: null,
        max_value: null,
        sample_count: 0,
      },
    ]);
  });

  it('buckets the saved records for Week, including incomplete windows, and skips invalid ones', () => {
    const invalid = { ...record('2026-10-19T05:20:00Z', 0, 'invalid'), temperature: null };
    const points = bleTrendPoints(
      'temperature',
      'week',
      [],
      [
        record('2026-10-19T05:05:00Z', 30, 'valid'),
        record('2026-10-19T05:10:00Z', 32, 'valid'),
        // The phone connected mid-window: fewer than 24 good samples, still their median.
        record('2026-10-19T05:15:00Z', 34, 'incomplete'),
        invalid,
      ],
      NOW,
    );
    expect(points).toHaveLength(84); // 7 days of 2-hour buckets
    const filled = points.filter((p) => p.avg_value !== null);
    expect(filled).toEqual([expect.objectContaining({ min_value: 30, avg_value: 32, max_value: 34, sample_count: 3 })]);
  });

  it('charts Month and Year from saved 12-hour summaries plus the current records', () => {
    const saved = rollupRecords([
      record('2026-09-01T00:05:00Z', 26, 'valid'),
      record('2026-09-01T00:10:00Z', 28, 'valid'),
    ]);
    const current = [record('2026-10-19T05:05:00Z', 31, 'valid')];

    const month = bleTrendPoints('temperature', 'month', [], current, NOW, saved);
    expect(month).toHaveLength(60); // 30 days of 12-hour buckets
    expect(month.filter((p) => p.avg_value !== null)).toEqual([
      expect.objectContaining({ avg_value: 31, sample_count: 1 }),
    ]);

    const year = bleTrendPoints('temperature', 'year', [], current, NOW, saved);
    expect(year).toHaveLength(52); // 364 days of 7-day buckets
    expect(year.filter((p) => p.avg_value !== null)).toEqual([
      expect.objectContaining({ min_value: 26, avg_value: 27, max_value: 28, sample_count: 2 }),
      expect.objectContaining({ min_value: 31, avg_value: 31, max_value: 31, sample_count: 1 }),
    ]);
  });

  it('counts ammonia below detection as 0 ppm and skips invalid ammonia', () => {
    const r = (at: string, ppm: number | null, status: ReadingRecord['ammonia_status']): ReadingRecord => ({
      ...record(at, 30, 'valid'),
      ammonia_ppm: ppm,
      ammonia_status: status,
    });
    const month = bleTrendPoints(
      'ammonia',
      'month',
      [],
      [
        r('2026-10-19T05:05:00Z', 10, 'valid'),
        r('2026-10-19T05:10:00Z', null, 'valid'),
        r('2026-10-19T05:15:00Z', null, 'invalid'),
      ],
      NOW,
    );
    expect(month.filter((p) => p.avg_value !== null)).toEqual([
      expect.objectContaining({ min_value: 0, avg_value: 5, max_value: 10, sample_count: 2 }),
    ]);
  });
});
