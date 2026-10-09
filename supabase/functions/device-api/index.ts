// device-api — the ONLY way an ESP32 node talks to the backend.
//
// Every request carries `x-device-id` and `x-device-key`. The key's SHA-256
// must match `device_credentials.key_hash`; the function then writes with the
// service role, scoped to that device_id only. The service-role key never
// leaves the server.
//
// Actions (POST JSON body `{ action, ... }`), see docs/firmware-contract.md:
//   sync            heartbeat + validated readings + alerts + actuator logs + events
//   poll_commands   pending remote overrides for this device
//   command_result  report executed/failed for a command
//   config          thresholds, alert settings and calibration (cached on the device)

import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { serviceClient } from '../_shared/clients.ts';
import { HttpError, json, readJson, safeEqual, serve, sha256Hex } from '../_shared/http.ts';

type Validation = 'valid' | 'invalid' | 'incomplete';

interface ReadingRecord {
  recorded_at: string; // ISO-8601, end of the 5-minute window
  temperature: number | null;
  humidity: number | null;
  dht_status: Validation;
  dht_valid_samples?: number;
  ammonia_ppm: number | null;
  below_detection?: boolean;
  ammonia_status: Validation;
  ammonia_valid_samples?: number;
}

interface AlertRecord {
  ref: string; // unique per device (idempotency for offline replays)
  alert_type: 'health' | 'device' | 'conflict' | 'actuator';
  parameter?: 'temperature' | 'humidity' | 'ammonia' | null;
  risk_level: 'low' | 'moderate' | 'high';
  is_critical?: boolean;
  observed_value?: number | null;
  message: string;
  recorded_at?: string | null; // links the alert to the validated record
  created_at?: string;
}

interface ActuatorLogRecord {
  actuator_type: 'exhaust_fan' | 'heat_lamp' | 'led_light';
  action: 'on' | 'off';
  trigger_source: 'automatic' | 'manual';
  command_id?: number | null;
  reason?: string | null;
  executed_at: string;
}

interface EventRecord {
  ref: string;
  event_type:
    | 'boot'
    | 'disconnected'
    | 'reconnected'
    | 'sensor_fault'
    | 'sensor_recovered'
    | 'sync_completed'
    | 'sync_failed'
    | 'data_gap';
  details?: string | null;
  started_at: string;
  ended_at?: string | null;
}

interface SyncBody {
  action: 'sync';
  firmware_version?: string;
  readings?: ReadingRecord[];
  alerts?: AlertRecord[];
  actuator_logs?: ActuatorLogRecord[];
  events?: EventRecord[];
}

type Body =
  | SyncBody
  | { action: 'poll_commands' }
  | { action: 'command_result'; command_id: number; status: 'executed' | 'failed'; error_message?: string; executed_at?: string }
  | { action: 'config' };

/** A gap longer than this between consecutive 5-minute records is logged as a data gap. */
const GAP_THRESHOLD_MS = 12 * 60 * 1000;
const MAX_BATCH = 500;

interface DeviceRow {
  id: string;
  status: 'online' | 'offline';
  assigned_user_id: string | null;
}

async function authenticate(req: Request, db: SupabaseClient): Promise<DeviceRow> {
  const deviceId = req.headers.get('x-device-id');
  const key = req.headers.get('x-device-key');
  if (!deviceId || !key) throw new HttpError(401, 'Missing device credentials');

  const { data: cred } = await db
    .from('device_credentials')
    .select('key_hash')
    .eq('device_id', deviceId)
    .maybeSingle();
  if (!cred || !safeEqual(cred.key_hash, await sha256Hex(key))) {
    throw new HttpError(401, 'Invalid device credentials');
  }

  const { data: device, error } = await db
    .from('devices')
    .select('id, status, assigned_user_id')
    .eq('id', deviceId)
    .single();
  if (error || !device) throw new HttpError(404, 'Device not found');
  return device as DeviceRow;
}

/** Heartbeat: update last_seen; if the node was offline, log the reconnection. */
async function heartbeat(db: SupabaseClient, device: DeviceRow, firmware?: string) {
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { last_seen: now, status: 'online' };
  if (firmware) patch.firmware_version = firmware;
  await db.from('devices').update(patch).eq('id', device.id);

  if (device.status === 'offline') {
    // Close the open "disconnected" event and record the reconnection.
    const { data: open } = await db
      .from('device_events')
      .select('id')
      .eq('device_id', device.id)
      .eq('event_type', 'disconnected')
      .is('ended_at', null)
      .order('started_at', { ascending: false })
      .limit(1);
    if (open?.length) await db.from('device_events').update({ ended_at: now }).eq('id', open[0].id);
    await db.from('device_events').insert({ device_id: device.id, event_type: 'reconnected', details: 'Back online', started_at: now });
  }
}

