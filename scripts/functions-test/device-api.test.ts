import { call, fakeClient, hasEq, loadFunction, post, type Handler, type Query, type Result } from './harness';

const DEVICE = 'dev-1';
const KEY = 'correct-device-key';

const mockState = {
  service: fakeClient(() => undefined),
  device: { id: DEVICE, status: 'online', assigned_user_id: 'op-1' },
  answer: (_q: Query): Result | undefined => undefined,
};

jest.mock('../../supabase/functions/_shared/clients.ts', () => ({
  serviceClient: () => mockState.service.client,
  userClient: () => {
    throw new Error('device-api must not act as a user');
  },
}));

async function sha256(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

let handler: Handler;
let keyHash: string;
beforeAll(async () => {
  handler = loadFunction('../../supabase/functions/device-api/index.ts');
  keyHash = await sha256(KEY);
});

beforeEach(() => {
  mockState.device = { id: DEVICE, status: 'online', assigned_user_id: 'op-1' };
  mockState.answer = () => undefined;
  mockState.service = fakeClient((q) => {
    if (q.table === 'device_credentials') return { data: hasEq(q, 'device_id', DEVICE) ? { key_hash: keyHash } : null };
    if (q.table === 'devices' && q.op === 'select') return { data: mockState.device };
    return mockState.answer(q) ?? { data: [] };
  });
});

const creds = { 'x-device-id': DEVICE, 'x-device-key': KEY };
const send = (body: unknown, headers: Record<string, string> = creds) => call(handler, post(body, headers));
const writes = (table: string, op: string) => mockState.service.queries.filter((q) => q.table === table && q.op === op);

describe('device-api: device authentication', () => {
  it('requires the id and key headers', async () => {
    expect((await send({ action: 'poll_commands' }, {})).status).toBe(401);
  });

  it('refuses a wrong key or unknown device', async () => {
    expect((await send({ action: 'poll_commands' }, { ...creds, 'x-device-key': 'wrong' })).status).toBe(401);
    expect((await send({ action: 'poll_commands' }, { ...creds, 'x-device-id': 'dev-unknown' })).status).toBe(401);
  });

  it('accepts the right key', async () => {
    expect((await send({ action: 'poll_commands' })).status).toBe(200);
  });
});

describe('device-api: poll_commands', () => {
  it('is a heartbeat, expires overdue commands, and returns pending ones oldest first', async () => {
    mockState.answer = (q) =>
      q.table === 'actuator_commands' && q.op === 'select' ? { data: [{ id: 7, actuator_type: 'exhaust_fan', action: 'on' }] } : undefined;
    const res = await send({ action: 'poll_commands' });
    expect(res.body.commands).toEqual([{ id: 7, actuator_type: 'exhaust_fan', action: 'on' }]);
    const heartbeat = writes('devices', 'update')[0];
    expect(heartbeat.values).toMatchObject({ status: 'online' });
    const expire = writes('actuator_commands', 'update')[0];
    expect(expire.values).toMatchObject({ status: 'expired' });
    expect(hasEq(expire, 'device_id', DEVICE)).toBe(true);
  });

  it('a device coming back online closes the "disconnected" event and logs the reconnection', async () => {
    mockState.device = { ...mockState.device, status: 'offline' };
    mockState.answer = (q) => (q.table === 'device_events' && q.op === 'select' ? { data: [{ id: 3 }] } : undefined);
    await send({ action: 'poll_commands' });
    expect(writes('device_events', 'update')[0].values).toHaveProperty('ended_at');
    expect(writes('device_events', 'insert')[0].values).toMatchObject({ event_type: 'reconnected', device_id: DEVICE });
  });
});

describe('device-api: command_result', () => {
  it('only updates a pending command of THIS device', async () => {
    mockState.answer = (q) => (q.table === 'actuator_commands' && q.op === 'update' ? { data: { id: 9, status: 'executed' } } : undefined);
    const res = await send({ action: 'command_result', command_id: 9, status: 'executed' });
    expect(res.status).toBe(200);
    const upd = writes('actuator_commands', 'update')[0];
    expect(hasEq(upd, 'device_id', DEVICE) && hasEq(upd, 'status', 'pending') && hasEq(upd, 'id', 9)).toBe(true);
  });

  it('409 when the command already expired or was handled', async () => {
    mockState.answer = (q) => (q.table === 'actuator_commands' && q.op === 'update' ? { data: null } : undefined);
    expect((await send({ action: 'command_result', command_id: 9, status: 'executed' })).status).toBe(409);
  });

  it('refuses unknown statuses', async () => {
    expect((await send({ action: 'command_result', command_id: 9, status: 'done' })).status).toBe(400);
  });
});

describe('device-api: sync', () => {
  const reading = (recorded_at: string) => ({
    recorded_at,
    temperature: 30,
    humidity: 60,
    dht_status: 'valid',
    ammonia_ppm: 3,
    ammonia_status: 'valid',
  });

  it('stores readings (duplicates ignored) and logs a data gap longer than 12 minutes', async () => {
    mockState.answer = (q) => {
      if (q.table.endsWith('_readings') && q.op === 'upsert') return { data: [{ id: 1 }, { id: 2 }] };
      if (q.table === 'dht22_readings' && q.op === 'select') return { data: [] };
      return undefined;
    };
    const res = await send({ action: 'sync', readings: [reading('2026-10-08T06:30:00Z'), reading('2026-10-08T06:00:00Z')] });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ readings_inserted: 2, gaps: 1 });
    const dht = writes('dht22_readings', 'upsert')[0];
    expect(dht.calls.find(([m]) => m === 'upsert')![1][1]).toMatchObject({ onConflict: 'device_id,recorded_at', ignoreDuplicates: true });
    // Uploaded in time order, and below 5 ppm counts as below detection.
    expect((dht.values as { recorded_at: string }[]).map((r) => r.recorded_at)).toEqual(['2026-10-08T06:00:00Z', '2026-10-08T06:30:00Z']);
    expect((writes('ammonia_readings', 'upsert')[0].values as { below_detection: boolean }[])[0].below_detection).toBe(true);
    expect(writes('device_events', 'upsert')[0].values).toEqual([expect.objectContaining({ event_type: 'data_gap', details: 'No readings for 30 minutes' })]);
  });

  it('invalid sensor values are never stored', async () => {
    await send({ action: 'sync', readings: [{ ...reading('2026-10-08T06:00:00Z'), dht_status: 'invalid', temperature: 99 }] });
    expect((writes('dht22_readings', 'upsert')[0].values as { temperature: number | null }[])[0].temperature).toBeNull();
  });

  it('rejects bad timestamps and oversized batches', async () => {
    expect((await send({ action: 'sync', readings: [reading('yesterday')] })).status).toBe(400);
    const many = Array.from({ length: 501 }, (_, i) => reading(new Date(Date.UTC(2026, 9, 8) + i * 300_000).toISOString()));
    expect((await send({ action: 'sync', readings: many })).status).toBe(413);
  });

  it('alerts are linked to their reading and attributed to the assigned operator', async () => {
    mockState.answer = (q) => {
      if (q.table === 'dht22_readings' && q.op === 'select') return { data: [{ id: 41, recorded_at: '2026-10-08T06:00:00+00:00' }] };
      if (q.table === 'ammonia_readings' && q.op === 'select') return { data: [] };
      if (q.table === 'alerts' && q.op === 'upsert') return { data: [{ id: 1 }] };
      return undefined;
    };
    const res = await send({
      action: 'sync',
      alerts: [{ ref: 'a1', alert_type: 'health', parameter: 'temperature', risk_level: 'high', message: 'Too hot', recorded_at: '2026-10-08T06:00:00Z' }],
    });
    expect(res.body.alerts).toBe(1);
    expect((writes('alerts', 'upsert')[0].values as Record<string, unknown>[])[0]).toMatchObject({
      device_id: DEVICE,
      user_id: 'op-1',
      device_ref: 'a1',
      dht_reading_id: 41,
      ammonia_reading_id: null,
    });
  });
});

describe('device-api: config', () => {
  it('returns thresholds, settings and this device calibration', async () => {
    mockState.answer = (q) => (q.table === 'thresholds' ? { data: [{ parameter: 'ammonia' }] } : q.table === 'alert_settings' ? { data: { id: 1 } } : undefined);
    const res = await send({ action: 'config' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ thresholds: [{ parameter: 'ammonia' }], alert_settings: { id: 1 } });
    expect(typeof res.body.server_time).toBe('string');
  });
});
