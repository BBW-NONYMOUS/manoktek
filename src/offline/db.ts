/**
 * Local SQLite store for offline use.
 *
 * Every synced table lives in one generic `records` table (row JSON in `data`),
 * keyed by (tbl, id) and indexed by device and time, so the sync code stays
 * generic and the JSON keeps Supabase's exact types (numbers, booleans, nulls).
 * `outbox` holds changes waiting to be sent; `meta` holds cursors and flags.
 */
export type SqlValue = string | number | null;

/** The few SQLite calls the offline layer needs (expo-sqlite on phones, node:sqlite in tests). */
export interface LocalDb {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlValue[]): Promise<{ changes: number }>;
  all<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
  first<T>(sql: string, params?: SqlValue[]): Promise<T | null>;
  /**
   * Run `fn` atomically. Use only `tx` inside it: writes through the outer db
   * wait for the transaction to finish (calling them inside `fn` would deadlock).
   */
  transaction(fn: (tx: LocalDb) => Promise<void>): Promise<void>;
}

const SCHEMA_VERSION = 1;

export async function migrate(db: LocalDb): Promise<void> {
  const row = await db.first<{ user_version: number }>('PRAGMA user_version');
  if ((row?.user_version ?? 0) >= SCHEMA_VERSION) return;
  await db.exec(`
    CREATE TABLE IF NOT EXISTS records (
      tbl       TEXT NOT NULL,
      id        TEXT NOT NULL,
      device_id TEXT,
      ts        TEXT,
      data      TEXT NOT NULL,
      PRIMARY KEY (tbl, id)
    );
    CREATE INDEX IF NOT EXISTS records_device_time ON records (tbl, device_id, ts);
    CREATE INDEX IF NOT EXISTS records_time ON records (tbl, ts);
    CREATE TABLE IF NOT EXISTS outbox (
      seq             INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id       TEXT NOT NULL UNIQUE,
      kind            TEXT NOT NULL,
      entity          TEXT NOT NULL,
      payload         TEXT NOT NULL,
      base            TEXT,
      queued_at       TEXT NOT NULL,
      status          TEXT NOT NULL DEFAULT 'pending',
      attempts        INTEGER NOT NULL DEFAULT 0,
      next_attempt_at INTEGER NOT NULL DEFAULT 0,
      error           TEXT,
      error_code      TEXT,
      server          TEXT
    );
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    PRAGMA user_version = ${SCHEMA_VERSION};
  `);
}

/** Erase everything (sign-out, or another account signing in on this phone). */
export async function wipe(db: LocalDb): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.run('DELETE FROM records');
    await tx.run('DELETE FROM outbox');
    await tx.run('DELETE FROM meta');
  });
}

// ---- meta ------------------------------------------------------------------

export async function getMeta(db: LocalDb, key: string): Promise<string | null> {
  const row = await db.first<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
  return row?.value ?? null;
}

export async function setMeta(db: LocalDb, key: string, value: string | null): Promise<void> {
  if (value === null) await db.run('DELETE FROM meta WHERE key = ?', [key]);
  else
    await db.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [
      key,
      value,
    ]);
}

// ---- records ---------------------------------------------------------------

export interface LocalRecord {
  id: string;
  device_id: string | null;
  ts: string | null;
  data: unknown;
}

/** Normalized UTC timestamp, so string order is time order ("+00:00" vs "Z" forms differ). */
export function toTs(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

const CHUNK = 100; // 5 params per row stays well under SQLite's 999-parameter limit

/** Insert or replace records; returns how many actually changed. */
export async function putRecords(db: LocalDb, tbl: string, records: LocalRecord[]): Promise<number> {
  let changed = 0;
  for (let i = 0; i < records.length; i += CHUNK) {
    const chunk = records.slice(i, i + CHUNK);
    const existing = await db.all<{ id: string; data: string }>(
      `SELECT id, data FROM records WHERE tbl = ? AND id IN (${chunk.map(() => '?').join(',')})`,
      [tbl, ...chunk.map((r) => r.id)],
    );
    const before = new Map(existing.map((e) => [e.id, e.data]));
    const fresh = chunk.map((r) => ({ ...r, json: JSON.stringify(r.data) })).filter((r) => before.get(r.id) !== r.json);
    if (fresh.length === 0) continue;
    changed += fresh.length;
    await db.run(
      `INSERT OR REPLACE INTO records (tbl, id, device_id, ts, data) VALUES ${fresh.map(() => '(?, ?, ?, ?, ?)').join(',')}`,
      fresh.flatMap((r) => [tbl, r.id, r.device_id, r.ts, r.json]),
    );
  }
  return changed;
}

/** Replace a whole small table (snapshot); returns true when anything changed. */
export async function replaceTable(db: LocalDb, tbl: string, records: LocalRecord[]): Promise<boolean> {
  const existing = await db.all<{ id: string; data: string }>('SELECT id, data FROM records WHERE tbl = ?', [tbl]);
  const same =
    existing.length === records.length &&
    (() => {
      const before = new Map(existing.map((e) => [e.id, e.data]));
      return records.every((r) => before.get(r.id) === JSON.stringify(r.data));
    })();
  if (same) return false;
  await db.run('DELETE FROM records WHERE tbl = ?', [tbl]);
  await putRecords(db, tbl, records);
  return true;
}

export async function getRecord<T>(db: LocalDb, tbl: string, id: string): Promise<T | null> {
  const row = await db.first<{ data: string }>('SELECT data FROM records WHERE tbl = ? AND id = ?', [tbl, id]);
  return row ? (JSON.parse(row.data) as T) : null;
}

export async function deleteRecords(db: LocalDb, tbl: string, where: string, params: SqlValue[] = []): Promise<number> {
  const res = await db.run(`DELETE FROM records WHERE tbl = ? AND (${where})`, [tbl, ...params]);
  return res.changes;
}

export interface RecordQuery {
  deviceIds?: string[];
  /** ts >= since */
  since?: string;
  /** ts <= until */
  until?: string;
  /** ts < before */
  before?: string;
  order?: 'asc' | 'desc';
  limit?: number;
}

export async function listRecords<T>(db: LocalDb, tbl: string, q: RecordQuery = {}): Promise<T[]> {
  const where = ['tbl = ?'];
  const params: SqlValue[] = [tbl];
  if (q.deviceIds) {
    if (q.deviceIds.length === 0) return [];
    where.push(`device_id IN (${q.deviceIds.map(() => '?').join(',')})`);
    params.push(...q.deviceIds);
  }
  if (q.since) {
    where.push('ts >= ?');
    params.push(toTs(q.since));
  }
  if (q.until) {
    where.push('ts <= ?');
    params.push(toTs(q.until));
  }
  if (q.before) {
    where.push('ts < ?');
    params.push(toTs(q.before));
  }
  let sql = `SELECT data FROM records WHERE ${where.join(' AND ')}`;
  if (q.order) sql += ` ORDER BY ts ${q.order === 'asc' ? 'ASC' : 'DESC'}, id ${q.order === 'asc' ? 'ASC' : 'DESC'}`;
  if (q.limit) sql += ` LIMIT ${Math.floor(q.limit)}`;
  const rows = await db.all<{ data: string }>(sql, params);
  return rows.map((r) => JSON.parse(r.data) as T);
}
