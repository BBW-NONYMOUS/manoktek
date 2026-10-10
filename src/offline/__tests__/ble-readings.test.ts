import type { ReadingRecord } from '@/shared/risk';

import { getRecord, listRecords, putRecords, type LocalDb } from '../db';
import { applyLocal, reapplyPending } from '../ops';
import { enqueue, getOutboxRow, listOutbox, type OutboxRow } from '../outbox';
import { toRecord } from '../pull';
import { push, type SendResult } from '../push';
import { tableSpec } from '../tables';
import { memoryDb } from '../test-utils/memory-db';

const NOW = Date.parse('2026-10-10T06:10:00Z');

const record = (recordedAt: string, over: Partial<ReadingRecord> = {}): ReadingRecord => ({
  recorded_at: recordedAt,
  temperature: 28.4,
  humidity: 61.2,
  dht_status: 'valid',
  dht_valid_samples: 30,
  ammonia_ppm: 12.3,
  below_detection: false,
  ammonia_status: 'valid',
  ammonia_valid_samples: 29,
  ...over,
});

const RECORDS = [record('2026-10-10T06:00:00.000Z'), record('2026-10-10T06:05:00.000Z', { temperature: 29 })];

async function queueReadings(db: LocalDb, records = RECORDS): Promise<OutboxRow> {
  await enqueue(db, {
    clientId: 'c1',
    kind: 'ble_readings',
    entity: 'ble:d1',
    payload: { deviceId: 'd1', records },
    base: null,
    queuedAt: new Date(NOW).toISOString(),
  });
  const row = (await getOutboxRow(db, 'c1'))!;
  await applyLocal(db, row);
  return row;
}

const pushWith = (db: LocalDb, answer: SendResult) =>
  push(db, { send: async () => answer, now: NOW, commandMaxAgeMs: 10 * 60_000 });

type Reading = {
  device_id: string;
  temperature?: number;
  ammonia_ppm?: number;
  recorded_at: string;
  validation_status: string;
};

describe('Bluetooth readings in the offline queue', () => {
  let db: LocalDb;
  beforeEach(async () => {
    db = await memoryDb();
  });

  it('queuing shows the records locally at once', async () => {
    await queueReadings(db);
    const dht = await listRecords<Reading>(db, 'dht22_readings', { deviceIds: ['d1'], order: 'asc' });
    expect(dht.map((r) => [r.recorded_at, r.temperature, r.validation_status])).toEqual([
      ['2026-10-10T06:00:00.000Z', 28.4, 'valid'],
      ['2026-10-10T06:05:00.000Z', 29, 'valid'],
    ]);
    const nh3 = await listRecords<Reading>(db, 'ammonia_readings', { deviceIds: ['d1'] });
    expect(nh3.map((r) => r.ammonia_ppm)).toEqual([12.3, 12.3]);
  });

  it('a successful send removes the placeholders', async () => {
    await queueReadings(db);
    await pushWith(db, { kind: 'ok', value: 4 });
    expect(await listRecords(db, 'dht22_readings')).toEqual([]);
    expect(await listRecords(db, 'ammonia_readings')).toEqual([]);
    expect(await listOutbox(db)).toEqual([]);
  });

  it('placeholders return after reapplyPending', async () => {
    await queueReadings(db);
    await reapplyPending(db, await listOutbox(db, 'pending'));
    expect(await listRecords(db, 'dht22_readings')).toHaveLength(2);
    expect(await listRecords(db, 'ammonia_readings')).toHaveLength(2);
  });

  it('a refused upload stays in Sync issues', async () => {
    await queueReadings(db);
    await pushWith(db, { kind: 'failed', error: 'No access to this sensor node', code: '42501' });
    const [row] = await listOutbox(db);
    expect(row.status).toBe('failed');
  });

  it('invalid DHT records are shown without values', async () => {
    await queueReadings(db, [
      record('2026-10-10T06:00:00.000Z', { dht_status: 'invalid', temperature: null, humidity: null }),
    ]);
    const [dht] = await listRecords<Reading>(db, 'dht22_readings');
    expect(dht.temperature).toBeNull();
    expect(dht.validation_status).toBe('invalid');
  });

  describe('dashboard values (latest_node_status) while offline', () => {
    const node = (over: Record<string, unknown> = {}) => ({
      device_id: 'd1',
      device_name: 'node-1',
      house_id: 'h1',
      house_name: 'Bahay 1',
      node_location: 'center',
      status: 'offline',
      last_seen: null,
      assigned_user_id: 'u1',
      temperature: 25,
      humidity: 70,
      dht_recorded_at: '2026-10-10T05:00:00+00:00',
      ammonia_ppm: 8,
      ammonia_below_detection: false,
      ammonia_recorded_at: '2026-10-10T05:00:00+00:00',
      dht_latest_status: 'valid',
      ammonia_latest_status: 'valid',
      last_event_type: null,
      last_event_at: null,
      ...over,
    });
    const seed = (row: Record<string, unknown>) =>
      putRecords(db, 'latest_node_status', [toRecord(tableSpec('latest_node_status'), row)]);
    type Node = ReturnType<typeof node>;

    it('show the newest queued Bluetooth reading', async () => {
      await seed(node());
      await queueReadings(db);
      const n = (await getRecord<Node>(db, 'latest_node_status', 'd1'))!;
      expect(n).toMatchObject({
        temperature: 29,
        humidity: 61.2,
        dht_recorded_at: '2026-10-10T06:05:00.000Z',
        ammonia_ppm: 12.3,
        ammonia_recorded_at: '2026-10-10T06:05:00.000Z',
        dht_latest_status: 'valid',
      });
    });

    it('keep a newer server value', async () => {
      await seed(node({ temperature: 31, dht_recorded_at: '2026-10-10T07:00:00+00:00' }));
      await queueReadings(db);
      const n = (await getRecord<Node>(db, 'latest_node_status', 'd1'))!;
      expect(n.temperature).toBe(31);
    });

    it('keep the last valid value when the new record is invalid, but report the status', async () => {
      await seed(node());
      await queueReadings(db, [
        record('2026-10-10T06:00:00.000Z', { dht_status: 'invalid', temperature: null, humidity: null }),
      ]);
      const n = (await getRecord<Node>(db, 'latest_node_status', 'd1'))!;
      expect(n).toMatchObject({ temperature: 25, dht_latest_status: 'invalid' });
    });

    it('come back after a download replaced them (reapplyPending)', async () => {
      await seed(node());
      await queueReadings(db);
      await seed(node());
      await reapplyPending(db, await listOutbox(db, 'pending'));
      expect((await getRecord<Node>(db, 'latest_node_status', 'd1'))!.temperature).toBe(29);
    });
  });
});
