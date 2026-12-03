import type { RawSample } from '@/shared/risk';

import { WindowCollector } from '../collector';
import { parseSample } from '../payload';

const T0 = Date.parse('2026-10-10T06:00:00Z');
const S = 1000;
const MIN = 60 * S;
const sample = (i: number): RawSample => ({
  temperature: 28 + (i % 5) / 10,
  humidity: 60 + (i % 7) / 10,
  ammonia: 12 + (i % 3) / 10,
});

/** 30 samples 06:00:05 … 06:04:55 */
function fillWindow(c: WindowCollector, start = T0) {
  const out = [];
  for (let i = 0; i < 30; i++) out.push(...c.add(sample(i), start + 5 * S + i * 10 * S));
  return out;
}

describe('WindowCollector', () => {
  it('keeps uncalibrated firmware ammonia unavailable through Bluetooth and saved analytics', () => {
    const c = new WindowCollector();
    for (let i = 0; i < 30; i++) {
      const parsed = parseSample(
        btoa(JSON.stringify({ id: 'MANOKTEK-ESP32-001', t: 28 + (i % 5) / 10, h: 60 + (i % 7) / 10, nh3: null })),
        'base64',
      );
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) throw new Error('Firmware sample rejected');
      expect(parsed.sample.ammonia).toBeNaN();
      c.add(parsed.sample, T0 + 5 * S + i * 10 * S);
    }
    expect(c.flush(T0 + 5 * MIN)).toEqual([
      expect.objectContaining({
        dht_status: 'valid',
        ammonia_ppm: null,
        ammonia_status: 'invalid',
        ammonia_valid_samples: 0,
        below_detection: false,
      }),
    ]);
  });

  it('closes a window when a sample of the next window arrives', () => {
    const c = new WindowCollector();
    expect(fillWindow(c)).toEqual([]);
    const closed = c.add(sample(0), T0 + 5 * MIN + S);
    expect(closed).toHaveLength(1);
    expect(closed[0].recorded_at).toBe('2026-10-10T06:05:00.000Z');
    expect(closed[0].dht_status).toBe('valid');
    expect(c.count).toBe(1);
  });

  it('flush closes a window whose end has passed', () => {
    const c = new WindowCollector();
    for (let i = 0; i < 10; i++) c.add(sample(i), T0 + i * 10 * S);
    const closed = c.flush(T0 + 5 * MIN);
    expect(closed).toHaveLength(1);
    expect(closed[0].dht_status).toBe('incomplete');
    expect(c.count).toBe(0);
    expect(c.flush(T0 + 6 * MIN)).toEqual([]);
  });

  it('flush before the end returns nothing', () => {
    const c = new WindowCollector();
    c.add(sample(0), T0 + S);
    expect(c.flush(T0 + 5 * MIN - 1)).toEqual([]);
    expect(c.count).toBe(1);
    expect(c.windowEnd).toBe(T0 + 5 * MIN);
  });

  it('ignores a sample older than the open window', () => {
    const c = new WindowCollector();
    c.add(sample(0), T0 + 5 * MIN + S);
    expect(c.add(sample(1), T0 + 4 * MIN)).toEqual([]);
    expect(c.count).toBe(1);
  });

  it('ignores a late sample for a window that flush already closed', () => {
    const c = new WindowCollector();
    c.add(sample(0), T0 + S);
    expect(c.flush(T0 + 5 * MIN + 10 * S)).toHaveLength(1);
    expect(c.add(sample(1), T0 + 4 * MIN)).toEqual([]);
    expect(c.count).toBe(0);
    expect(c.flush(T0 + 10 * MIN)).toEqual([]);
  });

  it('skipping several windows returns only the open one', () => {
    const c = new WindowCollector();
    c.add(sample(0), T0 + S);
    const closed = c.add(sample(1), T0 + 20 * MIN + S);
    expect(closed).toHaveLength(1);
    expect(closed[0].recorded_at).toBe('2026-10-10T06:05:00.000Z');
    expect(c.windowEnd).toBe(T0 + 25 * MIN);
  });

  it('keeps at most 30 samples per window, so valid_samples never exceeds 30', () => {
    const c = new WindowCollector();
    for (let i = 0; i < 300; i++) c.add(sample(i), T0 + i * S);
    expect(c.count).toBe(30);
    expect(c.dropped).toBe(270);
    const [r] = c.flush(T0 + 5 * MIN);
    expect(r.dht_valid_samples).toBe(30);
    expect(r.ammonia_valid_samples).toBeLessThanOrEqual(30);
  });

  it('does not turn a short burst of live notifications into a complete history window', () => {
    const c = new WindowCollector();
    for (let i = 0; i < 30; i++) c.add(sample(i), T0 + i * S);
    expect(c.count).toBe(3);
    const [record] = c.flush(T0 + 5 * MIN);
    expect(record.dht_status).toBe('incomplete');
    expect(record.ammonia_status).toBe('incomplete');
  });

  it('starts empty', () => {
    const c = new WindowCollector();
    expect(c.count).toBe(0);
    expect(c.windowEnd).toBeNull();
    expect(c.flush(T0)).toEqual([]);
  });
});
