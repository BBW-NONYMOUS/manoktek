import type { AlertType, AlertWithNode } from '@/data/types';
import { dayKey, formatDayLabel } from '@/lib/format';

export type AlertFilter = 'all' | 'health' | 'device' | 'actuator';

const FILTER_TYPES: Record<Exclude<AlertFilter, 'all'>, AlertType[]> = {
  // Conflict alerts are about the birds' environment, so they live under Health.
  health: ['health', 'conflict'],
  device: ['device'],
  actuator: ['actuator'],
};

export function matchesFilter(alert: AlertWithNode, filter: AlertFilter): boolean {
  return filter === 'all' || FILTER_TYPES[filter].includes(alert.alert_type);
}

export type AlertListItem =
  | { kind: 'header'; key: string; label: string }
  | { kind: 'alert'; key: string; alert: AlertWithNode };

/** Flatten alerts (newest first) into a list with a header per Manila calendar day. */
export function groupByDay(alerts: AlertWithNode[], now = Date.now()): AlertListItem[] {
  const out: AlertListItem[] = [];
  let current = '';
  for (const a of alerts) {
    const key = dayKey(a.created_at);
    if (key !== current) {
      current = key;
      out.push({ kind: 'header', key: `h-${key}`, label: formatDayLabel(a.created_at, now) });
    }
    out.push({ kind: 'alert', key: `a-${a.id}`, alert: a });
  }
  return out;
}
