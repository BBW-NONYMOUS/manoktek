import type { ReadingRecord } from '@/shared/risk';
import type { SensorSample } from '@/features/ble/samples';

import type { LocalDb } from './db';

/** Every kind of change the app can make offline, with its payload. */
export interface OpPayloads {
  ack_alert: { id: number; userId: string };
  update_profile: { userId: string; prefs: Record<string, unknown> };
  save_house: { id: string; isNew: boolean; fields: Record<string, unknown> };
  save_device: { id: string; isNew: boolean; fields: Record<string, unknown> };
  save_calibration: { deviceId: string; fields: Record<string, unknown> };
  save_thresholds: {
    parameter: string;
    bands: { risk_level: string; min_value: number | null; max_value: number | null }[];
    userId: string;
  };
  save_alert_settings: { patch: Record<string, unknown>; userId: string };
  send_command: { deviceId: string; actuator: string; action: string; userId: string };
  /** Validated 5-minute records built on the phone from Bluetooth samples */
  ble_readings: { deviceId: string; records: ReadingRecord[] };
  ble_samples: { deviceId: string; samples: SensorSample[] };
}

export type OpKind = keyof OpPayloads;

/** pending → sent and removed; or failed / conflict, waiting for the user in "Sync issues". */
export type OutboxStatus = 'pending' | 'failed' | 'conflict';

export interface OutboxRow<K extends OpKind = OpKind> {
  seq: number;
  client_id: string;
  kind: K;
  /** What the change touches; later changes to the same thing are rebased after a send. */
  entity: string;
  payload: OpPayloads[K];
  /** Server version (updated_at) the user edited, for conflict detection */
  base: string | null;
  queued_at: string;
  status: OutboxStatus;
  attempts: number;
  next_attempt_at: number;
  error: string | null;
  error_code: string | null;
  /** Server copy when status = conflict */
  server: unknown;
}

interface RawRow {
  seq: number;
  client_id: string;
  kind: string;
  entity: string;
  payload: string;
  base: string | null;
  queued_at: string;
  status: string;
  attempts: number;
  next_attempt_at: number;
  error: string | null;
  error_code: string | null;
  server: string | null;
}

const parse = (r: RawRow): OutboxRow => ({
  ...r,
  kind: r.kind as OpKind,
  status: r.status as OutboxStatus,
  payload: JSON.parse(r.payload),
  server: r.server ? JSON.parse(r.server) : null,
});

export interface NewOp<K extends OpKind = OpKind> {
  clientId: string;
  kind: K;
  entity: string;
  payload: OpPayloads[K];
  base: string | null;
  queuedAt: string;
}

export async function enqueue(db: LocalDb, op: NewOp): Promise<void> {
  await db.run('INSERT INTO outbox (client_id, kind, entity, payload, base, queued_at) VALUES (?, ?, ?, ?, ?, ?)', [
    op.clientId,
    op.kind,
    op.entity,
    JSON.stringify(op.payload),
    op.base,
    op.queuedAt,
  ]);
}

export async function listOutbox(db: LocalDb, status?: OutboxStatus): Promise<OutboxRow[]> {
  const rows = status
    ? await db.all<RawRow>('SELECT * FROM outbox WHERE status = ? ORDER BY seq', [status])
    : await db.all<RawRow>('SELECT * FROM outbox ORDER BY seq');
  return rows.map(parse);
}

export async function getOutboxRow(db: LocalDb, clientId: string): Promise<OutboxRow | null> {
  const row = await db.first<RawRow>('SELECT * FROM outbox WHERE client_id = ?', [clientId]);
  return row ? parse(row) : null;
}

export async function removeOutboxRow(db: LocalDb, clientId: string): Promise<void> {
  await db.run('DELETE FROM outbox WHERE client_id = ?', [clientId]);
}

/** Pending changes to the same thing, queued earlier (e.g. an older fan command). */
export async function pendingForEntity(db: LocalDb, entity: string): Promise<OutboxRow[]> {
  const rows = await db.all<RawRow>("SELECT * FROM outbox WHERE entity = ? AND status = 'pending' ORDER BY seq", [
    entity,
  ]);
  return rows.map(parse);
}

export async function markRetry(
  db: LocalDb,
  clientId: string,
  attempts: number,
  nextAttemptAt: number,
  error: string,
): Promise<void> {
  await db.run('UPDATE outbox SET attempts = ?, next_attempt_at = ?, error = ? WHERE client_id = ?', [
    attempts,
    nextAttemptAt,
    error,
    clientId,
  ]);
}

export async function markFailed(db: LocalDb, clientId: string, error: string, code: string | null): Promise<void> {
  await db.run("UPDATE outbox SET status = 'failed', error = ?, error_code = ? WHERE client_id = ?", [
    error,
    code,
    clientId,
  ]);
}

export async function markConflict(db: LocalDb, clientId: string, server: unknown): Promise<void> {
  await db.run("UPDATE outbox SET status = 'conflict', server = ?, error = NULL WHERE client_id = ?", [
    JSON.stringify(server),
    clientId,
  ]);
}

/** After a successful send, later edits of the same thing build on the new server version. */
export async function rebaseEntity(db: LocalDb, entity: string, afterSeq: number, version: string): Promise<void> {
  await db.run("UPDATE outbox SET base = ? WHERE entity = ? AND seq > ? AND status = 'pending'", [
    version,
    entity,
    afterSeq,
  ]);
}

/** "Use mine" on a conflict: resend on top of the server's current version. */
export async function retryWithBase(db: LocalDb, clientId: string, base: string | null): Promise<void> {
  await db.run(
    "UPDATE outbox SET status = 'pending', base = ?, server = NULL, error = NULL, error_code = NULL, attempts = 0, next_attempt_at = 0 WHERE client_id = ?",
    [base, clientId],
  );
}

/** Back online / user pressed save: try waiting changes right away instead of after the backoff. */
export async function resetBackoff(db: LocalDb): Promise<void> {
  await db.run("UPDATE outbox SET next_attempt_at = 0 WHERE status = 'pending'");
}

export async function countOutbox(db: LocalDb): Promise<{ pending: number; issues: number }> {
  const row = await db.first<{ pending: number; issues: number }>(
    "SELECT COALESCE(SUM(status = 'pending'), 0) AS pending, COALESCE(SUM(status <> 'pending'), 0) AS issues FROM outbox",
  );
  return { pending: Number(row?.pending ?? 0), issues: Number(row?.issues ?? 0) };
}
