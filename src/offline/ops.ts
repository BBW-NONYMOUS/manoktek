/**
 * What each offline change does to the LOCAL copy (so screens update at once),
 * and how to read the server's answer. Sending is in remote.ts.
 */
import type { ReadingRecord } from '@/shared/risk';

import { deleteRecords, getRecord, listRecords, putRecords, type LocalDb } from './db';
import type { OpKind, OpPayloads, OutboxRow } from './outbox';
import { toRecord } from './pull';
import { tableSpec } from './tables';

type Row = Record<string, unknown>;

const DEFAULT_COMMAND_MAX_MINUTES = 10;

async function put(db: LocalDb, tbl: string, row: Row): Promise<void> {
  await putRecords(db, tbl, [toRecord(tableSpec(tbl), row)]);
}

/** Keep the local copy of the own profile in step with a server answer (e.g. a new photo). */
export async function storeProfile(db: LocalDb, profile: object): Promise<void> {
  await put(db, 'profiles', profile as Row);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** How long an offline-queued fan/lamp command may wait (admin setting). */
export async function commandMaxAgeMs(db: LocalDb): Promise<number> {
  const s = await getRecord<{ offline_command_max_minutes?: number }>(db, 'alert_settings', '1');
  return (s?.offline_command_max_minutes ?? DEFAULT_COMMAND_MAX_MINUTES) * 60_000;
}

/** Current server version of what an edit touches (null = new / unknown). */
export async function currentVersion(db: LocalDb, kind: OpKind, payload: OpPayloads[OpKind]): Promise<string | null> {
  switch (kind) {
    case 'save_house': {
      const p = payload as OpPayloads['save_house'];
      if (p.isNew) return null;
      return ((await getRecord<Row>(db, 'poultry_houses', p.id))?.updated_at as string | null) ?? null;
    }
    case 'save_device':
    case 'save_calibration': {
      const id =
        kind === 'save_device'
          ? (payload as OpPayloads['save_device']).id
          : (payload as OpPayloads['save_calibration']).deviceId;
      if (kind === 'save_device' && (payload as OpPayloads['save_device']).isNew) return null;
      return ((await getRecord<Row>(db, 'devices', id))?.config_updated_at as string | null) ?? null;
    }
    case 'save_thresholds':
      return thresholdsVersion(await thresholdRows(db, (payload as OpPayloads['save_thresholds']).parameter));
    case 'save_alert_settings':
      return ((await getRecord<Row>(db, 'alert_settings', '1'))?.updated_at as string | null) ?? null;
    default:
      return null;
  }
}

/** The version a server answer represents, so later queued edits can build on it. */
export function versionOf(kind: OpKind, value: unknown): string | null {
  if (!value) return null;
  switch (kind) {
    case 'save_house':
    case 'save_alert_settings':
      return ((value as Row).updated_at as string) ?? null;
    case 'save_device':
    case 'save_calibration':
      return ((value as Row).config_updated_at as string) ?? null;
    case 'save_thresholds':
      return thresholdsVersion(value as Row[]);
    default:
      return null;
  }
}

async function thresholdRows(db: LocalDb, parameter: string): Promise<Row[]> {
  return (await listRecords<Row>(db, 'thresholds')).filter((r) => r.parameter === parameter);
}

function thresholdsVersion(rows: Row[]): string | null {
  let best: string | null = null;
  for (const r of rows) {
    const u = r.updated_at as string | undefined;
    if (u && (!best || Date.parse(u) > Date.parse(best))) best = u;
  }
  return best;
}

// ---- comparing with the server ---------------------------------------------

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return false;
  if (typeof a === 'number' || typeof b === 'number') return Number(a) === Number(b);
  if (typeof a === 'string' && typeof b === 'string') {
    const ta = Date.parse(a);
    const tb = Date.parse(b);
    return /^\d{4}-\d\d-\d\dT/.test(a) && /^\d{4}-\d\d-\d\dT/.test(b) && ta === tb;
  }
  return false;
}

const sameFields = (mine: Row, server: Row) => Object.keys(mine).every((k) => same(mine[k], server[k]));

