import { riskScore } from './classify';
import type { Parameter, ThresholdBand } from './types';

export interface BandIssue {
  /** Index into the sorted band list, or null for parameter-wide problems */
  index: number | null;
  message: string;
}

/** Sort bands from the lowest value range to the highest (open-ended min first). */
export function sortBands(bands: readonly ThresholdBand[]): ThresholdBand[] {
  return [...bands].sort((a, b) => {
    const am = a.min_value ?? Number.NEGATIVE_INFINITY;
    const bm = b.min_value ?? Number.NEGATIVE_INFINITY;
    return am - bm;
  });
}

/**
 * Validate the bands of ONE parameter before an admin saves them.
 *
 * Rules (so every possible reading is classified exactly once):
 *  1. Exactly one Low (safe) band.
 *  2. Every bounded band has min < max.
 *  3. The lowest band is open below (no min) and the highest is open above (no max).
 *  4. No gaps and no overlaps: each band starts exactly where the previous ends.
 *  5. Risk never decreases as you move away from the safe band.
 */
export function validateBands(parameter: Parameter, bands: readonly ThresholdBand[]): BandIssue[] {
  const issues: BandIssue[] = [];
  const sorted = sortBands(bands.filter((b) => b.parameter === parameter));

  if (sorted.length === 0) {
    return [{ index: null, message: 'Add at least one range.' }];
  }

  const safeIdx = sorted.map((b) => b.risk_level).flatMap((l, i) => (l === 'low' ? [i] : []));
  if (safeIdx.length !== 1) {
    issues.push({ index: null, message: 'There must be exactly one Low (safe) range.' });
  }

  sorted.forEach((band, i) => {
    if (band.min_value !== null && band.max_value !== null && !(band.min_value < band.max_value)) {
      issues.push({ index: i, message: 'Minimum must be smaller than maximum.' });
    }
    if (i > 0 && band.min_value === null) {
      issues.push({ index: i, message: 'Only the lowest range may have no minimum.' });
    }
    if (i < sorted.length - 1 && band.max_value === null) {
      issues.push({ index: i, message: 'Only the highest range may have no maximum.' });
    }
  });

  if (sorted[0].min_value !== null && parameter !== 'ammonia') {
    // Ammonia may start at 0 ppm; everything below is still covered by clamping on the device.
    issues.push({ index: 0, message: 'The lowest range should have no minimum (covers all lower values).' });
  }
  if (sorted[sorted.length - 1].max_value !== null) {
    issues.push({
      index: sorted.length - 1,
      message: 'The highest range should have no maximum (covers all higher values).',
    });
  }

  for (let i = 1; i < sorted.length; i++) {
    const prevMax = sorted[i - 1].max_value;
    const min = sorted[i].min_value;
    if (prevMax === null || min === null) continue;
    if (min > prevMax) {
      issues.push({ index: i, message: `Gap between ${prevMax} and ${min}: those values would not be classified.` });
    } else if (min < prevMax) {
      issues.push({ index: i, message: `Overlaps the previous range (${min} < ${prevMax}).` });
    }
  }

  if (safeIdx.length === 1) {
    const s = safeIdx[0];
    for (let i = s - 1; i >= 0; i--) {
      if (riskScore(sorted[i].risk_level) < riskScore(sorted[i + 1].risk_level)) {
        issues.push({ index: i, message: 'Risk must not decrease further away from the safe range.' });
      }
    }
    for (let i = s + 1; i < sorted.length; i++) {
      if (riskScore(sorted[i].risk_level) < riskScore(sorted[i - 1].risk_level)) {
        issues.push({ index: i, message: 'Risk must not decrease further away from the safe range.' });
      }
    }
  }

  return issues;
}
