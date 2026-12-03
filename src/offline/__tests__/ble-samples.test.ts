import { sensorSample } from '@/features/ble/samples';
import { enqueue, listOutbox } from '../outbox';
import { push } from '../push';
import { send } from '../remote';
import { memoryDb } from '../test-utils/memory-db';

const mockRpc = jest.fn();
jest.mock('@/lib/supabase', () => ({ requireSupabase: () => ({ rpc: mockRpc }) }));

it('retains live samples after a network failure and removes them only after the RPC accepts them', async () => {
  const db = await memoryDb();
  const sample = sensorSample({ serial: null, temperature: 28, humidity: 60, ammonia: 12,
    lightRawAdc: 100, fanOn: false, bulbOn: true }, 0);
  await enqueue(db, { clientId: 'c1', kind: 'ble_samples', entity: 'samples:d1',
    payload: { deviceId: 'd1', samples: [sample] }, base: null, queuedAt: new Date(0).toISOString() });
  mockRpc.mockResolvedValueOnce({ error: { message: 'Network request failed' }, status: 0 });
  await push(db, { send, now: 10_000, commandMaxAgeMs: 60_000 });
  expect(await listOutbox(db)).toHaveLength(1);
  mockRpc.mockResolvedValueOnce({ data: 1, error: null, status: 200 });
  await push(db, { send, now: 20_000, commandMaxAgeMs: 60_000 });
  expect(mockRpc).toHaveBeenLastCalledWith('ingest_ble_samples', { p_device_id: 'd1', p_samples: [sample] });
  expect(await listOutbox(db)).toEqual([]);
});
