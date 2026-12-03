import {
  KEEP_RECORDS_MS,
  loadLocalRecords,
  loadLocalRollups,
  saveLocalRecords,
  transferLocalRecords,
} from '../local-records';
import type { Pairing } from '../pairings';
import type { ReadingRecord } from '@/shared/risk';

const mockStorage = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => mockStorage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      mockStorage.set(key, value);
    },
    removeItem: async (key: string) => {
      mockStorage.delete(key);
    },
    getAllKeys: async () => [...mockStorage.keys()],
    multiRemove: async (keys: string[]) => {
      for (const key of keys) mockStorage.delete(key);
    },
  },
}));

// The records below are from 19 Oct 2026; pin the clock so none of them is old enough to be summarized.
const NOW = Date.UTC(2026, 9, 20, 12);
jest.spyOn(Date, 'now').mockReturnValue(NOW);

const pairing: Pairing = { deviceId: null, peripheralId: 'AA:BB', serial: null, ownerId: 'u1' };
const record = (minute: number): ReadingRecord => ({
  recorded_at: new Date(Date.UTC(2026, 9, 19, 0, minute)).toISOString(),
  temperature: 30,
  humidity: 60,
  dht_status: 'valid',
  dht_valid_samples: 30,
  ammonia_ppm: null,
  below_detection: false,
  ammonia_status: 'invalid',
  ammonia_valid_samples: 0,
});

it('preserves existing unsynced history even without a test-cleanup marker', async () => {
  mockStorage.set('manoktek.ble-local.u1.AA%3ABB', JSON.stringify([record(0)]));
  mockStorage.set('manoktek.ble-local.u2.CC%3ADD', JSON.stringify([record(0)]));
  mockStorage.set('manoktek.preferences', '{}');
  expect(await loadLocalRecords(pairing)).toEqual([record(0)]);
  expect(mockStorage.has('manoktek.ble-local.u2.CC%3ADD')).toBe(true);
  expect(mockStorage.has('manoktek.preferences')).toBe(true);

  await saveLocalRecords(pairing, [record(5)]);
  expect(await loadLocalRecords(pairing)).toEqual([record(0), record(5)]);
});

beforeEach(() => mockStorage.clear());

it('persists simultaneous windows and deduplicates their timestamps', async () => {
  await Promise.all([saveLocalRecords(pairing, [record(5)]), saveLocalRecords(pairing, [record(10)])]);
  await saveLocalRecords(pairing, [record(5)]);
  expect(await loadLocalRecords(pairing)).toEqual([record(5), record(10)]);
});

it('keeps users and hardware history separate', async () => {
  await saveLocalRecords(pairing, [record(5)]);
  expect(await loadLocalRecords({ ...pairing, ownerId: 'u2' })).toEqual([]);
  expect(await loadLocalRecords({ ...pairing, peripheralId: 'CC:DD' })).toEqual([]);
});

it('keeps records when the offline outbox refuses the transfer', async () => {
  await saveLocalRecords(pairing, [record(5)]);
  await expect(
    transferLocalRecords(pairing, async () => {
      throw new Error('disk full');
    }),
  ).rejects.toThrow('disk full');
  expect(await loadLocalRecords(pairing)).toEqual([record(5)]);
});

it('transfers in server-sized batches and only clears successfully queued records', async () => {
  await saveLocalRecords(
    pairing,
    Array.from({ length: 300 }, (_, i) => record(i * 5)),
  );
  const ingest = jest.fn(async (_records: ReadingRecord[]) => undefined);
  await transferLocalRecords(pairing, ingest);
  expect(ingest.mock.calls.map(([records]) => records.length)).toEqual([288, 12]);
  expect(await loadLocalRecords(pairing)).toEqual([]);
});

it('summarizes records older than two weeks into 12-hour buckets and keeps the rest', async () => {
  const at = (iso: string, temperature: number): ReadingRecord => ({ ...record(0), recorded_at: iso, temperature });
  const old = [at('2026-09-01T00:05:00Z', 30), at('2026-09-01T00:10:00Z', 34)];
  const recent = at(new Date(NOW - 60_000).toISOString(), 31);
  expect(await saveLocalRecords(pairing, [...old, recent], NOW)).toEqual([recent]);
  expect(await loadLocalRecords(pairing)).toEqual([recent]);
  // 1 Sep 00:05 UTC is 08:05 Manila: the bucket starting at Manila midnight (31 Aug 16:00 UTC).
  expect(await loadLocalRollups(pairing)).toEqual([
    {
      bucket_start: '2026-08-31T16:00:00.000Z',
      temperature: { n: 2, sum: 64, min: 30, max: 34 },
      humidity: { n: 2, sum: 120, min: 60, max: 60 },
    },
  ]);

  // A later save keeps the earlier summaries and adds the newly expired records.
  const later = NOW + KEEP_RECORDS_MS + 12 * 60 * 60_000;
  await saveLocalRecords(pairing, [at(new Date(later).toISOString(), 29)], later);
  const rollups = await loadLocalRollups(pairing);
  expect(rollups[0].bucket_start).toBe('2026-08-31T16:00:00.000Z');
  expect(rollups.at(-1)?.temperature).toEqual({ n: 1, sum: 31, min: 31, max: 31 });

  await transferLocalRecords(pairing, async () => undefined);
  expect(await loadLocalRollups(pairing)).toEqual([]);
});
