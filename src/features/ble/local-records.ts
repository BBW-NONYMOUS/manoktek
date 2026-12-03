import AsyncStorage from '@react-native-async-storage/async-storage';

import { bin } from '@/offline/trends';
import type { ReadingRecord } from '@/shared/risk';

import type { Pairing } from './pairings';
import { mergeRollups, rollupRecords, ROLLUP_MS, type Rollup } from './trends';

const PREFIX = 'manoktek.ble-local.';
const ROLLUP_PREFIX = 'manoktek.ble-rollup.';
const DAY_MS = 24 * 60 * 60_000;
/**
 * 5-minute records kept on the phone (~4,000 records, well under Android's
 * 2 MB limit for one stored value). Older ones live on as 12-hour summaries.
 */
export const KEEP_RECORDS_MS = 14 * DAY_MS;
/** 12-hour summaries for Month and Year. */
export const KEEP_ROLLUPS_MS = 366 * DAY_MS;

const operations = new Map<string, Promise<unknown>>();
function key(p: Pairing) {
  if (!p.ownerId) throw new Error('Sign in before saving direct sensor readings.');
  return `${PREFIX}${p.ownerId}.${encodeURIComponent(p.peripheralId)}`;
}
const rollupKey = (k: string) => ROLLUP_PREFIX + k.slice(PREFIX.length);

/** Serialize storage and transfers so a newly completed window cannot be lost. */
function locked<T>(p: Pairing, work: (key: string) => Promise<T>): Promise<T> {
  const k = key(p);
  const next = (operations.get(k) ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => work(k));
  operations.set(k, next);
  void next
    .finally(() => {
      if (operations.get(k) === next) operations.delete(k);
    })
    .catch(() => undefined);
  return next;
}

async function readArray<T>(k: string): Promise<T[]> {
  const value = await AsyncStorage.getItem(k);
  if (!value) return [];
  const items: unknown = JSON.parse(value);
  if (!Array.isArray(items)) throw new Error('Saved sensor history could not be read.');
  return items as T[];
}

const read = (k: string) => readArray<ReadingRecord>(k);

export const loadLocalRecords = (p: Pairing) => locked(p, read);

/** 12-hour summaries of records older than KEEP_RECORDS_MS (Month and Year charts). */
export const loadLocalRollups = (p: Pairing) => locked(p, (k) => readArray<Rollup>(rollupKey(k)));

export const saveLocalRecords = (p: Pairing, records: ReadingRecord[], now = Date.now()) =>
  locked(p, async (k) => {
    const merged = new Map((await read(k)).map((r) => [r.recorded_at, r]));
    for (const record of records) merged.set(record.recorded_at, record);
    const all = [...merged.values()].sort((a, b) => a.recorded_at.localeCompare(b.recorded_at));
    // Cut on a summary boundary, so every summary is built from all of its records.
    const cutoff = bin(now - KEEP_RECORDS_MS, ROLLUP_MS);
    const kept = all.filter((r) => Date.parse(r.recorded_at) >= cutoff);
    if (kept.length < all.length) {
      const dropped = all.filter((r) => Date.parse(r.recorded_at) < cutoff);
      const oldest = now - KEEP_ROLLUPS_MS;
      const rollups = mergeRollups(await readArray<Rollup>(rollupKey(k)), rollupRecords(dropped)).filter(
        (r) => Date.parse(r.bucket_start) >= oldest,
      );
      await AsyncStorage.setItem(rollupKey(k), JSON.stringify(rollups));
    }
    await AsyncStorage.setItem(k, JSON.stringify(kept));
    return kept;
  });

/** Remove history only after it is durably accepted into the normal offline outbox. */
export const transferLocalRecords = (p: Pairing, ingest: (records: ReadingRecord[]) => Promise<void>) =>
  locked(p, async (k) => {
    const records = await read(k);
    for (let i = 0; i < records.length; i += 288) await ingest(records.slice(i, i + 288));
    await AsyncStorage.multiRemove([k, rollupKey(k)]);
  });
