import { DatabaseSync } from 'node:sqlite';

import { migrate, type LocalDb, type SqlValue } from '../db';

/**
 * A real in-memory SQLite (Node ≥ 22's built-in node:sqlite) behind the app's
 * LocalDb interface, with the same "writes take turns" rule as the phone
 * adapter (expo-db.native.ts), so misuse would hang a test instead of passing.
 */
export async function memoryDb(): Promise<LocalDb> {
  const raw = new DatabaseSync(':memory:');
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => undefined);
    return run;
  };

  const exec = async (sql: string) => {
    raw.exec(sql);
  };
  const run = async (sql: string, params: SqlValue[] = []) => ({
    changes: Number(raw.prepare(sql).run(...params).changes),
  });
  const all = async <T>(sql: string, params: SqlValue[] = []) => raw.prepare(sql).all(...params) as T[];
  const first = async <T>(sql: string, params: SqlValue[] = []) =>
    (raw.prepare(sql).get(...params) as T | undefined) ?? null;

  const tx: LocalDb = { exec, run, all, first, transaction: (fn) => fn(tx) };
  const db: LocalDb = {
    exec: (sql) => inTurn(() => exec(sql)),
    run: (sql, params) => inTurn(() => run(sql, params)),
    all,
    first,
    transaction: (fn) =>
      inTurn(async () => {
        raw.exec('BEGIN IMMEDIATE');
        try {
          await fn(tx);
          raw.exec('COMMIT');
        } catch (e) {
          raw.exec('ROLLBACK');
          throw e;
        }
      }),
  };
  await migrate(db);
  return db;
}
