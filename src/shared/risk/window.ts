/**
 * The firmware's 5-minute window rules (docs: scripts/simulator/esp32.ts):
 *
 *  - 30 sample sets per 5-minute window (one every 10 s)
 *  - invalid / missing / frozen / out-of-range samples are excluded
 *    (a frozen DHT22 repeats temperature AND humidity; a steady room only
 *    repeats temperature, which is a real reading)
 *  - ≥ 24 valid (80%) → median becomes the validated record, else Incomplete
 *
 * Shared by the simulator and the app, which builds the same records from
 * samples received over Bluetooth.
 */
import { AMMONIA_DETECTION_LIMIT_PPM } from './defaults';
import type { Parameter } from './types';

export const SAMPLES_PER_WINDOW = 30;
export const MIN_VALID = 24;
export const SAMPLE_INTERVAL_S = 10;
export const WINDOW_MS = 5 * 60_000;
/** Identical consecutive samples beyond this count are treated as a frozen sensor. */
export const FROZEN_RUN = 6;

/** Physical sensor ranges (DHT22 datasheet; MQ-137 usable range). */
export const SENSOR_RANGE: Record<Parameter, [number, number]> = {
  temperature: [-40, 80],
  humidity: [0, 100],
  ammonia: [0, 500],
};

export type Validation = 'valid' | 'invalid' | 'incomplete';

export interface RawSample {
  temperature: number; // NaN = read failure
  humidity: number;
  ammonia: number;
  /** MQ-137 raw ADC (0–4095) when the node sends it */
  ammoniaRawAdc?: number;
}

export interface WindowResult {
  value: number | null;
  validCount: number;
  status: Validation;
}

/** One validated 5-minute record, as `device-api` and `ingest_ble_readings` accept it. */
export interface ReadingRecord {
  recorded_at: string;
  temperature: number | null;
  humidity: number | null;
  dht_status: Validation;
  dht_valid_samples: number;
  ammonia_ppm: number | null;
  below_detection: boolean;
  ammonia_status: Validation;
  ammonia_valid_samples: number;
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** `repeats[i]`: sample i is the same exact reading as sample i - 1 (DHT22: both values). */
function dhtRepeats(t: number[], h: number[]): boolean[] {
  return t.map((v, i) => i > 0 && Number.isFinite(v) && v === t[i - 1] && Number.isFinite(h[i]) && h[i] === h[i - 1]);
}

/**
 * `repeats[i]` for ammonia: the same value as sample i - 1 and, when the node
 * sends the raw ADC, the same raw reading too. A coarse scale (e.g. the 0–30
 * ADC mapping at its top) repeats while the live sensor signal still moves.
 */
function ammoniaRepeats(samples: RawSample[]): boolean[] {
  return samples.map((s, i) => {
    if (i === 0) return false;
    const prev = samples[i - 1];
    const v = s.ammonia;
    if (!Number.isFinite(v) || v < AMMONIA_DETECTION_LIMIT_PPM || v !== prev.ammonia) return false;
    return s.ammoniaRawAdc === undefined || prev.ammoniaRawAdc === undefined || s.ammoniaRawAdc === prev.ammoniaRawAdc;
  });
}

/**
 * Validate one parameter's 30 samples and reduce them to the median.
 * `repeats` overrides which samples count toward a frozen run (default: the
 * same exact value as the previous sample).
 */
export function validateWindow(samples: number[], parameter: Parameter, repeats?: boolean[]): WindowResult {
  const [lo, hi] = SENSOR_RANGE[parameter];
  const ok = samples.map((v) => Number.isFinite(v) && v >= lo && v <= hi);

  // Frozen sensor: the same exact reading repeated FROZEN_RUN+ times in a row.
  // Ammonia below the detection limit is exempt: a flat 0 is clean air.
  const canFreeze = (v: number) => Number.isFinite(v) && !(parameter === 'ammonia' && v < AMMONIA_DETECTION_LIMIT_PPM);
  let run = 1;
  for (let i = 1; i < samples.length; i++) {
    const repeat = repeats ? repeats[i] : samples[i] === samples[i - 1] && canFreeze(samples[i]);
    run = repeat ? run + 1 : 1;
    if (run >= FROZEN_RUN) for (let j = i - run + 1; j <= i; j++) ok[j] = false;
  }

  const valid = samples.filter((_, i) => ok[i]);
  if (valid.length === 0) return { value: null, validCount: 0, status: 'invalid' };
  if (valid.length < MIN_VALID)
    return { value: Math.round(median(valid) * 100) / 100, validCount: valid.length, status: 'incomplete' };
  return { value: Math.round(median(valid) * 100) / 100, validCount: valid.length, status: 'valid' };
}

/** Reduce one window of raw samples ending at `endMs` to its validated record. */
export function buildRecord(samples: RawSample[], endMs: number): ReadingRecord {
  const temps = samples.map((s) => s.temperature);
  const hums = samples.map((s) => s.humidity);
  const repeats = dhtRepeats(temps, hums);
  const t = validateWindow(temps, 'temperature', repeats);
  const h = validateWindow(hums, 'humidity', repeats);
  const a = validateWindow(
    samples.map((s) => s.ammonia),
    'ammonia',
    ammoniaRepeats(samples),
  );
  const dhtStatus: Validation =
    t.status === 'valid' && h.status === 'valid'
      ? 'valid'
      : t.status === 'invalid' || h.status === 'invalid'
        ? 'invalid'
        : 'incomplete';

  return {
    recorded_at: new Date(endMs).toISOString(),
    temperature: dhtStatus === 'invalid' ? null : t.value,
    humidity: dhtStatus === 'invalid' ? null : h.value,
    dht_status: dhtStatus,
    dht_valid_samples: Math.min(t.validCount, h.validCount),
    ammonia_ppm: a.value,
    below_detection: a.value !== null && a.value < AMMONIA_DETECTION_LIMIT_PPM,
    ammonia_status: a.status,
    ammonia_valid_samples: a.validCount,
  };
}
