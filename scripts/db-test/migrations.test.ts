/**
 * Runs every Supabase migration + seed in a real Postgres (PGlite, in-process)
 * and checks the server rules the app depends on — especially offline sync.
 *
 *   npm run test:db
 *
 * Only Supabase's platform pieces are stubbed (auth schema, roles, Vault,
 * pg_net, pg_cron, the realtime publication); tables, triggers, functions,
 * grants and RLS are the real migration SQL.
 */
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { WindowCollector } from '../../src/features/ble/collector';
import { parseSample } from '../../src/features/ble/payload';
import { sensorSample } from '../../src/features/ble/samples';

const ROOT = join(__dirname, '..', '..', 'supabase');

const PLATFORM_STUBS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (
    id uuid primary key default gen_random_uuid(),
    email text,
    raw_user_meta_data jsonb not null default '{}',
    raw_app_meta_data jsonb not null default '{}'
  );
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create schema extensions;
  create schema vault;
  create table vault.decrypted_secrets (name text, decrypted_secret text);
  create schema net;
  create function net.http_post(url text, headers jsonb, body jsonb) returns bigint language sql as $$ select 1::bigint $$;
  create schema cron;
  create function cron.schedule(name text, schedule text, command text) returns bigint language sql as $$ select 1::bigint $$;
  create publication supabase_realtime;
  create schema storage;
  create table storage.buckets (
    id text primary key, name text not null, public boolean default false,
    file_size_limit bigint, allowed_mime_types text[]
  );
  create table storage.objects (
    id uuid primary key default gen_random_uuid(),
    bucket_id text references storage.buckets (id),
    name text not null,
    owner uuid default auth.uid(),
    unique (bucket_id, name)
  );
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable
    as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  grant usage on schema storage to authenticated, service_role;
  grant all on storage.objects to authenticated, service_role;
  grant select on storage.buckets to authenticated, service_role;
  grant usage on schema public, auth, extensions to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`;

/** Extensions Supabase provides; stubbed above. */
const stripPlatformExtensions = (sql: string) =>
  sql.replace(/create extension if not exists (pg_cron|pg_net);/g, '-- (stubbed in test)');

let db: PGlite;

/** Run statements as a signed-in app user (RLS + grants apply), or as the service role. */
async function as<T = Record<string, unknown>>(
  userId: string | 'service',
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  await db.exec('begin');
  try {
    if (userId === 'service') await db.exec('set local role service_role');
    else {
      await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
      await db.exec('set local role authenticated');
    }
    const res = await db.query<T>(sql, params);
    await db.exec('commit');
    return res.rows;
  } catch (e) {
    await db.exec('rollback');
    throw e;
  }
}

async function rejectsWith(promise: Promise<unknown>, code: string, message?: RegExp) {
  await assert.rejects(promise, (e: { code?: string; message?: string }) => {
    assert.equal(e.code, code, `expected SQLSTATE ${code}, got ${e.code}: ${e.message}`);
    if (message) assert.match(e.message ?? '', message);
    return true;
  });
}

const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await db.query<T>(sql, params)).rows[0];

let admin: string;
let operator: string;
let stranger: string;
let house: string;
let device: string;

before(async () => {
  db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(PLATFORM_STUBS);
  const migrations = readdirSync(join(ROOT, 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of migrations) {
    try {
      await db.exec(stripPlatformExtensions(readFileSync(join(ROOT, 'migrations', file), 'utf8')));
    } catch (e) {
      throw new Error(`Migration ${file} failed: ${(e as Error).message}`);
    }
  }
  await db.exec(readFileSync(join(ROOT, 'seed.sql'), 'utf8'));

  const newUser = async (email: string, role: string) =>
    (
      await one<{ id: string }>(`insert into auth.users (email, raw_app_meta_data) values ($1, $2) returning id`, [
        email,
        { role },
      ])
    ).id;
  admin = await newUser('admin@farm.ph', 'admin');
  operator = await newUser('ana@farm.ph', 'operator');
  stranger = await newUser('ben@farm.ph', 'operator');

  house = (
    await one<{ id: string }>(
      `insert into poultry_houses (name, classification, length_m, width_m) values ('Bahay 1', 'small', 10, 5) returning id`,
    )
  ).id;
  device = (
    await one<{ id: string }>(
      `insert into devices (device_name, house_id, assigned_user_id, status, last_seen) values ('node-1', $1, $2, 'online', now()) returning id`,
      [house, operator],
    )
  ).id;
});

after(async () => {
  await db?.close();
});

describe('migrations', () => {
  it('apply in order with the seed, creating profiles from auth users', async () => {
    const roles = await db.query<{ role: string }>(`select role from profiles order by email`);
    assert.deepEqual(
      roles.rows.map((r) => r.role),
      ['admin', 'operator', 'operator'],
    );
    assert.equal((await one<{ n: number }>(`select count(*)::int as n from thresholds`)).n, 13);
    assert.equal((await one<{ m: number }>(`select offline_command_max_minutes as m from alert_settings`)).m, 10);
  });
});

describe('offline fan/lamp commands', () => {
  const insert = (userId: string, queuedAgo: string | null, clientId: string | null = null) =>
    as(
      userId,
      `insert into actuator_commands (device_id, actuator_type, action, client_id, client_queued_at)
       values ($1, 'exhaust_fan', 'on', $2, case when $3::interval is null then null else now() - $3::interval end)
       returning id, status, client_id, requested_by`,
      [device, clientId, queuedAgo],
    );

  it('a command queued 1 minute ago is accepted and stamped by the server', async () => {
    const [row] = await insert(operator, '1 minute', '11111111-1111-1111-1111-111111111111');
    assert.equal(row.status, 'pending');
    assert.equal(row.requested_by, operator);
    assert.equal(row.client_id, '11111111-1111-1111-1111-111111111111');
  });

  it('the same client_id twice is a duplicate, never a second command', async () => {
    await rejectsWith(insert(operator, '1 minute', '11111111-1111-1111-1111-111111111111'), '23505', /client_id/);
  });

  it('a command that waited longer than the limit is refused (MTEXP)', async () => {
    await rejectsWith(insert(operator, '11 minutes'), 'MTEXP', /more than 10 minutes/);
  });

  it('a phone clock far in the future is refused (MTEXP)', async () => {
    await rejectsWith(insert(operator, '-10 minutes'), 'MTEXP', /clock/);
  });

  it('the limit follows the admin setting', async () => {
    await db.query(`update alert_settings set offline_command_max_minutes = 30`);
    await insert(operator, '20 minutes');
    await db.query(`update alert_settings set offline_command_max_minutes = 10`);
  });

  it('online commands (no client time) still work', async () => {
    const [row] = await insert(operator, null);
    assert.equal(row.status, 'pending');
  });

  it('a newer command replaces the pending one, and that change moves updated_at', async () => {
    const before = await db.query<{ id: number; updated_at: string }>(
      `select id, updated_at from actuator_commands where device_id = $1 and status = 'pending'`,
      [device],
    );
    await insert(operator, null);
    const old = await one<{ status: string; updated_at: string }>(
      `select status, updated_at from actuator_commands where id = $1`,
      [before.rows[0].id],
    );
    assert.equal(old.status, 'expired');
    assert.ok(new Date(old.updated_at) > new Date(before.rows[0].updated_at));
  });

  it('an offline sensor still refuses remote control', async () => {
    await db.query(`update devices set status = 'offline' where id = $1`, [device]);
    await rejectsWith(insert(operator, null), 'P0001', /offline/);
    await db.query(`update devices set status = 'online' where id = $1`, [device]);
  });

  it('only the assigned operator may send commands (RLS)', async () => {
    await rejectsWith(insert(stranger, null), '42501');
  });
});

describe('conflict detection versions', () => {
  it("heartbeats do not change a device's config version; admin edits do", async () => {
    const v0 = (await one<{ v: string }>(`select config_updated_at::text as v from devices where id = $1`, [device])).v;
    await db.query(`update devices set last_seen = now(), status = 'online', firmware_version = '1.2' where id = $1`, [
      device,
    ]);
    const v1 = (await one<{ v: string }>(`select config_updated_at::text as v from devices where id = $1`, [device])).v;
    assert.equal(v1, v0);
    await as(admin, `update devices set device_name = 'node-1b' where id = $1`, [device]);
    const v2 = (await one<{ v: string }>(`select config_updated_at::text as v from devices where id = $1`, [device])).v;
    assert.notEqual(v2, v0);
  });

  it('an edit based on an old house version changes nothing (the app then reports a conflict)', async () => {
    const v0 = (await one<{ v: string }>(`select updated_at::text as v from poultry_houses where id = $1`, [house])).v;
    const first = await as(
      admin,
      `update poultry_houses set chick_count = 900 where id = $1 and updated_at = $2::timestamptz returning updated_at`,
      [house, v0],
    );
    assert.equal(first.length, 1);
    const stale = await as(
      admin,
      `update poultry_houses set chick_count = 950 where id = $1 and updated_at = $2::timestamptz returning id`,
      [house, v0],
    );
    assert.equal(stale.length, 0);
  });

  it('a house created offline keeps the id the phone generated', async () => {
    const id = '22222222-2222-2222-2222-222222222222';
    await as(
      admin,
      `insert into poultry_houses (id, name, classification, length_m, width_m) values ($1, 'Offline house', 'backyard', 4, 3)`,
      [id],
    );
    await rejectsWith(
      as(
        admin,
        `insert into poultry_houses (id, name, classification, length_m, width_m) values ($1, 'Offline house', 'backyard', 4, 3)`,
        [id],
      ),
      '23505',
      /poultry_houses_pkey/,
    );
  });

  it('acknowledging an alert moves its updated_at, so phones download the change', async () => {
    const [alert] = await as<{ id: number; updated_at: string }>(
      'service',
      `insert into alerts (device_id, user_id, alert_type, risk_level, message) values ($1, $2, 'device', 'moderate', 'Sensor offline') returning id, updated_at::text`,
      [device, operator],
    );
    const [acked] = await as<{ status: string; acknowledged_by: string; updated_at: string }>(
      operator,
      `update alerts set status = 'acknowledged' where id = $1 returning status, acknowledged_by, updated_at::text`,
      [alert.id],
    );
    assert.equal(acked.status, 'acknowledged');
    assert.equal(acked.acknowledged_by, operator);
    assert.notEqual(acked.updated_at, alert.updated_at);
  });
});

describe('replace_thresholds with a version check', () => {
  const bands = JSON.stringify([
    { risk_level: 'low', min_value: null, max_value: 5 },
    { risk_level: 'moderate', min_value: 5, max_value: 15 },
    { risk_level: 'high', min_value: 15, max_value: null },
  ]);
  const version = async () =>
    (await one<{ v: string }>(`select max(updated_at)::text as v from thresholds where parameter = 'ammonia'`)).v;

  it('saves when the version matches', async () => {
    const rows = await as(admin, `select * from replace_thresholds('ammonia', $1::jsonb, $2::timestamptz)`, [
      bands,
      await version(),
    ]);
    assert.equal(rows.length, 3);
  });

  it('refuses a stale version (MTCNF) and leaves the ranges alone', async () => {
    const before = await version();
    await rejectsWith(
      as(admin, `select * from replace_thresholds('ammonia', $1::jsonb, '2000-01-01')`, [bands]),
      'MTCNF',
    );
    assert.equal(await version(), before);
  });

  it('without a version (web app) it behaves as before', async () => {
    const rows = await as(admin, `select * from replace_thresholds('ammonia', $1::jsonb)`, [bands]);
    assert.equal(rows.length, 3);
  });

  it('operators cannot change thresholds', async () => {
    await rejectsWith(as(operator, `select * from replace_thresholds('ammonia', $1::jsonb)`, [bands]), '42501');
  });

  it('still validates the ranges', async () => {
    const gap = JSON.stringify([
      { risk_level: 'low', min_value: null, max_value: 10 },
      { risk_level: 'high', min_value: 12, max_value: null },
    ]);
    await rejectsWith(as(admin, `select * from replace_thresholds('ammonia', $1::jsonb)`, [gap]), '22023', /connect/);
  });
});

describe('what each user can download (RLS)', () => {
  it('operators see only their own devices; admins see all', async () => {
    assert.equal((await as(operator, `select id from devices`)).length, 1);
    assert.equal((await as(stranger, `select id from devices`)).length, 0);
    assert.equal((await as(admin, `select id from devices`)).length, 1);
  });

  it('the offline profile snapshot is only the own row for operators', async () => {
    const rows = await as<{ id: string }>(operator, `select id from profiles`);
    assert.deepEqual(
      rows.map((r) => r.id),
      [operator],
    );
  });

  it('the sync cursor columns exist and are readable', async () => {
    for (const [table, column] of [
      ['dht22_readings', 'received_at'],
      ['ammonia_readings', 'received_at'],
      ['alerts', 'updated_at'],
      ['actuator_logs', 'updated_at'],
      ['device_events', 'updated_at'],
      ['actuator_commands', 'updated_at'],
    ]) {
      await as(operator, `select ${column} from ${table} order by ${column} limit 1`);
    }
    await as(operator, `select device_id from latest_node_status`);
  });
});

describe('push tokens and Mute Alarm', () => {
  it('a phone can register its token and turn mute on and off', async () => {
    await as(operator, `select public.register_push_token('ExponentPushToken[mute-test]', 'android')`);
    const muted = async () =>
      (
        await as<{ muted: boolean }>(
          operator,
          `select muted from push_tokens where expo_push_token = 'ExponentPushToken[mute-test]'`,
        )
      )[0].muted;
    assert.equal(await muted(), false);
    await as(operator, `select public.register_push_token('ExponentPushToken[mute-test]', 'android', true)`);
    assert.equal(await muted(), true);
    await as(operator, `select public.register_push_token('ExponentPushToken[mute-test]', 'android', false)`);
    assert.equal(await muted(), false);
  });

  it('a shared phone moves to whoever signs in, with their mute choice', async () => {
    await as(admin, `select public.register_push_token('ExponentPushToken[mute-test]', 'android', true)`);
    const row = await one<{ user_id: string; muted: boolean }>(
      `select user_id, muted from push_tokens where expo_push_token = 'ExponentPushToken[mute-test]'`,
    );
    assert.deepEqual(row, { user_id: admin, muted: true });
    assert.equal(
      (await as(operator, `select id from push_tokens where expo_push_token = 'ExponentPushToken[mute-test]'`)).length,
      0,
    );
  });
});

describe('profile photos', () => {
  const upload = (userId: string, name: string) =>
    as(userId, `insert into storage.objects (bucket_id, name) values ('avatars', $1)`, [name]);

  it('the avatars bucket is public and only takes small images', async () => {
    const b = await one<{ public: boolean; file_size_limit: number; allowed_mime_types: string[] }>(
      `select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'avatars'`,
    );
    assert.equal(b.public, true);
    assert.equal(Number(b.file_size_limit), 2097152);
    assert.deepEqual(b.allowed_mime_types, ['image/jpeg', 'image/png', 'image/webp']);
  });

  it('a user uploads into their own folder and sets it as their photo', async () => {
    await upload(operator, `${operator}/avatar-1.jpg`);
    const [p] = await as<{ avatar_path: string }>(operator, `select avatar_path from public.set_my_avatar($1)`, [
      `${operator}/avatar-1.jpg`,
    ]);
    assert.equal(p.avatar_path, `${operator}/avatar-1.jpg`);
    const [cleared] = await as<{ avatar_path: string | null }>(
      operator,
      `select avatar_path from public.set_my_avatar(null)`,
    );
    assert.equal(cleared.avatar_path, null);
  });

  it("nobody can upload into someone else's folder", async () => {
    await rejectsWith(upload(stranger, `${operator}/sneaky.jpg`), '42501');
  });

  it("a profile cannot point at someone else's photo, a missing file, or be written directly", async () => {
    await rejectsWith(as(stranger, `select public.set_my_avatar($1)`, [`${operator}/avatar-1.jpg`]), '42501');
    await rejectsWith(as(operator, `select public.set_my_avatar($1)`, [`${operator}/never-uploaded.jpg`]), 'P0002');
    await rejectsWith(
      as(operator, `update profiles set avatar_path = 'https://evil.example/x.png' where id = auth.uid()`),
      '42501',
    );
  });
});

describe('Bluetooth readings (ingest_ble_readings)', () => {
  it('stores the provided sketch payload after parsing and collecting a complete window', async () => {
    const end = Math.floor((Date.now() - 120 * 60_000) / 300_000) * 300_000;
    const collector = new WindowCollector();
    for (let i = 0; i < 30; i++) {
      const parsed = parseSample(
        btoa(
          JSON.stringify({
            id: 'MANOKTEK-ESP32-001',
            t: 28 + (i % 5) / 10,
            h: 65 + (i % 7) / 10,
            gas_ppm_est: 30,
            gas_warning: 'HIGH',
            nh3_raw: 239 + (i % 3),
          }),
        ),
        'base64',
      );
      assert.ok(parsed.ok);
      assert.equal(parsed.sample.ammoniaEstimated, true);
      collector.add(parsed.sample, end - 300_000 + i * 10_000);
    }
    const records = collector.flush(end);
    assert.equal(records.length, 1);
    assert.equal(records[0].ammonia_status, 'valid');
    const [{ n }] = await as<{ n: number }>(operator, 'select public.ingest_ble_readings($1, $2::jsonb) as n', [
      device,
      JSON.stringify(records),
    ]);
    assert.equal(n, 2);
    const stored = await one<{ temperature: string; ammonia: string; samples: number }>(
      `
      select d.temperature::text, a.ammonia_ppm::text as ammonia, a.valid_samples as samples
      from dht22_readings d join ammonia_readings a using (device_id, recorded_at)
      where d.device_id = $1 and d.recorded_at = $2`,
      [device, records[0].recorded_at],
    );
    assert.deepEqual(stored, { temperature: '28.20', ammonia: '30.00', samples: 30 });
    const [retry] = await as<{ n: number }>(operator, 'select public.ingest_ble_readings($1, $2::jsonb) as n', [
      device,
      JSON.stringify(records),
    ]);
    assert.equal(retry.n, 0);
  });

  const record = (recordedAt: Date, over: Record<string, unknown> = {}) => ({
    recorded_at: recordedAt.toISOString(),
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
  const fiveMin = (minutesAgo: number) => {
    const t = Date.now() - minutesAgo * 60_000;
    return new Date(Math.floor(t / 300_000) * 300_000);
  };
  const ingest = (userId: string, records: unknown) =>
    as<{ n: number }>(userId, 'select public.ingest_ble_readings($1, $2::jsonb) as n', [
      device,
      JSON.stringify(records),
    ]);

  it('the assigned operator can upload records', async () => {
    const at = fiveMin(60);
    const [{ n }] = await ingest(operator, [record(at)]);
    assert.equal(n, 2);
    const dht = await one<{ temperature: string; validation_status: string; valid_samples: number }>(
      `select temperature::text, validation_status::text, valid_samples from dht22_readings where device_id = $1 and recorded_at = $2`,
      [device, at.toISOString()],
    );
    assert.deepEqual(dht, { temperature: '28.40', validation_status: 'valid', valid_samples: 30 });
    const nh3 = await one<{ ammonia_ppm: string }>(
      `select ammonia_ppm::text from ammonia_readings where device_id = $1 and recorded_at = $2`,
      [device, at.toISOString()],
    );
    assert.equal(nh3.ammonia_ppm, '12.30');
  });

  it('replaying the same records inserts nothing', async () => {
    const [{ n }] = await ingest(operator, [record(fiveMin(60))]);
    assert.equal(n, 0);
  });

  it('a user not assigned to the device is refused', async () => {
    await rejectsWith(ingest(stranger, [record(fiveMin(55))]), '42501');
  });

  it('more than 288 records is refused', async () => {
    const many = Array.from({ length: 289 }, (_, i) => record(new Date(fiveMin(2000).getTime() + i * 300_000)));
    await rejectsWith(ingest(operator, many), '22023', /288/);
  });

  it('an empty upload is refused', async () => {
    await rejectsWith(ingest(operator, []), '22023');
  });

  it('a record from the future is refused', async () => {
    await rejectsWith(ingest(operator, [record(new Date(Date.now() + 15 * 60_000))]), '22023', /future/);
  });

  it('invalid DHT data is stored without values', async () => {
    const at = fiveMin(50);
    await ingest(operator, [record(at, { dht_status: 'invalid', dht_valid_samples: 0 })]);
    const dht = await one<{ temperature: string | null }>(
      `select temperature::text from dht22_readings where device_id = $1 and recorded_at = $2`,
      [device, at.toISOString()],
    );
    assert.equal(dht.temperature, null);
  });

  it('uploading readings does not change whether the node is online', async () => {
    await db.query(`update devices set status = 'offline', last_seen = now() - interval '1 day' where id = $1`, [
      device,
    ]);
    await ingest(operator, [record(fiveMin(15))]);
    const d = await one<{ status: string; stale: boolean }>(
      `select status::text, last_seen < now() - interval '1 hour' as stale from devices where id = $1`,
      [device],
    );
    assert.deepEqual(d, { status: 'offline', stale: true });
  });

  it('a heartbeat keeps a Bluetooth node online across maintenance and logs the reconnection', async () => {
    await db.query(`update devices set status = 'online', last_seen = now() - interval '10 minutes' where id = $1`, [
      device,
    ]);
    await db.query(`select public.run_maintenance()`);
    assert.equal(
      (await one<{ s: string }>(`select status::text as s from devices where id = $1`, [device])).s,
      'offline',
    );

    await as(operator, 'select public.ble_heartbeat($1)', [device]);
    const d = await one<{ status: string; fresh: boolean }>(
      `select status::text, last_seen > now() - interval '1 minute' as fresh from devices where id = $1`,
      [device],
    );
    assert.deepEqual(d, { status: 'online', fresh: true });
    const open = await one<{ n: number }>(
      `select count(*)::int as n from device_events where device_id = $1 and event_type = 'disconnected' and ended_at is null`,
      [device],
    );
    assert.equal(open.n, 0);
    const back = await one<{ n: number }>(
      `select count(*)::int as n from device_events where device_id = $1 and event_type = 'reconnected'`,
      [device],
    );
    assert.ok(back.n >= 1);

    await db.query(`select public.run_maintenance()`);
    assert.equal(
      (await one<{ s: string }>(`select status::text as s from devices where id = $1`, [device])).s,
      'online',
    );
  });

  it('a heartbeat for a device the user cannot access is refused', async () => {
    await rejectsWith(as(stranger, 'select public.ble_heartbeat($1)', [device]), '42501');
  });

  it('values outside the sensor range are refused', async () => {
    await rejectsWith(ingest(operator, [record(fiveMin(45), { humidity: 150 })]), '22023', /range/);
  });

  it('more than 30 valid samples is refused', async () => {
    await rejectsWith(ingest(operator, [record(fiveMin(45), { dht_valid_samples: 31 })]), '22023', /samples/);
  });

  it('a record not on a 5-minute boundary is refused', async () => {
    await rejectsWith(ingest(operator, [record(new Date(fiveMin(45).getTime() + 60_000))]), '22023', /5-minute/);
  });

  it('admins can set serial_id, which changes the config version and must be unique', async () => {
    const v0 = (await one<{ v: string }>(`select config_updated_at::text as v from devices where id = $1`, [device])).v;
    await as(admin, `update devices set serial_id = 'MANOKTEK-ESP32-001' where id = $1`, [device]);
    const v1 = (await one<{ v: string }>(`select config_updated_at::text as v from devices where id = $1`, [device])).v;
    assert.notEqual(v1, v0);
    await rejectsWith(
      as(
        admin,
        `insert into devices (device_name, house_id, node_location, serial_id) values ('node-2', $1, 'front', 'MANOKTEK-ESP32-001')`,
        [house],
      ),
      '23505',
    );
  });
});

describe('health alerts from Bluetooth readings', () => {
  const at = (minutesAgo: number) =>
    new Date(Math.floor((Date.now() - minutesAgo * 60_000) / 300_000) * 300_000).toISOString();
  const record = (minutesAgo: number, over: Record<string, unknown> = {}) => ({
    recorded_at: at(minutesAgo),
    temperature: 30,
    humidity: 60,
    dht_status: 'valid',
    dht_valid_samples: 30,
    ammonia_ppm: 3,
    below_detection: false,
    ammonia_status: 'valid',
    ammonia_valid_samples: 30,
    ...over,
  });
  let n = 0;
  /** A fresh rear-section node (its own house) assigned to the operator. */
  const newNode = async () => {
    n += 1;
    const h = await one<{ id: string }>(
      `insert into poultry_houses (name, classification, length_m, width_m) values ($1, 'small', 10, 5) returning id`,
      [`Alert house ${n}`],
    );
    return (
      await one<{ id: string }>(
        `insert into devices (device_name, house_id, assigned_user_id, node_location) values ($1, $2, $3, 'rear') returning id`,
        [`alert-node-${n}`, h.id, operator],
      )
    ).id;
  };
  const ingest = (node: string, records: unknown[]) =>
    as(operator, 'select public.ingest_ble_readings($1, $2::jsonb)', [node, JSON.stringify(records)]);
  const alertsFor = (node: string) =>
    db
      .query<{
        parameter: string;
        risk_level: string;
        observed_value: string;
        message: string;
        user_id: string;
        dht_reading_id: number | null;
        status: string;
      }>(
        `select parameter::text, risk_level::text, observed_value::text, message, user_id, dht_reading_id, status::text
           from alerts where device_id = $1 and alert_type = 'health' order by id`,
        [node],
      )
      .then((r) => r.rows);

  it('one bad record is not enough; the second in a row raises one High alert for the farmer', async () => {
    const node = await newNode();
    await ingest(node, [record(10, { temperature: 36.2 })]);
    assert.equal((await alertsFor(node)).length, 0);

    await ingest(node, [record(5, { temperature: 36.4 })]);
    const alerts = await alertsFor(node);
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].parameter, 'temperature');
    assert.equal(alerts[0].risk_level, 'high');
    assert.equal(alerts[0].observed_value, '36.40');
    assert.equal(alerts[0].message, 'HIGH — Too hot in Rear section (36.4 °C).');
    assert.equal(alerts[0].user_id, operator);
    assert.equal(alerts[0].status, 'unread');
    assert.ok(alerts[0].dht_reading_id, 'linked to the validated record');
  });

  it('a condition that continues does not alert again, and replays insert nothing', async () => {
    const node = await newNode();
    await ingest(node, [record(10, { temperature: 36 }), record(5, { temperature: 36.5 })]);
    await ingest(node, [record(0, { temperature: 37 })]);
    await ingest(node, [record(0, { temperature: 37 })]);
    assert.equal((await alertsFor(node)).length, 1);
  });

  it('Moderate rising to High alerts again; falling back to Moderate does not', async () => {
    const node = await newNode();
    await ingest(node, [record(10, { humidity: 75 }), record(5, { humidity: 76 })]);
    await ingest(node, [record(0, { humidity: 85 })]);
    assert.deepEqual(
      (await alertsFor(node)).map((a) => `${a.parameter}:${a.risk_level}`),
      ['humidity:moderate', 'humidity:high'],
    );
  });

  it('a High alert is not followed by a Moderate one in the same episode', async () => {
    const node = await newNode();
    await ingest(node, [record(10, { ammonia_ppm: 30 }), record(5, { ammonia_ppm: 31 })]);
    await ingest(node, [record(0, { ammonia_ppm: 10 })]);
    assert.deepEqual(
      (await alertsFor(node)).map((a) => `${a.parameter}:${a.risk_level}`),
      ['ammonia:high'],
    );
  });

  it('a safe record ends the episode, so the next problem alerts again', async () => {
    const node = await newNode();
    await db.query(`update alert_settings set standard_confirm_records = 1 where id = 1`);
    try {
      await ingest(node, [record(10, { temperature: 24 })]);
      await ingest(node, [record(5, { temperature: 30 })]);
      await ingest(node, [record(0, { temperature: 24.5 })]);
    } finally {
      await db.query(`update alert_settings set standard_confirm_records = 2 where id = 1`);
    }
    const alerts = await alertsFor(node);
    assert.deepEqual(
      alerts.map((a) => a.risk_level),
      ['high', 'high'],
    );
    assert.equal(alerts[0].message, 'HIGH — Too cold in Rear section (24 °C).');
  });

  it('an old backlog uploaded later raises no alert', async () => {
    const node = await newNode();
    await ingest(node, [
      record(60, { temperature: 37 }),
      record(55, { temperature: 37 }),
      record(50, { temperature: 37 }),
    ]);
    assert.equal((await alertsFor(node)).length, 0);
  });

  it('invalid or safe readings raise nothing', async () => {
    const node = await newNode();
    await ingest(node, [
      record(10, { dht_status: 'invalid', dht_valid_samples: 0 }),
      record(5, { dht_status: 'invalid', dht_valid_samples: 0 }),
      record(0, { ammonia_ppm: 3, below_detection: true }),
    ]);
    assert.equal((await alertsFor(node)).length, 0);
  });

  it('app users cannot raise alerts directly', async () => {
    const node = await newNode();
    await rejectsWith(as(operator, 'select public.raise_ble_alerts($1)', [node]), '42501');
  });
});

describe('live sensor samples', () => {
  const packet = JSON.stringify({ id: 'MANOKTEK-ESP32-001', t: 29.2, h: 64.1,
    nh3: 15, nh3_est: true, nh3_raw: 105, ldr: 2048, io: 15, gas_warning: 'HIGH' });
  const at = new Date(Date.now() - 10_000).toISOString();
  const ingest = (user: string, samples: unknown) => as<{ n: number }>(user,
    'select public.ingest_ble_samples($1, $2::jsonb) as n', [device, JSON.stringify(samples)]);

  it('stores every field from a live firmware packet without waiting five minutes', async () => {
    const parsed = parseSample(packet, 'text');
    assert.ok(parsed.ok);
    const sample = sensorSample(parsed.sample, Date.parse(at));
    assert.equal((await ingest(operator, [sample]))[0].n, 1);
    const [stored] = await as(operator,
      'select temperature::float8 as temperature, humidity::float8 as humidity, ammonia_ppm::float8 as ammonia_ppm, light_raw_adc, is_dark, fan_on, bulb_on, fan_manual, bulb_manual, ammonia_estimated, ammonia_raw_adc, ammonia_warning from sensor_samples where device_id = $1 and recorded_at = $2',
      [device, at]);
    assert.deepEqual(stored, { temperature: 29.2, humidity: 64.1, ammonia_ppm: 15, light_raw_adc: 2048, is_dark: true, fan_on: true,
      bulb_on: true, fan_manual: true, bulb_manual: false, ammonia_estimated: true, ammonia_raw_adc: 105, ammonia_warning: 'HIGH' });
    assert.equal((await ingest(operator, [sample]))[0].n, 0);
  });

  it('restricts uploads and reads to the assigned operator or admin', async () => {
    await rejectsWith(ingest(stranger, [{ recorded_at: at }]), '42501');
    assert.deepEqual(await as(stranger, 'select * from sensor_samples'), []);
    assert.ok((await as(admin, 'select * from sensor_samples')).length > 0);
    await rejectsWith(as(operator,
      'insert into sensor_samples (device_id, recorded_at) values ($1, now())', [device]), '42501');
  });

  it('rejects malformed, oversized, future and out-of-range batches atomically', async () => {
    await rejectsWith(ingest(operator, {}), '22023');
    await rejectsWith(ingest(operator, []), '22023');
    await rejectsWith(ingest(operator, Array(289).fill({ recorded_at: at })), '22023');
    await rejectsWith(ingest(operator, [{ recorded_at: new Date(Date.now() + 600_000).toISOString() }]), '22023');
    await rejectsWith(ingest(operator, [{ light_raw_adc: 20 }]), '22023');
    const time = new Date(Date.parse(at) - 30_000).toISOString();
    await rejectsWith(ingest(operator, [{ recorded_at: time, light_raw_adc: -1 }]), '23514');
    assert.equal((await as(operator, 'select * from sensor_samples where recorded_at = $1', [time])).length, 0);
  });

  it('older firmware leaves unsupported light and relay fields null', async () => {
    const parsed = parseSample('{"t":28,"h":60,"gas_ppm_est":10}', 'text');
    assert.ok(parsed.ok);
    const sample = sensorSample(parsed.sample, Date.parse(at) - 60_000);
    await ingest(operator, [sample]);
    const [row] = await as(operator, 'select light_raw_adc, fan_on from sensor_samples where recorded_at = $1', [sample.recorded_at]);
    assert.deepEqual(row, { light_raw_adc: null, fan_on: null });
  });
});

describe('confirmed ammonia ranges', () => {
  it('classifies exact cutoffs and nearby readings consistently with the app', async () => {
    const { rows } = await db.query<{ ppm: string; level: string }>(`
      select ppm::text, public.classify_value('ammonia', ppm) as level
      from unnest(array[0, 4.99, 5, 14.99, 15, 28]::numeric[]) as ppm
    `);
    assert.deepEqual(
      rows.map((r) => r.level),
      ['low', 'low', 'moderate', 'moderate', 'high', 'high'],
    );
  });
});
