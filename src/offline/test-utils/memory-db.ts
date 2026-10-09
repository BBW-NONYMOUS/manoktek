import { DatabaseSync } from 'node:sqlite';

import { migrate, type LocalDb, type SqlValue } from '../db';

/** A real in-memory SQLite (Node ≥ 22's built-in node:sqlite) behind the app's LocalDb interface. */
export async function memoryDb(): Promise<LocalDb> {
  const raw = new DatabaseSync(':memory:');
  const db: LocalDb = {
    exec: async (sql) => {
      raw.exec(sql);
    },
    run: async (sql, params: SqlValue[] = []) => ({ changes: Number(raw.prepare(sql).run(...params).changes) }),
    all: async <T,>(sql: string, params: SqlValue[] = []) => raw.prepare(sql).all(...params) as T[],
    first: async <T,>(sql: string, params: SqlValue[] = []) => (raw.prepare(sql).get(...params) as T | undefined) ?? null,
    transaction: async (fn) => {
      raw.exec('BEGIN');
      try {
        await fn(db);
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
  await migrate(db);
  return db;
}
