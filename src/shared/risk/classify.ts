import type {
  Direction,
  Parameter,
  ParameterRisk,
  ReadingClassification,
  ReadingInput,
  RiskLevel,
  RiskScore,
  ThresholdBand,
} from './types';
import { PARAMETERS } from './types';
import { upgradeLegacyAmmoniaThresholds } from './defaults';

const SCORE: Record<RiskLevel, RiskScore> = { low: 0, moderate: 1, high: 2 };
const LEVEL_BY_SCORE: RiskLevel[] = ['low', 'moderate', 'high'];

export function riskScore(level: RiskLevel): RiskScore {
  return SCORE[level];
}

function contains(band: ThresholdBand, value: number): boolean {
  return (
    (band.min_value === null || value >= band.min_value) &&
    (band.max_value === null || (band.parameter === 'ammonia' ? value < band.max_value : value <= band.max_value))
  );
}

/**
 * Classify a single value against the bands of ONE parameter.
 *
 * When a value sits exactly on an edge shared by two bands (e.g. 32.0 °C is
 * both the top of Low and the bottom of Moderate) the lower-risk band wins.
 * Ammonia uses an exclusive upper edge: exactly 5 is Moderate, exactly 15 High.
 * If the configuration somehow leaves the value uncovered we fail safe and
 * return High rather than silently calling it Low.
 */
export function classifyValue(
  value: number,
  bands: readonly ThresholdBand[],
): { level: RiskLevel; direction: Direction } {
  let best: RiskLevel | null = null;
  for (const band of bands) {
    if (contains(band, value) && (best === null || SCORE[band.risk_level] < SCORE[best])) {
      best = band.risk_level;
    }
  }
  const level: RiskLevel = best ?? 'high';
  return { level, direction: directionOf(value, bands, level) };
}

function directionOf(value: number, bands: readonly ThresholdBand[], level: RiskLevel): Direction {
  if (level === 'low') return 'ok';
  const safe = bands.find((b) => b.risk_level === 'low');
  if (!safe) return 'high';
  if (safe.min_value !== null && value < safe.min_value) return 'low';
  return 'high';
}

export function bandsFor(parameter: Parameter, thresholds: readonly ThresholdBand[]): ThresholdBand[] {
  return upgradeLegacyAmmoniaThresholds(thresholds).filter((t) => t.parameter === parameter);
}

function classifyParameter(
  parameter: Parameter,
  value: number | null,
  thresholds: readonly ThresholdBand[],
): ParameterRisk {
  if (value === null || !Number.isFinite(value)) {
    return { parameter, value: null, level: null, direction: null };
  }
  const { level, direction } = classifyValue(value, bandsFor(parameter, thresholds));
  return { parameter, value, level, direction };
}

/**
 * Classify one validated record (temperature, humidity, ammonia) and compute
 * the overall risk with MAXIMUM aggregation: R = max(r_temp, r_hum, r_nh3).
 * We never average — one High parameter makes the whole reading High.
 */
export function classifyReading(input: ReadingInput, thresholds: readonly ThresholdBand[]): ReadingClassification {
  const temperature = classifyParameter('temperature', input.temperature, thresholds);
  const humidity = classifyParameter('humidity', input.humidity, thresholds);
  // The numeric reading is authoritative: a stale below-detection flag must
  // never turn a high value (or a missing reading) into Low.
  const nh3 = classifyParameter('ammonia', input.ammonia, thresholds);

  const overall = aggregateRisk([temperature.level, humidity.level, nh3.level]);
  const all = [temperature, humidity, nh3];
  const drivers = overall === null ? [] : all.filter((p) => p.level === overall).map((p) => p.parameter);

  return { temperature, humidity, ammonia: nh3, overall, drivers };
}

/** Maximum aggregation over any number of risk levels; nulls (unknown) are ignored. */
export function aggregateRisk(levels: readonly (RiskLevel | null | undefined)[]): RiskLevel | null {
  let max = -1;
  for (const level of levels) {
    if (level) max = Math.max(max, SCORE[level]);
  }
  return max < 0 ? null : LEVEL_BY_SCORE[max];
}

export interface NodeRiskInput<N> {
  node: N;
  classification: ReadingClassification;
}

export interface HouseRisk<N> {
  level: RiskLevel | null;
  /** The node(s) that produced the house-level risk — shown as "Rear section" etc. */
  affected: { node: N; parameters: Parameter[] }[];
}

/**
 * House risk = highest risk across all of its nodes. Returns which nodes and
 * which parameters caused it so the UI can say "High ammonia — Rear section".
 */
export function aggregateHouseRisk<N>(nodes: readonly NodeRiskInput<N>[]): HouseRisk<N> {
  const level = aggregateRisk(nodes.map((n) => n.classification.overall));
  if (level === null) return { level, affected: [] };
  const affected = nodes
    .filter((n) => n.classification.overall === level)
    .map((n) => ({
      node: n.node,
      parameters: PARAMETERS.filter((p) => n.classification[p].level === level),
    }));
  return { level, affected };
}
