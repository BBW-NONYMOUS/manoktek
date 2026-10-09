import { deleteRecords, getMeta, putRecords, replaceTable, setMeta, toTs, type LocalDb, type LocalRecord } from './db';
import { CURSOR_OVERLAP_MS, KEEP_MS, PAGE_SIZE, TABLES, timeOf, type TableSpec } from './tables';

type Row = Record<string, unknown>;

export interface PageRequest {
  userId: string;
  /** incremental: rows whose cursor column is >= this (null = first download) */
  since: string | null;
  /** incremental: rows whose time column is >= this */
  windowStart: string;
  offset: number;
  limit: number;
}

/** One page of a table from Supabase (RLS limits it to what this user may see). */
export type FetchPage = (spec: TableSpec, req: PageRequest) => Promise<Row[]>;

export function toRecord(spec: TableSpec, row: Row): LocalRecord {
  return { id: spec.idOf(row), device_id: spec.deviceOf(row), ts: toTs(timeOf(spec, row)), data: row };
}

const cursorKey = (tbl: string) => `cursor:${tbl}`;

async function fetchAll(
  fetchPage: FetchPage,
  spec: TableSpec,
  base: Omit<PageRequest, 'offset' | 'limit'>,
): Promise<Row[]> {
  const rows: Row[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await fetchPage(spec, { ...base, offset, limit: PAGE_SIZE });
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

export interface PullResult {
  /** Local tables whose contents changed */
  changed: Set<string>;
  /** First download error (other tables were still saved); null = complete */
  error: unknown;
}

/**
 * Download what changed since the last pull into SQLite and drop rows older
 * than the window. Tables that downloaded fine are saved even if another one
 * failed; the failed table's cursor is not advanced, so nothing is skipped.
 */
export async function pull(
  db: LocalDb,
  fetchPage: FetchPage,
  opts: { userId: string; now: number },
): Promise<PullResult> {
  const changed = new Set<string>();
  const windowStart = new Date(opts.now - KEEP_MS).toISOString();

  const downloads = await Promise.allSettled(
    TABLES.map(async (spec) => {
      let since: string | null = null;
      if (spec.kind === 'incremental') {
        const cursor = await getMeta(db, cursorKey(spec.tbl));
        since = cursor ? new Date(Date.parse(cursor) - CURSOR_OVERLAP_MS).toISOString() : null;
      }
      return { spec, rows: await fetchAll(fetchPage, spec, { userId: opts.userId, since, windowStart }) };
    }),
  );

  let firstError: unknown = null;
  for (const result of downloads) {
    if (result.status === 'rejected') {
      firstError ??= result.reason;
      continue;
    }
    const { spec, rows } = result.value;
    const records = rows.map((r) => toRecord(spec, r));
    if (spec.kind === 'snapshot') {
      let tableChanged = false;
      await db.transaction(async (tx) => {
        tableChanged = await replaceTable(tx, spec.tbl, records);
      });
      if (tableChanged) changed.add(spec.tbl);
      continue;
    }
    let maxCursor: string | null = await getMeta(db, cursorKey(spec.tbl));
    for (const r of rows) {
      const c = r[spec.cursor];
      if (typeof c === 'string' && (!maxCursor || Date.parse(c) > Date.parse(maxCursor))) maxCursor = c;
    }
    let n = 0;
    await db.transaction(async (tx) => {
      n = await putRecords(tx, spec.tbl, records);
      if (maxCursor) await setMeta(tx, cursorKey(spec.tbl), maxCursor);
    });
    if (n > 0) changed.add(spec.tbl);
  }

  // Prune (rows the phone queued itself are kept until their upload settles).
  for (const spec of TABLES) {
    if (spec.kind !== 'incremental') continue;
    const n = await deleteRecords(db, spec.tbl, "ts < ? AND id NOT LIKE 'local:%'", [windowStart]);
    if (n > 0) changed.add(spec.tbl);
  }

  if (!firstError) await setMeta(db, 'last_pull_at', new Date(opts.now).toISOString());
  return { changed, error: firstError };
}
