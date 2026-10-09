import type { ThresholdBand } from './types';

/**
 * Default thresholds (paper Table, plus the agreed low-side bands).
 *
 * These are ONLY used to seed the database and for "Reset to defaults" in the
 * admin screen. Runtime classification always uses thresholds loaded from
 * `public.thresholds` — never this constant.
 *
 * Continuous boundaries (shared edges go to the lower-risk band):
 *   Temperature  High <26 | Moderate 26–<28 | Low 28–32 | Moderate >32–35 | High >35
 *   Humidity     High <40 | Moderate 40–<50 | Low 50–70 | Moderate >70–80 | High >80
 *   Ammonia      Low ≤15  | Moderate >15–<25 | High ≥25
 *
 * Ammonia is "25 and above = High" in the paper, so the Moderate/High edge is
 * stored as 24.99 (readings are numeric(6,2), so 25.00 is the first High value).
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

  { parameter: 'ammonia', risk_level: 'low', min_value: null, max_value: 15 },
  { parameter: 'ammonia', risk_level: 'moderate', min_value: 15, max_value: 24.99 },
  { parameter: 'ammonia', risk_level: 'high', min_value: 24.99, max_value: null },
];

/** MQ-137 lower detection limit. Values below are displayed as "Below 5 ppm", never 0. */
export const AMMONIA_DETECTION_LIMIT_PPM = 5;
