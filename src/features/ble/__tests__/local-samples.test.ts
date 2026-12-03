import { saveLocalSample, transferLocalSamples } from '../local-samples';
import { sensorSample } from '../samples';
import type { Pairing } from '../pairings';

const mockStorage = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => mockStorage.get(key) ?? null,
    setItem: async (key: string, value: string) => { mockStorage.set(key, value); },
    removeItem: async (key: string) => { mockStorage.delete(key); },
    getAllKeys: async () => [...mockStorage.keys()],
  },
}));

const p: Pairing = { ownerId: 'u1', peripheralId: 'AA', deviceId: null, serial: null };
const sample = (i: number) => sensorSample({ serial: null, temperature: 28, humidity: 60,
  ammonia: 12, lightRawAdc: 2500, fanOn: true }, Date.UTC(2026, 10, 27) + i * 10_000);
beforeEach(() => mockStorage.clear());

it('durably saves concurrent samples and deduplicates retries', async () => {
  await Promise.all([saveLocalSample(p, sample(0)), saveLocalSample(p, sample(1))]);
  await saveLocalSample(p, sample(0));
  const ingest = jest.fn(async () => undefined);
  await transferLocalSamples(p, ingest);
  expect(ingest).toHaveBeenCalledWith([sample(0), sample(1)]);
  expect(mockStorage.size).toBe(0);
});

it('retains samples when queuing fails and can transfer them after registration', async () => {
  await saveLocalSample(p, sample(0));
  await expect(transferLocalSamples(p, async () => { throw new Error('offline'); })).rejects.toThrow('offline');
  expect(mockStorage.size).toBe(1);
  const ingest = jest.fn(async () => undefined);
  await transferLocalSamples({ ...p, deviceId: 'd1' }, ingest);
  expect(ingest).toHaveBeenCalledWith([sample(0)]);
  expect(mockStorage.size).toBe(0);
});

it('keeps other accounts and peripherals isolated and batches backlog uploads', async () => {
  for (let i = 0; i < 361; i++) await saveLocalSample(p, sample(i));
  await saveLocalSample({ ...p, ownerId: 'u2' }, sample(0));
  await saveLocalSample({ ...p, peripheralId: 'BB' }, sample(0));
  expect(mockStorage.size).toBe(4);
  const batches: number[] = [];
  await transferLocalSamples(p, async (records) => { batches.push(records.length); });
  expect(batches).toEqual([288, 72, 1]);
  expect(mockStorage.size).toBe(2);
});