type Band = OpPayloads['save_thresholds']['bands'][number];
const bandKey = (b: Band) => `${b.risk_level}|${b.min_value ?? ''}|${b.max_value ?? ''}`;
function sameBands(mine: Band[], server: Row[]): boolean {
  const norm = (bs: Band[]) =>
    bs
      .map((b) =>
        bandKey({
          risk_level: b.risk_level,
          min_value: b.min_value == null ? null : Number(b.min_value),
          max_value: b.max_value == null ? null : Number(b.max_value),
        }),
      )
      .sort();
  return JSON.stringify(norm(mine)) === JSON.stringify(norm(server as unknown as Band[]));
}

/**
 * The server copy differs from the version we edited: is it simply OUR change
 * (an earlier upload succeeded but its answer was lost)? Then it is not a conflict.
 */
export function alreadyApplied(kind: OpKind, payload: OpPayloads[OpKind], server: unknown): boolean {
  if (!server) return false;
  switch (kind) {
    case 'save_house':
    case 'save_device':
      return sameFields((payload as OpPayloads['save_house']).fields, server as Row);
    case 'save_calibration':
      return sameFields((payload as OpPayloads['save_calibration']).fields, server as Row);
    case 'save_alert_settings':
      return sameFields((payload as OpPayloads['save_alert_settings']).patch, server as Row);
    case 'save_thresholds':
      return sameBands((payload as OpPayloads['save_thresholds']).bands, server as Row[]);
    default:
      return false;
  }
}

/** Fields of an edit that differ from the server copy (for the conflict screen). */
export function differences(row: OutboxRow): { field: string; mine: unknown; theirs: unknown }[] {
  const server = row.server;
  if (!server) return [];
  if (row.kind === 'save_thresholds') {
    const p = row.payload as OpPayloads['save_thresholds'];
    const fmt = (bs: Band[]) =>
      [...bs]
        .sort((a, b) => (a.min_value ?? -Infinity) - (b.min_value ?? -Infinity))
        .map((b) => `${b.risk_level}: ${b.min_value ?? '…'}–${b.max_value ?? '…'}`)
        .join(', ');
    return [{ field: p.parameter, mine: fmt(p.bands), theirs: fmt(server as unknown as Band[]) }];
  }
  const p = row.payload as { fields?: Row; patch?: Row; prefs?: Row };
  const mine = p.fields ?? p.patch ?? p.prefs ?? {};
  return Object.keys(mine)
    .filter((k) => !same(mine[k], (server as Row)[k]))
    .map((k) => ({ field: k, mine: mine[k], theirs: (server as Row)[k] }));
}

// ---- local effects -----------------------------------------------------------

