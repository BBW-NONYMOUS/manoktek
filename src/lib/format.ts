import { TZDate } from '@date-fns/tz';
import { differenceInCalendarDays, format } from 'date-fns';

import { t } from '@/i18n';
import { AMMONIA_DETECTION_LIMIT_PPM, bandsFor, type Parameter, type ThresholdBand } from '@/shared/risk';

export const TIME_ZONE = 'Asia/Manila';

const inManila = (d: Date | string | number) => new TZDate(new Date(d).getTime(), TIME_ZONE);

export const UNIT: Record<Parameter, string> = { temperature: '°C', humidity: '%', ammonia: 'ppm' };

function trim(n: number, digits = 1): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(digits);
}

/** "31.2", "65", or "Below 5" — the number part only. */
export function formatNumber(parameter: Parameter, value: number | null, _belowDetection = false): string {
  if (value === null || !Number.isFinite(value)) return t('common.dash');
  if (parameter === 'ammonia' && value < AMMONIA_DETECTION_LIMIT_PPM) {
    return t('dashboard.belowDetection');
  }
  // Keep ppm precision: rounding 14.99 to 15 would contradict Moderate risk.
  if (parameter === 'ammonia') return String(value);
  return parameter === 'humidity' ? String(Math.round(value)) : trim(value);
}

/** "31.2 °C", "65%", "Below 5 ppm" — ammonia under the MQ-137 limit is never shown as 0. */
export function formatValue(parameter: Parameter, value: number | null, belowDetection = false): string {
  const n = formatNumber(parameter, value, belowDetection);
  if (n === t('dashboard.belowDetection') || n === t('common.dash')) return n;
  return parameter === 'humidity' ? `${n}%` : `${n} ${UNIT[parameter]}`;
}

/** "28–32 °C" for the safe band of a parameter. */
export function formatSafeRange(parameter: Parameter, thresholds: readonly ThresholdBand[]): string {
  const safe = bandsFor(parameter, thresholds).find((b) => b.risk_level === 'low');
  if (!safe) return t('common.dash');
  const unit = parameter === 'humidity' ? '%' : ` ${UNIT[parameter]}`;
  if (safe.min_value === null && safe.max_value !== null)
    return `${parameter === 'ammonia' ? '<' : '≤'} ${trim(safe.max_value)}${unit}`;
  if (safe.max_value === null && safe.min_value !== null) return `≥ ${trim(safe.min_value)}${unit}`;
  return `${trim(safe.min_value ?? 0)}–${trim(safe.max_value ?? 0)}${unit}`;
}

/** "35 °C", "24.99 ppm", "80%" — a threshold edge, kept to two decimals so it stays exact. */
export function formatLimit(parameter: Parameter, value: number): string {
  const n = String(Math.round(value * 100) / 100);
  return parameter === 'humidity' ? `${n}%` : `${n} ${UNIT[parameter]}`;
}

/** "just now", "5 min ago", "2 hours ago", "3 days ago". */
export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return t('common.never');
  const diffMin = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (diffMin < 1) return t('time.justNow');
  if (diffMin < 60) return t('time.minutesAgo', { count: diffMin });
  const hours = Math.floor(diffMin / 60);
  if (hours < 24) return t('time.hoursAgo', { count: hours });
  return t('time.daysAgo', { count: Math.floor(hours / 24) });
}

/** "2:32 PM" in Asia/Manila. */
export function formatTime(iso: string | null | undefined): string {
  if (!iso) return t('common.dash');
  return format(inManila(iso), 'h:mm a');
}

/** "Oct 7, 2:32 PM" in Asia/Manila. */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return t('common.dash');
  return format(inManila(iso), 'MMM d, h:mm a');
}

/** Section header for date-grouped lists: "Today", "Yesterday", "Mon, Oct 5". */
export function formatDayLabel(iso: string, now = Date.now()): string {
  const diff = differenceInCalendarDays(inManila(now), inManila(iso));
  if (diff === 0) return t('time.today');
  if (diff === 1) return t('time.yesterday');
  return format(inManila(iso), 'EEE, MMM d');
}

/** Calendar-day key in Manila (for grouping). */
export function dayKey(iso: string): string {
  return format(inManila(iso), 'yyyy-MM-dd');
}

/** Chart axis label for a bucket start, depending on the period. */
export function formatAxis(iso: string, period: 'day' | 'week' | 'month' | 'year'): string {
  const d = inManila(iso);
  switch (period) {
    case 'day':
      return format(d, 'HH:mm'); // Figma analytics axis: 14:00
    case 'week':
      return format(d, 'EEE');
    case 'month':
      return format(d, 'MMM d');
    default:
      return format(d, 'MMM');
  }
}
