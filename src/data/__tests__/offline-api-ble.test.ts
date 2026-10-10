import { onlineManager } from '@tanstack/react-query';

import { listRecords } from '@/offline/db';
import { SyncEngine } from '@/offline/engine';
import { listOutbox } from '@/offline/outbox';
import type { SendFn } from '@/offline/push';
import { memoryDb } from '@/offline/test-utils/memory-db';
import type { ReadingRecord } from '@/shared/risk';

import { offlineApi } from '../offline-api';

let mockEngine: SyncEngine;
const mockSend = jest.fn<ReturnType<SendFn>, Parameters<SendFn>>();
const mockHeartbeat = jest.fn(async (_deviceId: string) => undefined);

jest.mock('@/offline', () => ({
  get syncEngine() {
    return mockEngine;
  },
  offlineSupported: true,
}));
jest.mock('../supabase-api', () => ({
  supabaseApi: { bleHeartbeat: (id: string) => mockHeartbeat(id), getSession: async () => ({ userId: 'u1' }) },
}));

const RECORD: ReadingRecord = {
  recorded_at: '2026-10-10T06:05:00.000Z',
  temperature: 28.4,
  humidity: 61.2,
  dht_status: 'valid',
  dht_valid_samples: 30,
  ammonia_ppm: 12.3,
  below_detection: false,
  ammonia_status: 'valid',
  ammonia_valid_samples: 29,
};

beforeEach(async () => {
  const db = await memoryDb();
  mockSend.mockReset();
  mockHeartbeat.mockClear();
  mockEngine = new SyncEngine({
    openDb: async () => db,
    fetchPage: async () => [],
    send: mockSend,
    isOnline: () => true,
  });
  await mockEngine.start('u1');
  await mockEngine.whenReady();
  onlineManager.setOnline(true);
});

describe('offlineApi.ingestBleReadings', () => {
  it('a refused upload while online stays in Sync issues instead of being dropped', async () => {
    mockSend.mockResolvedValue({ kind: 'failed', error: 'No access to this sensor node', code: '42501' });
    await offlineApi.ingestBleReadings('d1', [RECORD]);
    const issues = await mockEngine.issues();
    expect(issues).toHaveLength(1);
    expect(issues[0].kind).toBe('ble_readings');
  });

  it('an accepted upload is sent at once and leaves nothing queued', async () => {
    mockSend.mockResolvedValue({ kind: 'ok', value: 2 });
    await offlineApi.ingestBleReadings('d1', [RECORD]);
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(await listOutbox(await mockEngine.db())).toEqual([]);
  });

  it('offline, the records are kept and shown locally', async () => {
    onlineManager.setOnline(false);
    await offlineApi.ingestBleReadings('d1', [RECORD]);
    expect(mockSend).not.toHaveBeenCalled();
    expect(await listRecords(await mockEngine.db(), 'dht22_readings', { deviceIds: ['d1'] })).toHaveLength(1);
  });
});

describe('offlineApi.bleHeartbeat', () => {
  it('reaches the server when online', async () => {
    await offlineApi.bleHeartbeat('d1');
    expect(mockHeartbeat).toHaveBeenCalledWith('d1');
  });

  it('is skipped offline (a late heartbeat would be wrong)', async () => {
    onlineManager.setOnline(false);
    await offlineApi.bleHeartbeat('d1');
    expect(mockHeartbeat).not.toHaveBeenCalled();
  });
});