async function ingestReadings(db: SupabaseClient, deviceId: string, readings: ReadingRecord[]) {
  if (readings.length === 0) return { inserted: 0, gaps: 0 };
  if (readings.length > MAX_BATCH) throw new HttpError(413, `At most ${MAX_BATCH} records per request`);

  // Upload in chronological order (offline queue replay); duplicates are ignored
  // thanks to unique (device_id, recorded_at).
  const sorted = [...readings].sort((a, b) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at));
  for (const r of sorted) {
    if (Number.isNaN(Date.parse(r.recorded_at))) throw new HttpError(400, 'Invalid recorded_at');
  }

  // Find the last record already stored before this batch, to detect data gaps.
  const { data: prev } = await db
    .from('dht22_readings')
    .select('recorded_at')
    .eq('device_id', deviceId)
    .lt('recorded_at', sorted[0].recorded_at)
    .order('recorded_at', { ascending: false })
    .limit(1);

  const dhtRows = sorted.map((r) => ({
    device_id: deviceId,
    temperature: r.dht_status === 'invalid' ? null : r.temperature,
    humidity: r.dht_status === 'invalid' ? null : r.humidity,
    validation_status: r.dht_status,
    valid_samples: r.dht_valid_samples ?? null,
    recorded_at: r.recorded_at,
  }));
  const nh3Rows = sorted.map((r) => ({
    device_id: deviceId,
    ammonia_ppm: r.ammonia_status === 'invalid' ? null : r.ammonia_ppm,
    below_detection: r.ammonia_status !== 'invalid' && (r.below_detection ?? (r.ammonia_ppm ?? 0) < 5),
    validation_status: r.ammonia_status,
    valid_samples: r.ammonia_valid_samples ?? null,
    recorded_at: r.recorded_at,
  }));

  const [dht, nh3] = await Promise.all([
    db.from('dht22_readings').upsert(dhtRows, { onConflict: 'device_id,recorded_at', ignoreDuplicates: true }).select('id'),
    db.from('ammonia_readings').upsert(nh3Rows, { onConflict: 'device_id,recorded_at', ignoreDuplicates: true }).select('id'),
  ]);
  if (dht.error) throw new HttpError(400, dht.error.message);
  if (nh3.error) throw new HttpError(400, nh3.error.message);

  // Data gaps (power outage): never fill them, just record that they happened.
  const gaps: { device_id: string; event_type: 'data_gap'; details: string; started_at: string; ended_at: string; device_ref: string }[] = [];
  let last = prev?.[0]?.recorded_at as string | undefined;
  for (const r of sorted) {
    if (last && Date.parse(r.recorded_at) - Date.parse(last) > GAP_THRESHOLD_MS) {
      const minutes = Math.round((Date.parse(r.recorded_at) - Date.parse(last)) / 60000);
      gaps.push({
        device_id: deviceId,
        event_type: 'data_gap',
        details: `No readings for ${minutes} minutes`,
        started_at: last,
        ended_at: r.recorded_at,
        device_ref: `gap:${last}`,
      });
    }
    last = r.recorded_at;
  }
  if (gaps.length) {
    await db.from('device_events').upsert(gaps, { onConflict: 'device_id,device_ref', ignoreDuplicates: true });
  }

  return { inserted: dht.data?.length ?? 0, gaps: gaps.length };
}

async function ingestAlerts(db: SupabaseClient, device: DeviceRow, alerts: AlertRecord[]) {
  if (alerts.length === 0) return 0;
  const stamps = [...new Set(alerts.map((a) => a.recorded_at).filter((t): t is string => !!t))];

  // Link alerts to their validated records (needed for the health-alert CHECK).
  const [dht, nh3] = stamps.length
    ? await Promise.all([
        db.from('dht22_readings').select('id, recorded_at').eq('device_id', device.id).in('recorded_at', stamps),
        db.from('ammonia_readings').select('id, recorded_at').eq('device_id', device.id).in('recorded_at', stamps),
      ])
    : [{ data: [] }, { data: [] }];
  const byTime = (rows: { id: number; recorded_at: string }[] | null) =>
    new Map((rows ?? []).map((r) => [Date.parse(r.recorded_at), r.id]));
  const dhtIds = byTime(dht.data as { id: number; recorded_at: string }[] | null);
  const nh3Ids = byTime(nh3.data as { id: number; recorded_at: string }[] | null);

  const rows = alerts.map((a) => {
    const t = a.recorded_at ? Date.parse(a.recorded_at) : NaN;
    const isAmmonia = a.parameter === 'ammonia';
    return {
      device_id: device.id,
      user_id: device.assigned_user_id,
      device_ref: a.ref,
      alert_type: a.alert_type,
      parameter: a.parameter ?? null,
      risk_level: a.risk_level,
      is_critical: a.is_critical ?? false,
      observed_value: a.observed_value ?? null,
      message: a.message.slice(0, 500),
      dht_reading_id: !isAmmonia ? (dhtIds.get(t) ?? null) : null,
      ammonia_reading_id: isAmmonia ? (nh3Ids.get(t) ?? null) : null,
      created_at: a.created_at ?? new Date().toISOString(),
    };
  });
  const { data, error } = await db
    .from('alerts')
    .upsert(rows, { onConflict: 'device_id,device_ref', ignoreDuplicates: true })
    .select('id');
  if (error) throw new HttpError(400, error.message);
  return data?.length ?? 0;
}

