// send-push — Database Webhook target for INSERT on public.alerts.
//
// Sends an Expo push notification for confirmed Moderate/High conditions and
// device problems, respecting:
//   * the admin-configured cooldown (alert_settings.notification_interval_minutes)
//     — escalation to a higher risk always notifies immediately
//   * system-wide "push moderate" switch and each user's preferences
//     (High is always delivered)
//   * each phone's Mute Alarm (push_tokens.muted): delivered without sound
//
// The webhook must send header `x-webhook-secret: <PUSH_WEBHOOK_SECRET>`.

import { serviceClient } from '../_shared/clients.ts';
import { HttpError, json, readJson, safeEqual, serve } from '../_shared/http.ts';

interface AlertRow {
  id: number;
  device_id: string;
  user_id: string | null;
  parameter: 'temperature' | 'humidity' | 'ammonia' | null;
  risk_level: 'low' | 'moderate' | 'high';
  alert_type: 'health' | 'device' | 'conflict' | 'actuator';
  is_critical: boolean;
  message: string;
  pushed_at: string | null;
  created_at: string;
}

interface WebhookPayload {
  type: 'INSERT' | 'UPDATE' | 'DELETE';
  table: string;
  record: AlertRow;
}

const RISK_ORDER = { low: 0, moderate: 1, high: 2 } as const;
const PARAM_LABEL = { temperature: 'Temperature', humidity: 'Humidity', ammonia: 'Ammonia' } as const;

type Channel = 'critical' | 'warnings' | 'device-status' | 'critical-silent' | 'warnings-silent';

/**
 * Android channel ids — must match setupNotificationChannels() in the app.
 * A phone with Mute Alarm on gets the silent twin (device-status is already quiet).
 */
function channelFor(a: AlertRow, muted: boolean): Channel {
  if (a.risk_level === 'high' || a.is_critical) return muted ? 'critical-silent' : 'critical';
  if (a.alert_type === 'health' || a.alert_type === 'conflict') return muted ? 'warnings-silent' : 'warnings';
  return 'device-status';
}

function titleFor(a: AlertRow, location: string): string {
  const level = a.is_critical ? 'CRITICAL' : a.risk_level.toUpperCase();
  switch (a.alert_type) {
    case 'health':
      return `⚠ ${level} — ${a.parameter ? PARAM_LABEL[a.parameter] : 'Conditions'} · ${location}`;
    case 'conflict':
      return `⚠ ${level} — Please check the house · ${location}`;
    case 'device':
      return `Sensor problem · ${location}`;
    default:
      return `Fan / lamp / light · ${location}`;
  }
}

serve(async (req) => {
  const secret = Deno.env.get('PUSH_WEBHOOK_SECRET');
  const given = req.headers.get('x-webhook-secret') ?? '';
  if (!secret || !safeEqual(given, secret)) throw new HttpError(401, 'Unauthorized');

  const payload = await readJson<WebhookPayload>(req);
  if (payload.type !== 'INSERT' || payload.table !== 'alerts') return json({ skipped: 'not an alert insert' });
  const alert = payload.record;
  if (alert.pushed_at) return json({ skipped: 'already pushed' });
  // Only confirmed Moderate or High conditions are pushed.
  if (alert.risk_level === 'low') return json({ skipped: 'low risk' });

  const db = serviceClient();
  const { data: settings } = await db.from('alert_settings').select('*').eq('id', 1).single();
  if (!settings) throw new HttpError(500, 'alert_settings missing');

  if (alert.alert_type === 'health' && alert.risk_level === 'moderate' && !settings.push_moderate) {
    return json({ skipped: 'moderate pushes disabled' });
  }

  // Cooldown: same device + type + parameter pushed recently → skip, unless escalating.
  const since = new Date(Date.now() - settings.notification_interval_minutes * 60_000).toISOString();
  let recent = db
    .from('alerts')
    .select('risk_level, is_critical')
    .eq('device_id', alert.device_id)
    .eq('alert_type', alert.alert_type)
    .neq('id', alert.id)
    .gte('pushed_at', since);
  recent = alert.parameter ? recent.eq('parameter', alert.parameter) : recent.is('parameter', null);
  const { data: recentRows } = await recent;
  const escalated = (recentRows ?? []).every(
    (r) =>
      RISK_ORDER[alert.risk_level] > RISK_ORDER[r.risk_level as AlertRow['risk_level']] ||
      (alert.is_critical && !r.is_critical),
  );
  if ((recentRows ?? []).length > 0 && !escalated) return json({ skipped: 'cooldown' });

  // Recipients: the assigned operator + every active admin, filtered by preferences.
  const { data: device } = await db
    .from('devices')
    .select('node_location, device_name, poultry_houses(name)')
    .eq('id', alert.device_id)
    .single();
  const location = device ? `${capitalize(device.node_location)} section` : 'Unknown node';

  const { data: people } = await db
    .from('profiles')
    .select('id, role, is_active, notify_moderate, notify_device')
    .or(`role.eq.admin${alert.user_id ? `,id.eq.${alert.user_id}` : ''}`)
    .eq('is_active', true);

  const recipients = (people ?? []).filter((p) => {
    if (alert.risk_level === 'high') return true;
    if (alert.alert_type === 'device' || alert.alert_type === 'actuator') return p.notify_device;
    return p.notify_moderate;
  });
  if (recipients.length === 0) return json({ skipped: 'no recipients' });

  const { data: tokens } = await db
    .from('push_tokens')
    .select('expo_push_token, muted')
    .in(
      'user_id',
      recipients.map((r) => r.id),
    );
  const muted = new Map((tokens ?? []).map((t) => [t.expo_push_token as string, t.muted === true]));
  const to = [...muted.keys()];

  // Mark as pushed first so concurrent webhook retries do not double-send.
  await db.from('alerts').update({ pushed_at: new Date().toISOString() }).eq('id', alert.id);
  if (to.length === 0) return json({ ok: true, sent: 0 });

  const messages = to.map((token) => ({
    to: token,
    title: titleFor(alert, location),
    body: alert.message,
    // iOS has no channels: sound is set per message, so leave it out when muted.
    sound: channelFor(alert, muted.get(token) ?? false) === 'critical' ? 'default' : undefined,
    priority: 'high',
    channelId: channelFor(alert, muted.get(token) ?? false),
    data: { alertId: alert.id, url: `manoktek://alert/${alert.id}` },
  }));

  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
  const accessToken = Deno.env.get('EXPO_ACCESS_TOKEN');
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  let sent = 0;
  for (let i = 0; i < messages.length; i += 100) {
    const chunk = messages.slice(i, i + 100);
    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers,
      body: JSON.stringify(chunk),
    });
    const result = await res.json().catch(() => ({}));
    const tickets: { status: string; details?: { error?: string } }[] = result.data ?? [];
    // Remove tokens for uninstalled apps.
    const dead = tickets
      .map((t, idx) => (t.details?.error === 'DeviceNotRegistered' ? chunk[idx].to : null))
      .filter((t): t is string => !!t);
    if (dead.length) await db.from('push_tokens').delete().in('expo_push_token', dead);
    sent += tickets.filter((t) => t.status === 'ok').length;
  }

  return json({ ok: true, sent });
});

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
