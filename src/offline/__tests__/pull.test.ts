import { getMeta, getRecord, listRecords, putRecords, type LocalDb } from '../db';
import { reapplyPending } from '../ops';
import { enqueue, listOutbox } from '../outbox';
import { pull, type FetchPage, type PageRequest } from '../pull';
import { CURSOR_OVERLAP_MS, KEEP_MS, type TableSpec } from '../tables';
import { memoryDb } from '../test-utils/memory-db';

const NOW = Date.parse('2026-10-08T06:00:00Z');
type Row = Record<string, unknown>;

/** A fake server: rows per table, filtered like fetchPage does with PostgREST. */
function server(tables: Record<string, Row[]>, failing: string[] = []) {
  const requests: { tbl: string; req: PageRequest }[] = [];
  const fetchPage: FetchPage = async (spec: TableSpec, req) => {
    requests.push({ tbl: spec.tbl, req });
    if (failing.includes(spec.tbl)) throw new Error('Network request failed');
    let rows = tables[spec.tbl] ?? [];
    if (spec.kind === 'incremental') {
      rows = rows.filter((r) => Date.parse(String(r[spec.time])) >= Date.parse(req.windowStart));
      if (req.since) rows = rows.filter((r) => Date.parse(String(r[spec.cursor])) >= Date.parse(req.since!));
    }
    return rows.slice(req.offset, req.offset + req.limit);
  };
  return { fetchPage, requests };
}

const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();

describe('pull', () => {
  let db: LocalDb;
  beforeEach(async () => {
    db = await memoryDb();
  });

  it('downloads snapshots and the last days of readings, and reports what changed', async () => {
    const { fetchPage } = server({
      poultry_houses: [{ id: 'h1', name: 'Bahay 1' }],
      dht22_readings: [
        { id: 1, device_id: 'd1', recorded_at: iso(60_000), received_at: iso(50_000), temperature: 30 },
        { id: 2, device_id: 'd1', recorded_at: iso(KEEP_MS + 60_000), received_at: iso(50_000), temperature: 20 },
      ],
    });

    const first = await pull(db, fetchPage, { userId: 'u1', now: NOW });
    expect(first.error).toBeNull();
    expect(first.changed).toEqual(new Set(['poultry_houses', 'dht22_readings']));
    expect(await listRecords(db, 'dht22_readings')).toHaveLength(1); // older than the window is not kept
    expect(await getMeta(db, 'last_pull_at')).toBe(new Date(NOW).toISOString());

    const second = await pull(db, fetchPage, { userId: 'u1', now: NOW });
    expect(second.changed.size).toBe(0); // nothing new: screens are not refreshed
  });

  it('asks only for rows changed since the last download (with a small overlap)', async () => {
    const changedAt = iso(5 * 60_000);
    const { fetchPage, requests } = server({
      alerts: [{ id: 7, device_id: 'd1', created_at: iso(10 * 60_000), updated_at: changedAt, status: 'unread' }],
    });
    await pull(db, fetchPage, { userId: 'u1', now: NOW });
    requests.length = 0;

    await pull(db, fetchPage, { userId: 'u1', now: NOW });
    const req = requests.find((r) => r.tbl === 'alerts')!.req;
    expect(req.since).toBe(new Date(Date.parse(changedAt) - CURSOR_OVERLAP_MS).toISOString());
  });

  it('only the own profile is requested for the profiles snapshot', async () => {
    const { fetchPage, requests } = server({ profiles: [{ id: 'u1', username: 'ana' }] });
    await pull(db, fetchPage, { userId: 'u1', now: NOW });
    expect(requests.find((r) => r.tbl === 'profiles')!.req.userId).toBe('u1');
  });

  it('keeps what downloaded when one table fails, without moving that table forward', async () => {
    const { fetchPage } = server(
      {
        poultry_houses: [{ id: 'h1', name: 'Bahay 1' }],
        alerts: [{ id: 1, device_id: 'd1', created_at: iso(60_000), updated_at: iso(60_000) }],
      },
      ['alerts'],
    );

    const result = await pull(db, fetchPage, { userId: 'u1', now: NOW });

    expect(result.error).toBeInstanceOf(Error);
    expect(await getRecord(db, 'poultry_houses', 'h1')).not.toBeNull();
    expect(await getMeta(db, 'cursor:alerts')).toBeNull();
    expect(await getMeta(db, 'last_pull_at')).toBeNull();
  });

  it('changes still waiting to be sent are put back after a download', async () => {
    await putRecords(db, 'alerts', [
      {
        id: '5',
        device_id: 'd1',
        ts: iso(60_000),
        data: { id: 5, device_id: 'd1', created_at: iso(60_000), updated_at: iso(60_000), status: 'unread' },
      },
    ]);
    await enqueue(db, {
      clientId: 'c1',
      kind: 'ack_alert',
      entity: 'alert:5',
      payload: { id: 5, userId: 'u1' },
      base: null,
      queuedAt: iso(0),
    });
    const { fetchPage } = server({
      alerts: [
        {
          id: 5,
          device_id: 'd1',
          created_at: iso(60_000),
          updated_at: iso(30_000),
          status: 'unread',
          message: 'changed on server',
        },
      ],
    });

    await pull(db, fetchPage, { userId: 'u1', now: NOW });
    await reapplyPending(db, await listOutbox(db, 'pending'));

    expect(await getRecord(db, 'alerts', '5')).toMatchObject({ status: 'acknowledged', message: 'changed on server' });
  });
});