/** Update the local copy as if the change already reached the server. */
export async function applyLocal(db: LocalDb, row: OutboxRow): Promise<void> {
  switch (row.kind) {
    case 'ack_alert': {
      const p = row.payload as OpPayloads['ack_alert'];
      const alert = await getRecord<Row>(db, 'alerts', String(p.id));
      if (alert && alert.status !== 'acknowledged') {
        await put(db, 'alerts', {
          ...alert,
          status: 'acknowledged',
          acknowledged_at: row.queued_at,
          acknowledged_by: p.userId,
        });
      }
      return;
    }
    case 'update_profile': {
      const p = row.payload as OpPayloads['update_profile'];
      const profile = await getRecord<Row>(db, 'profiles', p.userId);
      if (profile) await put(db, 'profiles', { ...profile, ...p.prefs });
      return;
    }
    case 'save_house': {
      const p = row.payload as OpPayloads['save_house'];
      const existing = await getRecord<Row>(db, 'poultry_houses', p.id);
      const house: Row = {
        created_at: row.queued_at,
        updated_at: row.queued_at,
        ...existing,
        ...p.fields,
        id: p.id,
      };
      house.floor_area_m2 = round2(Number(house.length_m) * Number(house.width_m));
      await put(db, 'poultry_houses', house);
      for (const n of await listRecords<Row>(db, 'latest_node_status')) {
        if (n.house_id === p.id && n.house_name !== house.name)
          await put(db, 'latest_node_status', { ...n, house_name: house.name });
      }
      return;
    }
    case 'save_device': {
      const p = row.payload as OpPayloads['save_device'];
      const existing = await getRecord<Row>(db, 'devices', p.id);
      const device: Row = {
        status: 'offline',
        last_seen: null,
        firmware_version: null,
        temp_offset: 0,
        humidity_offset: 0,
        mq137_r0: 1,
        mq137_curve_a: 102.2,
        mq137_curve_b: -2.473,
        calibration_notes: null,
        calibrated_at: null,
        calibrated_by: null,
        created_at: row.queued_at,
        config_updated_at: row.queued_at,
        ...existing,
        ...p.fields,
        id: p.id,
      };
      await put(db, 'devices', device);
      const house = await getRecord<Row>(db, 'poultry_houses', String(device.house_id));
      const node = await getRecord<Row>(db, 'latest_node_status', p.id);
      await put(db, 'latest_node_status', {
        temperature: null,
        humidity: null,
        dht_recorded_at: null,
        ammonia_ppm: null,
        ammonia_below_detection: false,
        ammonia_recorded_at: null,
        dht_latest_status: null,
        ammonia_latest_status: null,
        last_event_type: null,
        last_event_at: null,
        ...node,
        device_id: p.id,
        device_name: device.device_name,
        house_id: device.house_id,
        house_name: house?.name ?? node?.house_name ?? '',
        node_location: device.node_location,
        status: device.status,
        last_seen: device.last_seen,
        assigned_user_id: device.assigned_user_id,
      });
      return;
    }
    case 'save_calibration': {
      const p = row.payload as OpPayloads['save_calibration'];
      const device = await getRecord<Row>(db, 'devices', p.deviceId);
      if (device) await put(db, 'devices', { ...device, ...p.fields });
      return;
    }
    case 'save_thresholds': {
      const p = row.payload as OpPayloads['save_thresholds'];
      const version = row.base ?? thresholdsVersion(await thresholdRows(db, p.parameter)) ?? row.queued_at;
      await deleteRecords(db, 'thresholds', "json_extract(data, '$.parameter') = ?", [p.parameter]);
      await putRecords(
        db,
        'thresholds',
        p.bands.map((b, i) => ({
          id: `local:${row.client_id}:${i}`,
          device_id: null,
          ts: null,
          // Keep the server version: the next edit is still based on it.
          data: { id: -(i + 1), parameter: p.parameter, ...b, updated_at: version, updated_by: p.userId },
        })),
      );
      return;
    }
    case 'save_alert_settings': {
      const p = row.payload as OpPayloads['save_alert_settings'];
      const settings = await getRecord<Row>(db, 'alert_settings', '1');
      if (settings) await put(db, 'alert_settings', { ...settings, ...p.patch, updated_by: p.userId });
      return;
    }
    case 'send_command': {
      const p = row.payload as OpPayloads['send_command'];
      const maxAge = await commandMaxAgeMs(db);
      // Placeholder shown as "waiting for internet" until the real command arrives.
      await putRecords(db, 'actuator_commands', [
        {
          id: `local:${row.client_id}`,
          device_id: p.deviceId,
          ts: new Date(Date.parse(row.queued_at)).toISOString(),
          data: {
            id: -row.seq,
            device_id: p.deviceId,
            actuator_type: p.actuator,
            action: p.action,
            requested_by: p.userId,
            status: 'pending',
            override_until: null,
            error_message: null,
            created_at: row.queued_at,
            expires_at: new Date(Date.parse(row.queued_at) + maxAge).toISOString(),
            executed_at: null,
            updated_at: row.queued_at,
            client_id: row.client_id,
            client_queued_at: row.queued_at,
          },
        },
      ]);
      return;
    }
    case 'ble_readings': {
      const p = row.payload as OpPayloads['ble_readings'];
      // Shown at once; replaced by the server rows on the next download.
      for (const r of p.records) {
        const id = `${blePlaceholderPrefix(row.client_id)}${r.recorded_at}`;
        const dhtInvalid = r.dht_status === 'invalid';
        const nh3Invalid = r.ammonia_status === 'invalid';
        await put(db, 'dht22_readings', {
          id,
          device_id: p.deviceId,
          temperature: dhtInvalid ? null : r.temperature,
          humidity: dhtInvalid ? null : r.humidity,
          validation_status: r.dht_status,
          valid_samples: r.dht_valid_samples,
          recorded_at: r.recorded_at,
          received_at: row.queued_at,
        });
        await put(db, 'ammonia_readings', {
          id,
          device_id: p.deviceId,
          ammonia_ppm: nh3Invalid ? null : r.ammonia_ppm,
          below_detection: !nh3Invalid && r.below_detection,
          validation_status: r.ammonia_status,
          valid_samples: r.ammonia_valid_samples,
          recorded_at: r.recorded_at,
          received_at: row.queued_at,
        });
      }
      await showLatestBleReading(db, p.deviceId, p.records);
      return;
    }
  }
}