async function ingestActuatorLogs(db: SupabaseClient, deviceId: string, logs: ActuatorLogRecord[]) {
  if (logs.length === 0) return 0;
  // Manual actions carry the user who requested the command.
  const commandIds = logs.map((l) => l.command_id).filter((id): id is number => typeof id === 'number');
  const { data: commands } = commandIds.length
    ? await db.from('actuator_commands').select('id, requested_by').eq('device_id', deviceId).in('id', commandIds)
    : { data: [] as { id: number; requested_by: string }[] };
  const requester = new Map((commands ?? []).map((c) => [c.id, c.requested_by]));

  const rows = logs.map((l) => ({
    device_id: deviceId,
    actuator_type: l.actuator_type,
    action: l.action,
    trigger_source: l.trigger_source,
    command_id: l.command_id ?? null,
    user_id: l.command_id ? (requester.get(l.command_id) ?? null) : null,
    reason: l.reason ?? null,
    executed_at: l.executed_at,
  }));
  const { data, error } = await db
    .from('actuator_logs')
    .upsert(rows, { onConflict: 'device_id,actuator_type,executed_at', ignoreDuplicates: true })
    .select('id');
  if (error) throw new HttpError(400, error.message);
  return data?.length ?? 0;
}

async function ingestEvents(db: SupabaseClient, deviceId: string, events: EventRecord[]) {
  if (events.length === 0) return 0;
  const rows = events.map((e) => ({
    device_id: deviceId,
    device_ref: e.ref,
    event_type: e.event_type,
    details: e.details ?? null,
    started_at: e.started_at,
    ended_at: e.ended_at ?? null,
  }));
  const { data, error } = await db
    .from('device_events')
    .upsert(rows, { onConflict: 'device_id,device_ref', ignoreDuplicates: true })
    .select('id');
  if (error) throw new HttpError(400, error.message);
  return data?.length ?? 0;
}

serve(async (req) => {
  const db = serviceClient();
  const device = await authenticate(req, db);
  const body = await readJson<Body>(req);

  switch (body.action) {
    case 'sync': {
      await heartbeat(db, device, body.firmware_version);
      const readings = await ingestReadings(db, device.id, body.readings ?? []);
      // Logs before alerts is irrelevant for integrity; alerts last so the push
      // webhook fires only after the readings it references exist.
      const actuatorLogs = await ingestActuatorLogs(db, device.id, body.actuator_logs ?? []);
      const events = await ingestEvents(db, device.id, body.events ?? []);
      const alerts = await ingestAlerts(db, device, body.alerts ?? []);

      if ((body.readings?.length ?? 0) > 1) {
        await db.from('device_events').insert({
          device_id: device.id,
          event_type: 'sync_completed',
          details: `Uploaded ${body.readings!.length} queued records (${readings.inserted} new)`,
        });
      }
      return json({ ok: true, readings_inserted: readings.inserted, gaps: readings.gaps, alerts, actuator_logs: actuatorLogs, events });
    }

    case 'poll_commands': {
      await heartbeat(db, device);
      const nowIso = new Date().toISOString();
      await db
        .from('actuator_commands')
        .update({ status: 'expired', error_message: 'The device did not respond in time' })
        .eq('device_id', device.id)
        .eq('status', 'pending')
        .lt('expires_at', nowIso);
      const { data, error } = await db
        .from('actuator_commands')
        .select('id, actuator_type, action, override_until, created_at')
        .eq('device_id', device.id)
        .eq('status', 'pending')
        .order('created_at', { ascending: true });
      if (error) throw new HttpError(500, error.message);
      return json({ commands: data ?? [] });
    }

    case 'command_result': {
      if (!['executed', 'failed'].includes(body.status)) throw new HttpError(400, 'status must be executed or failed');
      const { data, error } = await db
        .from('actuator_commands')
        .update({
          status: body.status,
          error_message: body.error_message ?? null,
          executed_at: body.executed_at ?? new Date().toISOString(),
        })
        .eq('id', body.command_id)
        .eq('device_id', device.id)
        .eq('status', 'pending')
        .select('id, status')
        .maybeSingle();
      if (error) throw new HttpError(400, error.message);
      if (!data) throw new HttpError(409, 'Command is not pending (expired or already handled)');
      return json({ ok: true, command: data });
    }

    case 'config': {
      const [thresholds, settings, calibration] = await Promise.all([
        db.from('thresholds').select('parameter, risk_level, min_value, max_value'),
        db.from('alert_settings').select('*').eq('id', 1).single(),
        db
          .from('devices')
          .select('temp_offset, humidity_offset, mq137_r0, mq137_curve_a, mq137_curve_b, node_location')
          .eq('id', device.id)
          .single(),
      ]);
      return json({
        server_time: new Date().toISOString(),
        thresholds: thresholds.data ?? [],
        alert_settings: settings.data,
        calibration: calibration.data,
      });
    }

    default:
      throw new HttpError(400, 'Unknown action');
  }
});
