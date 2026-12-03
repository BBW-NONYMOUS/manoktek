import { getMeta, getRecord, putRecords, setMeta, type LocalDb } from '../db';
import { SyncEngine } from '../engine';
import { isRetryable } from '../errors';
import { alreadyApplied, applyLocal } from '../ops';
import { enqueue, getOutboxRow, listOutbox } from '../outbox';
import type { FetchPage } from '../pull';
import type { SendFn } from '../push';
import { useSyncStatus } from '../status';
import { memoryDb } from '../test-utils/memory-db';

const emptyServer: FetchPage = async () => [];

function engine(db: LocalDb, opts: { send?: SendFn; fetchPage?: FetchPage; online?: boolean } = {}) {
  return new SyncEngine({
    openDb: async () => db,
    fetchPage: opts.fetchPage ?? emptyServer,
    send: opts.send ?? (async () => ({ kind: 'ok', value: null })),
    isOnline: () => opts.online ?? true,
  });
}

async function queueAck(db: LocalDb, clientId: string, id: number) {
  await enqueue(db, {
    clientId,
    kind: 'ack_alert',
    entity: `alert:${id}`,
    payload: { id, userId: 'u1' },
    base: null,
    queuedAt: new Date().toISOString(),
  });
  await applyLocal(db, (await getOutboxRow(db, clientId))!);
}

describe('SyncEngine', () => {
  let db: LocalDb;
  beforeEach(async () => {
    db = await memoryDb();
  });

  it('live uploads drain the outbox without repeatedly downloading history', async () => {
    const fetchPage = jest.fn(emptyServer);
    const e = engine(db, { fetchPage });
    await e.start('u1');
    await e.whenReady();
    fetchPage.mockClear();
    await queueAck(db, 'live-upload', 1);
    await e.upload();
    expect(await listOutbox(db)).toEqual([]);
    expect(fetchPage).not.toHaveBeenCalled();
    expect(useSyncStatus.getState().pending).toBe(0);
  });

  it("erases another account's local data when a different user signs in", async () => {
    await setMeta(db, 'owner', 'someone-else');
    await putRecords(db, 'poultry_houses', [{ id: 'h1', device_id: null, ts: null, data: { id: 'h1' } }]);

    const e = engine(db);
    await e.start('u1');
    await e.whenReady();

    expect(await getRecord(db, 'poultry_houses', 'h1')).toBeNull();
    expect(await getMeta(db, 'owner')).toBe('u1');
  });

  it('a screen asking for data during sign-in waits for the first download', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fetchPage: FetchPage = async (spec) => {
      await gate;
      return spec.tbl === 'poultry_houses' ? [{ id: 'h1', name: 'Bahay 1' }] : [];
    };
    const e = engine(db, { fetchPage });
    void e.start('u1'); // not awaited, like useOfflineSync
    const ready = e.whenReady().then(() => getRecord(db, 'poultry_houses', 'h1'));
    release();
    expect(await ready).toEqual({ id: 'h1', name: 'Bahay 1' });
  });

  it('a failed start can be retried', async () => {
    let attempts = 0;
    const e = new SyncEngine({
      openDb: async () => {
        if (++attempts === 1) throw new Error('disk full');
        return db;
      },
      fetchPage: emptyServer,
      send: async () => ({ kind: 'ok', value: null }),
      isOnline: () => true,
    });
    await expect(e.start('u1')).rejects.toThrow('disk full');
    await expect(e.start('u1')).resolves.toBeUndefined();
    expect(e.currentUser).toBe('u1');
  });

  it('offline: changes stay queued and the counter shows them', async () => {
    const e = engine(db, { online: false });
    await e.start('u1');
    await queueAck(db, 'c1', 1);
    await e.sync();
    await e.refreshStatus();

    expect(await listOutbox(db)).toHaveLength(1);
    expect(useSyncStatus.getState().pending).toBe(1);
  });

  it('online: queued changes are sent, then data is downloaded and screens are told', async () => {
    const fetchPage: FetchPage = async (spec) => (spec.tbl === 'poultry_houses' ? [{ id: 'h1', name: 'Bahay 1' }] : []);
    const e = engine(db, { fetchPage });
    const changes: Set<string>[] = [];
    e.onChange((t) => changes.push(t));
    await e.start('u1');
    await queueAck(db, 'c1', 1);
    await e.sync();

    expect(await listOutbox(db)).toHaveLength(0);
    expect(changes.some((c) => c.has('poultry_houses'))).toBe(true);
    expect(useSyncStatus.getState()).toMatchObject({ pending: 0, issues: 0 });
  });

  it('pushNow reports a refusal so the screen can show it right away', async () => {
    const e = engine(db, {
      send: async () => ({ kind: 'failed', error: 'You do not have permission to do this.', code: '42501' }),
    });
    await e.start('u1');
    await queueAck(db, 'c1', 1);

    expect(await e.pushNow('c1')).toEqual({
      status: 'failed',
      error: 'You do not have permission to do this.',
      code: '42501',
    });
  });

  it('"Use mine" resends a conflict on top of the server version; "Keep theirs" drops it', async () => {
    let answer: 'conflict' | 'ok' = 'conflict';
    const theirs = { id: 1, push_moderate: false, updated_at: '2026-10-08T05:00:00+00:00' };
    const sent: (string | null)[] = [];
    const e = engine(db, {
      send: async (row) => {
        sent.push(row.base);
        return answer === 'conflict'
          ? { kind: 'conflict', server: theirs }
          : { kind: 'ok', value: { ...theirs, push_moderate: true } };
      },
    });
    await putRecords(db, 'alert_settings', [
      {
        id: '1',
        device_id: null,
        ts: null,
        data: { id: 1, push_moderate: false, updated_at: '2026-10-01T00:00:00+00:00' },
      },
    ]);
    await e.start('u1');
    await enqueue(db, {
      clientId: 'c1',
      kind: 'save_alert_settings',
      entity: 'alert_settings',
      payload: { patch: { push_moderate: true }, userId: 'u1' },
      base: '2026-10-01T00:00:00+00:00',
      queuedAt: new Date().toISOString(),
    });
    await e.sync();
    expect((await e.issues())[0]).toMatchObject({ status: 'conflict', server: theirs });

    answer = 'ok';
    await e.overwrite('c1');
    expect(sent.at(-1)).toBe(theirs.updated_at);
    expect(await listOutbox(db)).toHaveLength(0);

    answer = 'conflict';
    await enqueue(db, {
      clientId: 'c2',
      kind: 'save_alert_settings',
      entity: 'alert_settings',
      payload: { patch: { push_moderate: false }, userId: 'u1' },
      base: 'old',
      queuedAt: new Date().toISOString(),
    });
    await e.sync();
    await e.discard('c2');
    expect(await listOutbox(db)).toHaveLength(0);
  });
});

