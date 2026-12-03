import type { BleSample } from './payload';

/** Raw observations, separate from the validated five-minute health records. */
export type SensorSample = {
  recorded_at: string;
  temperature: number | null;
  humidity: number | null;
  ammonia_ppm: number | null;
  ammonia_estimated: boolean | null;
  ammonia_raw_adc: number | null;
  /** The node's own level (LOW / MODERATE / HIGH) or diagnostic; absent in samples saved by older app versions. */
  ammonia_warning?: string | null;
  light_raw_adc: number | null;
  is_dark: boolean | null;
  fan_on: boolean | null;
  bulb_on: boolean | null;
  fan_manual: boolean | null;
  bulb_manual: boolean | null;
};

const reading = (value: number, min: number, max: number) =>
  Number.isFinite(value) && value >= min && value <= max ? value : null;

export function sensorSample(sample: BleSample, at: number): SensorSample {
  return {
    recorded_at: new Date(at).toISOString(),
    temperature: reading(sample.temperature, -40, 80),
    humidity: reading(sample.humidity, 0, 100),
    ammonia_ppm: reading(sample.ammonia, 0, 500),
    ammonia_estimated: sample.ammoniaEstimated ?? null,
    ammonia_raw_adc: sample.ammoniaRawAdc ?? null,
    ammonia_warning: sample.ammoniaWarning ?? sample.ammoniaDiagnostic ?? null,
    light_raw_adc: sample.lightRawAdc ?? null,
    is_dark: sample.isDark ?? null,
    fan_on: sample.fanOn ?? null,
    bulb_on: sample.bulbOn ?? null,
    fan_manual: sample.fanManual ?? null,
    bulb_manual: sample.bulbManual ?? null,
  };
}
