/**
 * What the phone keeps locally and how each table is downloaded.
 *
 * - snapshot: small tables, fully re-downloaded and replaced on every sync
 *   (includes the two server views, so dashboard risk/state match the server).
 * - incremental: growing tables, downloaded by a change cursor and kept for
 *   KEEP_MS (a little more than the 7 days shown, so the 7-day trend is complete).
 */
type Row = Record<string, unknown>;

interface BaseSpec {
  /** Local table name (= Supabase table/view name) */
  tbl: string;
  select: string;
  idOf: (row: Row) => string;
  deviceOf: (row: Row) => string | null;
}

export interface SnapshotSpec extends BaseSpec {
  kind: 'snapshot';
  /** Columns to order pages by (stable paging) */
  orderBy: string[];
  /** Only the signed-in user's own row (profiles) */
  ownRowOnly?: boolean;
}

export interface IncrementalSpec extends BaseSpec {
  kind: 'incremental';
  /** Server-set column that increases whenever a row is inserted or changed */
  cursor: string;
  /** Business time of the row: window filter, local ordering and pruning */
  time: string;
}

export type TableSpec = SnapshotSpec | IncrementalSpec;

export const LOCAL_WINDOW_MS = 7 * 24 * 60 * 60_000;
export const KEEP_MS = 8 * 24 * 60 * 60_000;
/** Re-read a little before the last cursor: rows committed late by a slow transaction are not missed. */
export const CURSOR_OVERLAP_MS = 2 * 60_000;
export const PAGE_SIZE = 1000;

const str = (v: unknown) => (v == null ? null : String(v));
const byId = (r: Row) => String(r.id);
const byDevice = (r: Row) => str(r.device_id);

export const NODE_STATUS_COLUMNS =
  'device_id, device_name, house_id, house_name, node_location, status, last_seen, assigned_user_id, temperature, humidity, dht_recorded_at, ammonia_ppm, ammonia_below_detection, ammonia_recorded_at, dht_latest_status, ammonia_latest_status, last_event_type, last_event_at';

export const TABLES: TableSpec[] = [
  {
    kind: 'snapshot',
    tbl: 'profiles',
    select: '*',
    orderBy: ['id'],
    ownRowOnly: true,
    idOf: byId,
    deviceOf: () => null,
  },
  { kind: 'snapshot', tbl: 'poultry_houses', select: '*', orderBy: ['id'], idOf: byId, deviceOf: () => null },
  { kind: 'snapshot', tbl: 'devices', select: '*', orderBy: ['id'], idOf: byId, deviceOf: (r) => str(r.id) },
  { kind: 'snapshot', tbl: 'thresholds', select: '*', orderBy: ['id'], idOf: byId, deviceOf: () => null },
  { kind: 'snapshot', tbl: 'alert_settings', select: '*', orderBy: ['id'], idOf: byId, deviceOf: () => null },
  {
    kind: 'snapshot',
    tbl: 'latest_node_status',
    select: NODE_STATUS_COLUMNS,
    orderBy: ['device_id'],
    idOf: (r) => String(r.device_id),
    deviceOf: byDevice,
  },
  {
    kind: 'snapshot',
    tbl: 'latest_actuator_state',
    select: '*',
    orderBy: ['device_id', 'actuator_type'],
    idOf: (r) => `${r.device_id}|${r.actuator_type}`,
    deviceOf: byDevice,
  },
  {
    kind: 'incremental',
    tbl: 'dht22_readings',
    select: '*',
    cursor: 'received_at',
    time: 'recorded_at',
    idOf: byId,
    deviceOf: byDevice,
  },
  {
    kind: 'incremental',
    tbl: 'ammonia_readings',
    select: '*',
    cursor: 'received_at',
    time: 'recorded_at',
    idOf: byId,
    deviceOf: byDevice,
  },
  {
    kind: 'incremental',
    tbl: 'alerts',
    select: '*',
    cursor: 'updated_at',
    time: 'created_at',
    idOf: byId,
    deviceOf: byDevice,
  },
  {
    kind: 'incremental',
    tbl: 'actuator_logs',
    select: '*',
    cursor: 'updated_at',
    time: 'executed_at',
    idOf: byId,
    deviceOf: byDevice,
  },
  {
    kind: 'incremental',
    tbl: 'device_events',
    select: '*',
    cursor: 'updated_at',
    time: 'started_at',
    idOf: byId,
    deviceOf: byDevice,
  },
  {
    kind: 'incremental',
    tbl: 'actuator_commands',
    select: '*',
    cursor: 'updated_at',
    time: 'created_at',
    idOf: byId,
    deviceOf: byDevice,
  },
];

export const tableSpec = (tbl: string): TableSpec => {
  const spec = TABLES.find((t) => t.tbl === tbl);
  if (!spec) throw new Error(`Unknown local table ${tbl}`);
  return spec;
};

/** The local `ts` (time) column value for a row of this table. */
export function timeOf(spec: TableSpec, row: Row): string | null {
  return spec.kind === 'incremental' ? str(row[spec.time]) : null;
}