const newer = (a: string, b: unknown) => typeof b !== 'string' || Date.parse(a) > Date.parse(b);

/**
 * The dashboard reads latest_node_status, a copy of the server view that only
 * changes on download. Apply queued Bluetooth records to it the same way the
 * view does (newest *valid* values; status of the newest record), so the cards
 * update while offline. The next download replaces it with the server's view.
 */
async function showLatestBleReading(db: LocalDb, deviceId: string, records: ReadingRecord[]): Promise<void> {
  const node = await getRecord<Row>(db, 'latest_node_status', deviceId);
  if (!node) return;
  const next: Row = { ...node };
  for (const r of [...records].sort((a, b) => a.recorded_at.localeCompare(b.recorded_at))) {
    if (newer(r.recorded_at, next.dht_recorded_at)) {
      next.dht_latest_status = r.dht_status;
      if (r.dht_status === 'valid') {
        Object.assign(next, { temperature: r.temperature, humidity: r.humidity, dht_recorded_at: r.recorded_at });
      }
    }
    if (newer(r.recorded_at, next.ammonia_recorded_at)) {
      next.ammonia_latest_status = r.ammonia_status;
      if (r.ammonia_status === 'valid') {
        Object.assign(next, {
          ammonia_ppm: r.ammonia_ppm,
          ammonia_below_detection: r.below_detection,
          ammonia_recorded_at: r.recorded_at,
        });
      }
    }
  }
  await put(db, 'latest_node_status', next);
}

/** Local ids of queued Bluetooth readings start with `local:` so a download's re-apply clears them. */
const blePlaceholderPrefix = (clientId: string) => `local:${clientId}:`;

/** Store the server's answer for a change that was accepted. */
export async function applyServerResult(db: LocalDb, row: OutboxRow, value: unknown): Promise<void> {
  if (row.kind === 'send_command') await removePlaceholder(db, row.client_id);
  if (row.kind === 'ble_readings') {
    for (const tbl of ['dht22_readings', 'ammonia_readings']) {
      await deleteRecords(db, tbl, 'id LIKE ?', [`${blePlaceholderPrefix(row.client_id)}%`]);
    }
    return;
  }
  if (!value) return;
  switch (row.kind) {
    case 'update_profile':
      return put(db, 'profiles', value as Row);
    case 'save_house':
      return put(db, 'poultry_houses', value as Row);
    case 'save_device':
    case 'save_calibration':
      return put(db, 'devices', value as Row);
    case 'save_alert_settings':
      return put(db, 'alert_settings', value as Row);
    case 'save_thresholds': {
      const p = row.payload as OpPayloads['save_thresholds'];
      await deleteRecords(db, 'thresholds', "json_extract(data, '$.parameter') = ?", [p.parameter]);
      await putRecords(
        db,
        'thresholds',
        (value as Row[]).map((r) => toRecord(tableSpec('thresholds'), r)),
      );
      return;
    }
    case 'send_command':
      return put(db, 'actuator_commands', value as Row);
    default:
      return;
  }
}

export async function removePlaceholder(db: LocalDb, clientId: string): Promise<void> {
  await deleteRecords(db, 'actuator_commands', 'id = ?', [`local:${clientId}`]);
}

/**
 * After a download replaced the local copy with the server's, put back the
 * changes that are still waiting to be sent.
 */
export async function reapplyPending(db: LocalDb, pending: OutboxRow[]): Promise<void> {
  await db.run("DELETE FROM records WHERE id LIKE 'local:%'");
  for (const row of pending) await applyLocal(db, row);
}
