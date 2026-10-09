import * as SQLite from 'expo-sqlite';

import { migrate, type LocalDb, type SqlValue } from './db';

/**
 * One connection; every write and transaction takes turns through a queue.
 * (expo-sqlite's exclusive transactions use a second connection, and any other
 * write made meanwhile fails with "database is locked" — e.g. tapping
 * "acknowledge" while a download is being saved.) Reads never wait.
 */
function wrap(db: SQLite.SQLiteDatabase): LocalDb {
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => undefined);
    return run;
  };

  const run = async (sql: string, params: SqlValue[] = []) => ({ changes: (await db.runAsync(sql, params)).changes });
  const all = <T>(sql: string, params: SqlValue[] = []) => db.getAllAsync<T>(sql, params);
  const first = <T>(sql: string, params: SqlValue[] = []) => db.getFirstAsync<T>(sql, params);

  // Inside a transaction: already holding the turn, so run directly.
  const tx: LocalDb = {
    exec: (sql) => db.execAsync(sql),
    run,
    all,
    first,
    transaction: (fn) => fn(tx),
  };

  return {
    exec: (sql) => inTurn(() => db.execAsync(sql)),
    run: (sql, params) => inTurn(() => run(sql, params)),
    all,
    first,
    transaction: (fn) =>
      inTurn(async () => {
        await db.execAsync('BEGIN IMMEDIATE');
        try {
          await fn(tx);
          await db.execAsync('COMMIT');
        } catch (e) {
          try {
            await db.execAsync('ROLLBACK');
          } catch {
            // SQLite may already have rolled back; keep the original error.
          }
          throw e;
        }
      }),
  };
}

let opening: Promise<LocalDb> | null = null;

/** The phone's local database (opened and migrated once). */
export function openLocalDb(): Promise<LocalDb> {
  opening ??= (async () => {
    const db = await SQLite.openDatabaseAsync('manoktek.db');
    await db.execAsync('PRAGMA journal_mode = WAL;');
    const local = wrap(db);
    await migrate(local);
    return local;
  })().catch((e) => {
    opening = null;
    throw e;
  });
  return opening;
}

export const offlineSupported = true;
