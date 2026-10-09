import type { AlertType, AlertWithNode, Profile } from '@/data/types';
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
  { kind: 'header'; key: string; label: string } | { kind: 'alert'; key: string; alert: AlertWithNode };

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

/**
 * Same rule as supabase/functions/send-push: High risk always reaches the
 * user; sensor/device problems and Moderate warnings follow their toggles.
 */
export function wantsAlert(
  profile: Pick<Profile, 'notify_moderate' | 'notify_device'> | null,
  alert: Pick<AlertWithNode, 'risk_level' | 'alert_type'>,
): boolean {
  if (alert.risk_level === 'high') return true;
  if (alert.alert_type === 'device' || alert.alert_type === 'actuator') return profile?.notify_device ?? true;
  return profile?.notify_moderate ?? true;
}
