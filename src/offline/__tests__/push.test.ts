import { getRecord, listRecords, putRecords, type LocalDb } from '../db';
import { applyLocal, currentVersion } from '../ops';
import { enqueue, getOutboxRow, listOutbox, type NewOp, type OpKind, type OpPayloads, type OutboxRow } from '../outbox';
import { EXPIRED_CODE, push, type SendFn, type SendResult } from '../push';
import { memoryDb } from '../test-utils/memory-db';

const NOW = Date.parse('2026-10-08T06:00:00Z');
const MIN = 60_000;
let seq = 0;

async function queue<K extends OpKind>(
  db: LocalDb,
  kind: K,
  entity: string,
  payload: OpPayloads[K],
  queuedAt = NOW,
): Promise<OutboxRow> {
  const clientId = `c${++seq}`;
  const op: NewOp<K> = {
    clientId,
    kind,
    entity,
    payload,
    base: await currentVersion(db, kind, payload),
    queuedAt: new Date(queuedAt).toISOString(),
  };
  await enqueue(db, op);
  const row = (await getOutboxRow(db, clientId))!;
  await applyLocal(db, row);
  return row;
}

const sendWith = (answers: (row: OutboxRow) => SendResult): SendFn & { calls: OutboxRow[] } => {
  const calls: OutboxRow[] = [];
  const fn = (async (row: OutboxRow) => {
    calls.push(row);
    return answers(row);
  }) as SendFn & { calls: OutboxRow[] };
  fn.calls = calls;
  return fn;
};

const house = (over: Record<string, unknown> = {}) => ({
  id: 'h1',
  name: 'Bahay 1',
  classification: 'small',
  length_m: 10,
  width_m: 5,
  floor_area_m2: 50,
  chick_count: 800,
  location: null,
  created_at: '2026-10-01T00:00:00+00:00',
  updated_at: '2026-10-01T00:00:00+00:00',
  ...over,
});

