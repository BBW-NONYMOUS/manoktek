import { riskScore } from './classify';
import type { Direction, Parameter, ReadingClassification, RiskLevel } from './types';

/**
 * Plain-language guidance, returned as i18n keys (see `src/i18n/locales/en.ts`)
 * so the farmer reads "Too hot" rather than "temperature threshold exceeded".
 */

export function issueKey(parameter: Parameter, direction: Direction): string {
  if (direction === 'ok') return `issue.${parameter}.ok`;
  return `issue.${parameter}.${direction}`;
}

export function actionKey(parameter: Parameter, direction: Direction, level: RiskLevel): string {
  if (level === 'low' || direction === 'ok') return 'action.allGood';
  return `action.${parameter}.${direction}.${level}`;
}

/**
 * Low temperature together with high ammonia or high humidity is the paper's
 * "conflict case": the fan (fresh air) and heat lamp (warmth) both run and the
 * farmer is asked to check in person.
 */
export function isConflict(c: ReadingClassification): boolean {
  const cold = c.temperature.direction === 'low' && c.temperature.level !== 'low';
  const stale =
    (c.ammonia.direction === 'high' && c.ammonia.level === 'high') ||
    (c.humidity.direction === 'high' && c.humidity.level === 'high');
  return cold && stale;
}

export interface Advice {
  parameter: Parameter | null;
  level: RiskLevel;
  issue: string; // i18n key
  action: string; // i18n key
}

/** Ordered list of things to do, most serious first. Empty issues → one "all good" entry. */
export function adviceFor(c: ReadingClassification): Advice[] {
  if (isConflict(c)) {
    return [{ parameter: null, level: 'high', issue: 'issue.conflict', action: 'action.conflict' }];
  }
  const items: Advice[] = [];
  for (const p of [c.temperature, c.humidity, c.ammonia]) {
    if (p.level && p.direction && p.level !== 'low') {
      items.push({
        parameter: p.parameter,
        level: p.level,
        issue: issueKey(p.parameter, p.direction),
        action: actionKey(p.parameter, p.direction, p.level),
      });
    }
  }
  if (items.length === 0) {
    return [{ parameter: null, level: 'low', issue: 'issue.allGood', action: 'action.allGood' }];
  }
  return items.sort((a, b) => riskScore(b.level) - riskScore(a.level));
}
