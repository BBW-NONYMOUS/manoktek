import { buildRecord, WINDOW_MS, type RawSample } from '../window';

const END = Date.parse('2026-10-10T06:05:00Z');

/** 30 slightly varying samples (no frozen runs). */
const samples = (over: (i: number) => Partial<RawSample> = () => ({})): RawSample[] =>
  Array.from({ length: 30 }, (_, i) => ({
    temperature: 28 + (i % 5) / 10,
    humidity: 60 + (i % 7) / 10,
    ammonia: 12 + (i % 3) / 10,
    ...over(i),
  }));

describe('buildRecord', () => {
  it('makes a valid record stamped with the window end', () => {
    const r = buildRecord(samples(), END);
    expect(r.recorded_at).toBe(new Date(END).toISOString());
    expect(r.dht_status).toBe('valid');
    expect(r.ammonia_status).toBe('valid');
    expect(r.dht_valid_samples).toBe(30);
    expect(r.temperature).toBeCloseTo(28.2, 5);
  });

  it('is incomplete with 23 valid temperature samples', () => {
    const r = buildRecord(
      samples((i) => (i < 7 ? { temperature: NaN } : {})),
      END,
    );
    expect(r.dht_status).toBe('incomplete');
    expect(r.dht_valid_samples).toBe(23);
  });

  it('is invalid with no temperature, and drops both DHT values', () => {
    const r = buildRecord(
      samples(() => ({ temperature: NaN })),
      END,
    );
    expect(r.dht_status).toBe('invalid');
    expect(r.temperature).toBeNull();
    expect(r.humidity).toBeNull();
  });

  it('excludes a frozen run of 6 identical values', () => {
    const r = buildRecord(
      samples((i) => (i < 6 ? { ammonia: 15 } : {})),
      END,
    );
    expect(r.ammonia_valid_samples).toBe(24);
    expect(r.ammonia_status).toBe('valid');
  });

  it('a steady room temperature is a real reading, not a frozen sensor', () => {
    // Seen on the hardware: 34.1 °C for 13 samples in a row while humidity moved.
    const r = buildRecord(
      samples(() => ({ temperature: 34.1 })),
      END,
    );
    expect(r.dht_status).toBe('valid');
    expect(r.dht_valid_samples).toBe(30);
    expect(r.temperature).toBe(34.1);
  });

  it('a DHT22 repeating both temperature and humidity is frozen', () => {
    const r = buildRecord(
      samples((i) => (i < 6 ? { temperature: 30, humidity: 70 } : {})),
      END,
    );
    expect(r.dht_valid_samples).toBe(24);
    const stuck = buildRecord(
      samples(() => ({ temperature: 30, humidity: 70 })),
      END,
    );
    expect(stuck.dht_status).toBe('invalid');
    expect(stuck.temperature).toBeNull();
  });

  it('a flat 0 ppm (clean air, below detection) is not a frozen sensor', () => {
    const r = buildRecord(
      samples(() => ({ ammonia: 0 })),
      END,
    );
    expect(r.ammonia_status).toBe('valid');
    expect(r.ammonia_valid_samples).toBe(30);
    expect(r.below_detection).toBe(true);
  });

  it('a flat ammonia value is not frozen while the raw ADC still moves', () => {
    const r = buildRecord(
      samples((i) => ({ ammonia: 30, ammoniaRawAdc: 239 + (i % 3) })),
      END,
    );
    expect(r.ammonia_status).toBe('valid');
    expect(r.ammonia_ppm).toBe(30);
  });

  it('a flat ammonia value with a stuck raw ADC is frozen', () => {
    const r = buildRecord(
      samples(() => ({ ammonia: 30, ammoniaRawAdc: 240 })),
      END,
    );
    expect(r.ammonia_status).toBe('invalid');
  });

  it('a flat ammonia value above detection is still a frozen sensor', () => {
    const r = buildRecord(
      samples(() => ({ ammonia: 20 })),
      END,
    );
    expect(r.ammonia_status).toBe('invalid');
  });

  it('marks ammonia below 5 ppm as below detection', () => {
    const r = buildRecord(
      samples((i) => ({ ammonia: 3 + (i % 3) / 10 })),
      END,
    );
    expect(r.below_detection).toBe(true);
  });

  it('counts an out-of-range temperature as invalid', () => {
    const r = buildRecord(
      samples((i) => (i === 0 ? { temperature: 95 } : {})),
      END,
    );
    expect(r.dht_valid_samples).toBe(29);
  });

  it('uses 5-minute windows', () => {
    expect(WINDOW_MS).toBe(300_000);
  });
});