describe('server answers', () => {
  it('connection problems and server errors are retried; refusals are not', () => {
    expect(isRetryable({ message: 'TypeError: Network request failed' }, 0)).toBe(true);
    expect(isRetryable({ message: 'Bad gateway' }, 502)).toBe(true);
    expect(isRetryable({ message: 'JWT expired', code: 'PGRST301' }, 401)).toBe(true);
    expect(isRetryable({ message: 'permission denied', code: '42501' }, 403)).toBe(false);
    expect(isRetryable({ message: 'duplicate key', code: '23505' }, 409)).toBe(false);
  });

  it('a lost answer is recognized: the server already has exactly our edit', () => {
    const server = {
      id: 'h1',
      name: 'Bahay 1',
      length_m: 10,
      chick_count: 800,
      updated_at: '2026-10-08T05:00:00.123456+00:00',
    };
    expect(
      alreadyApplied('save_house', { id: 'h1', isNew: false, fields: { name: 'Bahay 1', length_m: 10.0 } }, server),
    ).toBe(true);
    expect(alreadyApplied('save_house', { id: 'h1', isNew: false, fields: { name: 'Bahay 2' } }, server)).toBe(false);
    expect(
      alreadyApplied(
        'save_thresholds',
        {
          parameter: 'ammonia',
          userId: 'u1',
          bands: [
            { risk_level: 'low', min_value: null, max_value: 10 },
            { risk_level: 'high', min_value: 10, max_value: null },
          ],
        },
        [
          { parameter: 'ammonia', risk_level: 'high', min_value: 10, max_value: null },
          { parameter: 'ammonia', risk_level: 'low', min_value: null, max_value: 10 },
        ],
      ),
    ).toBe(true);
  });
});
