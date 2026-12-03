/**
 * Core domain types for risk classification.
 *
 * These mirror the Postgres enums in `supabase/migrations` so the same values
 * flow from the database, through the API layer, into the UI without mapping.
 */

export const PARAMETERS = ['temperature', 'humidity', 'ammonia'] as const;
export type Parameter = (typeof PARAMETERS)[number];

export const RISK_LEVELS = ['low', 'moderate', 'high'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

/** r = 0 (Low), 1 (Moderate), 2 (High) — the paper's numeric risk score. */
export type RiskScore = 0 | 1 | 2;

/**
 * Which side of the safe (Low) band a value falls on.
 * - `ok`   — inside the Low band
 * - `low`  — below it (e.g. too cold, air too dry)
 * - `high` — above it (e.g. too hot, too humid, too much ammonia)
 */
export type Direction = 'ok' | 'low' | 'high';

/**
 * One contiguous band of values for a parameter, as stored in `public.thresholds`.
 * `null` bounds are open-ended (−∞ / +∞).
 *
 * Boundary rule: a value that sits exactly on a shared edge belongs to the
 * LOWER-risk band for temperature/humidity. Ammonia upper bounds are exclusive.
 * This gives the continuous boundaries, e.g.
 * Temperature Low = 28.0–32.0, Moderate = >32.0–35.0, High = >35.0.
 */
export interface ThresholdBand {
  parameter: Parameter;
  risk_level: RiskLevel;
  min_value: number | null;
  max_value: number | null;
}

export interface ParameterRisk {
  parameter: Parameter;
  value: number | null;
  level: RiskLevel | null; // null when there is no valid value to classify
  direction: Direction | null;
}

export interface ReadingInput {
  temperature: number | null;
  humidity: number | null;
  /** ppm; pass `0` (or any value < 5) together with `ammoniaBelowDetection` */
  ammonia: number | null;
  ammoniaBelowDetection?: boolean;
}

export interface ReadingClassification {
  temperature: ParameterRisk;
  humidity: ParameterRisk;
  ammonia: ParameterRisk;
  /** R = max(r_temp, r_hum, r_nh3); null only if no parameter could be classified */
  overall: RiskLevel | null;
  /** Parameters whose level equals the overall level (the "drivers" of the risk) */
  drivers: Parameter[];
}