describe('push', () => {
  let db: LocalDb;
  beforeEach(async () => {
    db = await memoryDb();
    await putRecords(db, 'alert_settings', [
      { id: '1', device_id: null, ts: null, data: { id: 1, offline_command_max_minutes: 10 } },
    ]);
    await putRecords(db, 'poultry_houses', [{ id: 'h1', device_id: null, ts: null, data: house() }]);
  });

  it('sends oldest first and removes what the server accepted', async () => {
    await queue(db, 'ack_alert', 'alert:1', { id: 1, userId: 'u1' });
    await queue(db, 'ack_alert', 'alert:2', { id: 2, userId: 'u1' });
    const send = sendWith(() => ({ kind: 'ok', value: null }));

    const report = await push(db, { send, now: NOW, commandMaxAgeMs: 10 * MIN });

    expect(send.calls.map((r) => (r.payload as { id: number }).id)).toEqual([1, 2]);
    expect(report.sent.size).toBe(2);
    expect(await listOutbox(db)).toEqual([]);
  });

  it('sends a waiting user change before a backlog of live sensor samples', async () => {
    await queue(db, 'ble_samples', 'samples:d1', { deviceId: 'd1', samples: [] });
    await queue(db, 'ble_samples', 'samples:d1', { deviceId: 'd1', samples: [] });
    await queue(db, 'ack_alert', 'alert:1', { id: 1, userId: 'u1' });
    const send = sendWith(() => ({ kind: 'ok', value: null }));

    await push(db, { send, now: NOW, commandMaxAgeMs: 10 * MIN });

    expect(send.calls.map((r) => r.kind)).toEqual(['ack_alert', 'ble_samples', 'ble_samples']);
    expect(await listOutbox(db)).toEqual([]);
  });

  it('stops at a connection problem so later changes keep their order', async () => {
    await queue(db, 'ack_alert', 'alert:1', { id: 1, userId: 'u1' });
    await queue(db, 'ack_alert', 'alert:2', { id: 2, userId: 'u1' });
    const send = sendWith(() => ({ kind: 'retry', error: 'Network request failed' }));

    const report = await push(db, { send, now: NOW, commandMaxAgeMs: 10 * MIN });

    expect(send.calls).toHaveLength(1);
    expect(report.blocked).toBe(true);
    const [first, second] = await listOutbox(db);
    expect(first.attempts).toBe(1);
    expect(first.next_attempt_at).toBe(NOW + 1000);
    expect(second.attempts).toBe(0);

    // Still backing off: nothing is sent.
    const again = sendWith(() => ({ kind: 'ok', value: null }));
    await push(db, { send: again, now: NOW + 500, commandMaxAgeMs: 10 * MIN });
    expect(again.calls).toHaveLength(0);
  });

  it('a refused change does not block the rest, and its command placeholder disappears', async () => {
    const cmd = await queue(db, 'send_command', 'command:d1:exhaust_fan', {
      deviceId: 'd1',
      actuator: 'exhaust_fan',
      action: 'on',
      userId: 'u1',
    });
    await queue(db, 'ack_alert', 'alert:1', { id: 1, userId: 'u1' });
    expect(await getRecord(db, 'actuator_commands', `local:${cmd.client_id}`)).not.toBeNull();

    const send = sendWith((row) =>
      row.kind === 'send_command'
        ? { kind: 'failed', error: 'This sensor node is offline.', code: 'P0001' }
        : { kind: 'ok', value: null },
    );
    await push(db, { send, now: NOW, commandMaxAgeMs: 10 * MIN });

    expect(send.calls).toHaveLength(2);
    const rows = await listOutbox(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'send_command', status: 'failed', error: 'This sensor node is offline.' });
    expect(await getRecord(db, 'actuator_commands', `local:${cmd.client_id}`)).toBeNull();
  });

  it('drops fan/lamp commands that waited longer than the limit, without sending them', async () => {
    await queue(
      db,
      'send_command',
      'command:d1:heat_lamp',
      { deviceId: 'd1', actuator: 'heat_lamp', action: 'on', userId: 'u1' },
      NOW - 11 * MIN,
    );
    const send = sendWith(() => ({ kind: 'ok', value: null }));

    await push(db, { send, now: NOW, commandMaxAgeMs: 10 * MIN });

    expect(send.calls).toHaveLength(0);
    const [row] = await listOutbox(db);
    expect(row).toMatchObject({ status: 'failed', error_code: EXPIRED_CODE });
  });

  it('records a conflict with the server copy', async () => {
    await queue(db, 'save_house', 'house:h1', { id: 'h1', isNew: false, fields: { name: 'Mine' } });
    const theirs = house({ name: 'Theirs', updated_at: '2026-10-08T05:00:00+00:00' });
    const send = sendWith(() => ({ kind: 'conflict', server: theirs }));

    await push(db, { send, now: NOW, commandMaxAgeMs: 10 * MIN });

    const [row] = await listOutbox(db);
    expect(row.status).toBe('conflict');
    expect(row.server).toEqual(theirs);
    expect(row.base).toBe('2026-10-01T00:00:00+00:00');
  });

  it('a second offline edit of the same house builds on the first one once it is accepted', async () => {
    await queue(db, 'save_house', 'house:h1', { id: 'h1', isNew: false, fields: { name: 'First' } });
    await queue(db, 'save_house', 'house:h1', { id: 'h1', isNew: false, fields: { chick_count: 900 } });
    const v2 = '2026-10-08T05:59:00+00:00';
    const send = sendWith((row) =>
      row.base === '2026-10-01T00:00:00+00:00' && (row.payload as { fields: { name?: string } }).fields.name === 'First'
        ? { kind: 'ok', value: house({ name: 'First', updated_at: v2 }) }
        : { kind: 'ok', value: house({ name: 'First', chick_count: 900, updated_at: '2026-10-08T06:00:00+00:00' }) },
    );

    await push(db, { send, now: NOW, commandMaxAgeMs: 10 * MIN });

    expect(send.calls[1].base).toBe(v2);
    const stored = await getRecord<Record<string, unknown>>(db, 'poultry_houses', 'h1');
    expect(stored).toMatchObject({ name: 'First', chick_count: 900 });
  });

  it('an offline house edit shows immediately, with the floor area recomputed', async () => {
    await queue(db, 'save_house', 'house:h1', { id: 'h1', isNew: false, fields: { length_m: 12, width_m: 5 } });
    const [h] = await listRecords<Record<string, unknown>>(db, 'poultry_houses');
    expect(h).toMatchObject({ length_m: 12, floor_area_m2: 60, updated_at: '2026-10-01T00:00:00+00:00' });
  });
});
