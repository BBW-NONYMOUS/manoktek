import type { ThresholdBand } from './types';

/**
 * Default thresholds, including the confirmed ammonia ranges.
 *
 * Used for direct Bluetooth readings, resetting settings, and upgrading old
 * cached ammonia defaults. Other configured ranges come from the database.
 *
 * Continuous boundaries (shared edges go to the lower-risk band):
 *   Temperature  High <26 | Moderate 26–<28 | Low 28–32 | Moderate >32–35 | High >35
 *   Humidity     High <40 | Moderate 40–<50 | Low 50–70 | Moderate >70–80 | High >80
 *   Ammonia      Low <5   | Moderate 5–<15  | High ≥15
 *
 * Ammonia uses exclusive upper bounds, so exactly 5 is Moderate and 15 is High.
 */
export const DEFAULT_THRESHOLDS: readonly ThresholdBand[] = [
  { parameter: 'temperature', risk_level: 'high', min_value: null, max_value: 26 },
  { parameter: 'temperature', risk_level: 'moderate', min_value: 26, max_value: 28 },
  { parameter: 'temperature', risk_level: 'low', min_value: 28, max_value: 32 },
  { parameter: 'temperature', risk_level: 'moderate', min_value: 32, max_value: 35 },
  { parameter: 'temperature', risk_level: 'high', min_value: 35, max_value: null },

  { parameter: 'humidity', risk_level: 'high', min_value: null, max_value: 40 },
  { parameter: 'humidity', risk_level: 'moderate', min_value: 40, max_value: 50 },
  { parameter: 'humidity', risk_level: 'low', min_value: 50, max_value: 70 },
  { parameter: 'humidity', risk_level: 'moderate', min_value: 70, max_value: 80 },
  { parameter: 'humidity', risk_level: 'high', min_value: 80, max_value: null },

  { parameter: 'ammonia', risk_level: 'low', min_value: null, max_value: 5 },
  { parameter: 'ammonia', risk_level: 'moderate', min_value: 5, max_value: 15 },
  { parameter: 'ammonia', risk_level: 'high', min_value: 15, max_value: null },
];

/** Upgrade the previous bundled ranges even when they arrive from an offline cache. */
export function upgradeLegacyAmmoniaThresholds(thresholds: readonly ThresholdBand[]): ThresholdBand[] {
  const ammonia = thresholds.filter((b) => b.parameter === 'ammonia');
  const low = ammonia.find((b) => b.risk_level === 'low');
  const moderate = ammonia.find((b) => b.risk_level === 'moderate');
  const high = ammonia.find((b) => b.risk_level === 'high');
  const legacy =
    ammonia.length === 3 &&
    low?.max_value === 15 &&
    moderate?.min_value === 15 &&
    (moderate.max_value === 24.99 || moderate.max_value === 25) &&
    high?.min_value === moderate.max_value &&
    high.max_value === null;
  return legacy
    ? [
        ...thresholds.filter((b) => b.parameter !== 'ammonia'),
        ...DEFAULT_THRESHOLDS.filter((b) => b.parameter === 'ammonia'),
      ]
    : [...thresholds];
}

/** MQ-137 lower detection limit. Values below are displayed as "Below 5 ppm", never 0. */
export const AMMONIA_DETECTION_LIMIT_PPM = 5;
