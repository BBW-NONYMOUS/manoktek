import * as SQLite from 'expo-sqlite';

import { migrate, type LocalDb, type SqlValue } from './db';

type Executor = Pick<SQLite.SQLiteDatabase, 'execAsync' | 'runAsync' | 'getAllAsync' | 'getFirstAsync'>;

function wrap(db: SQLite.SQLiteDatabase, ex: Executor = db): LocalDb {
  return {
    exec: (sql) => ex.execAsync(sql),
    run: async (sql, params: SqlValue[] = []) => {
      const res = await ex.runAsync(sql, params);
      return { changes: res.changes };
    },
    all: (sql, params: SqlValue[] = []) => ex.getAllAsync(sql, params),
    first: (sql, params: SqlValue[] = []) => ex.getFirstAsync(sql, params),
    // Exclusive: only the queries made through `tx` run inside the transaction,
    // so screens reading at the same time are not pulled into it.
    transaction: (fn) => db.withExclusiveTransactionAsync((txn) => fn(wrap(db, txn))),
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
