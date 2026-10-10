# BLE Pairing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The phone pairs with an ESP32 over BLE, turns its samples into validated 5-minute records, stores them in local SQLite and uploads them to Supabase through the existing offline sync.

**Architecture:** A pure parser + 5-minute window collector feed records into a new outbox op `ble_readings`; the existing `SyncEngine` sends it to a new `ingest_ble_readings` RPC. All `react-native-ble-plx` use is isolated in one native-only session module; a testable `BleLink` drives scan/connect/reconnect with an injected session.

**Tech Stack:** Expo SDK 58, expo-router, expo-sqlite offline layer (`src/offline`), Supabase Postgres (PL/pgSQL), `react-native-ble-plx` 3.5.x, zustand, Jest, node:test + PGlite.

**Spec:** `docs/superpowers/specs/2026-10-10-ble-pairing-design.md`

## Global Constraints

- BLE name `MANOKTEK_ESP32`; service `7a6d1001-6b2f-4c8e-9d31-8f2a6b1c0001`; notify characteristic `7a6d1002-6b2f-4c8e-9d31-8f2a6b1c0001`.
- Message: UTF-8 JSON `{"id"?: string, "t": number|null, "h": number|null, "nh3": number|null}`; only `src/features/ble/payload.ts` knows this format.
- Window = 5 minutes, aligned to wall clock (`floor(ms / 300000)`); `recorded_at` = window end. Rules identical to firmware: 30 expected, ≥ 24 valid → `valid`, 1–23 → `incomplete`, 0 → `invalid`; frozen run 6; ranges temperature −40…80, humidity 0…100, ammonia 0…500; `below_detection` = value < 5.
- RPC limit 288 records per call; `recorded_at` at most 5 minutes in the future.
- Readings only — no alerts, actuator logs, events or commands over BLE. Foreground only.
- Reconnect backoff 2 s, 4 s, 8 s … capped at 30 s. Scan timeout 15 s.
- Only `src/features/ble/session.native.ts` imports `react-native-ble-plx`.
- Use `npx expo install` for dependencies; never edit `android/`/`ios/` by hand.
- User-facing strings in `src/i18n/locales/{en,fil,ceb}.ts`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Phone clock jumps or samples arrive late (after reconnect)** — a sample for an already-closed window must be dropped, never reopen or duplicate a window. Test in Task 3 (`ignores a sample older than the open window`).
2. **Same window uploaded twice** (WiFi path + BLE, or a retried upload) — must insert nothing the second time and not fail. Test in Task 4 (`replaying the same records inserts nothing`).
3. **Pending BLE records survive a pull** — `reapplyPending` wipes `local:%` rows and re-applies; placeholders must come back until sent. Test in Task 5 (`placeholders return after reapplyPending`).
4. **Message from a different ESP32 than the paired node** (all advertise the same name) — samples with a non-matching `id` are ignored and counted. Test in Task 7 (`ignores samples whose serial differs`).
5. **Connection drops mid-window** — collected samples stay; the window closes on time by the flush timer even while disconnected. Test in Task 7 (`flush timer closes a window while disconnected`).

---

### Task 1: Shared 5-minute window rules

Move the firmware's validation out of the simulator so app and simulator share it.

**Files:**
- Create: `src/shared/risk/window.ts`
- Modify: `src/shared/risk/index.ts` (re-export), `scripts/simulator/esp32.ts` (import from shared; `processWindow` calls `buildRecord`)
- Test: `src/shared/risk/__tests__/window.test.ts`

**Interfaces:**
- Produces (from `@/shared/risk`):
  - `type Validation = 'valid' | 'invalid' | 'incomplete'`
  - `interface RawSample { temperature: number; humidity: number; ammonia: number }` (NaN = read failure)
  - `interface ReadingRecord` — exactly the simulator's (`recorded_at, temperature, humidity, dht_status, dht_valid_samples, ammonia_ppm, below_detection, ammonia_status, ammonia_valid_samples`)
  - `SAMPLES_PER_WINDOW = 30`, `MIN_VALID = 24`, `FROZEN_RUN = 6`, `WINDOW_MS = 300_000`
  - `median(values: number[]): number`, `validateWindow(samples: number[], parameter: Parameter): WindowResult`
  - `buildRecord(samples: RawSample[], endMs: number): ReadingRecord` — the record-building lines currently at the top of `Esp32Node.processWindow` (DHT status combination, nulls when DHT invalid, `dht_valid_samples = min(t, h)`, `below_detection`).

- [ ] **Step 1: Write the failing tests** — `window.test.ts`:
  - `buildRecord(30 × {t:28,h:60,a:12} with slight variation, end)` → `dht_status 'valid'`, `ammonia_status 'valid'`, `recorded_at === new Date(end).toISOString()`.
  - 23 valid + 7 NaN temperature → `dht_status 'incomplete'`, `dht_valid_samples 23`.
  - all temperature NaN → `dht_status 'invalid'`, `temperature null`, `humidity null`.
  - 6 identical consecutive ammonia values → those 6 excluded (`ammonia_valid_samples` 24 of 30).
  - ammonia median 3 → `below_detection true`.
  - temperature 95 (out of range) counted invalid.
- [ ] **Step 2: Run** `npx jest src/shared/risk/__tests__/window.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `window.ts` by moving the code from `scripts/simulator/esp32.ts`; re-export from `src/shared/risk/index.ts`; make the simulator import these and call `buildRecord` (simulator still re-exports the constants it exported before so `scenarios.ts`/`index.ts` compile).
- [ ] **Step 4: Run** `npx jest src/shared/risk && npx tsc --noEmit && npm run simulate -- --help` (or the simulator's default run) — Expected: tests PASS, no type errors, simulator still runs.
- [ ] **Step 5: Commit** `refactor: share 5-minute window rules between simulator and app`

---

### Task 2: BLE constants and message parser

**Files:**
- Create: `src/features/ble/constants.ts`, `src/features/ble/payload.ts`
- Test: `src/features/ble/__tests__/payload.test.ts`

**Interfaces:**
- Produces:
  - `constants.ts`: `BLE_DEVICE_NAME`, `BLE_SERVICE_UUID`, `BLE_READING_CHAR_UUID` (values from Global Constraints), `SCAN_TIMEOUT_MS = 15_000`.
  - `interface BleSample extends RawSample { serial: string | null }`
  - `type ParseResult = { ok: true; sample: BleSample } | { ok: false; reason: 'not_json' | 'not_object' | 'no_values' }`
  - `parseSample(value: string, encoding: 'base64' | 'text'): ParseResult` — ble-plx delivers base64; decode with `atob` + `TextDecoder`. Missing/`null`/non-number field → `NaN`. All three missing → `no_values`. `id` non-string → `serial: null`.

- [ ] **Step 1: Write the failing tests**:
  - text `{"id":"MANOKTEK-ESP32-001","t":28.5,"h":65.2,"nh3":12.4}` → ok, `{serial:'MANOKTEK-ESP32-001', temperature:28.5, humidity:65.2, ammonia:12.4}`.
  - same JSON base64-encoded → same result.
  - `{"t":null,"h":60,"nh3":"x"}` → ok, temperature NaN, ammonia NaN, serial null.
  - `{}` → `{ok:false, reason:'no_values'}`; `[1,2]` → `not_object`; `28.5,65` → `not_json`; invalid base64 → `not_json`.
- [ ] **Step 2: Run** `npx jest src/features/ble/__tests__/payload.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `constants.ts` and `parseSample`.
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `feat(ble): message parser`

---

### Task 3: Window collector

**Files:**
- Create: `src/features/ble/collector.ts`
- Test: `src/features/ble/__tests__/collector.test.ts`

**Interfaces:**
- Consumes: `buildRecord`, `WINDOW_MS`, `RawSample`, `ReadingRecord` (Task 1).
- Produces: `class WindowCollector` with
  - `add(sample: RawSample, atMs: number): ReadingRecord[]` — starts a window at `floor(atMs / WINDOW_MS) * WINDOW_MS`; a sample in a later window closes the open one (returned) and opens the new one; a sample in an earlier window than the open one is dropped and returns `[]`.
  - `flush(nowMs: number): ReadingRecord[]` — closes the open window if `nowMs >= windowEnd`.
  - `get count(): number` (samples in open window), `get windowEnd(): number | null`.
  - A window with zero samples never produces a record.

- [ ] **Step 1: Write the failing tests** (times built from `Date.parse('2026-10-10T06:00:00Z')`):
  - `closes a window when a sample of the next window arrives` — 30 samples 06:00:05…06:04:55, then one at 06:05:01 → returns 1 record, `recorded_at '2026-10-10T06:05:00.000Z'`, `dht_status 'valid'`; `count` is 1.
  - `flush closes a window whose end has passed` — 10 samples then `flush(06:05:00)` → 1 record `incomplete`; `flush` again → `[]`.
  - `flush before the end returns nothing`.
  - `ignores a sample older than the open window` — after a 06:05 sample, a 06:04 sample returns `[]` and `count` unchanged.
  - `skipping several windows returns only the open one` (no empty records for the gap).
- [ ] **Step 2: Run** `npx jest src/features/ble/__tests__/collector.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `WindowCollector`.
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `feat(ble): 5-minute window collector`

---

### Task 4: Database — `serial_id` and `ingest_ble_readings`

**Files:**
- Create: `supabase/migrations/20261010000001_ble_ingest.sql`
- Modify: `src/lib/database.types.ts` (devices `serial_id: string | null` in Row/Insert/Update; `Functions.ingest_ble_readings: { Args: { p_device_id: string; p_records: Json }; Returns: number }`)
- Test: `scripts/db-test/migrations.test.ts` (new `describe('Bluetooth readings', …)`)

**Interfaces:**
- Produces: `public.ingest_ble_readings(p_device_id uuid, p_records jsonb) returns integer` (rows inserted across both tables), `security definer`, `set search_path = ''`, `grant execute … to authenticated`, `revoke … from anon, public`. Record keys = `ReadingRecord` (Task 1).
- Behaviour:
  - not `is_active_user()` or not `can_access_device(p_device_id)` → `raise … using errcode = '42501'`.
  - `jsonb_typeof(p_records) <> 'array'` or length 0 or > 288 → errcode `22023`.
  - any `recorded_at > now() + interval '5 minutes'` → `22023`; bad status enum / `valid_samples` outside 0–30 → let the cast/check constraint error (`22P02` / `23514`).
  - inserts into `dht22_readings (device_id, temperature, humidity, validation_status, valid_samples, recorded_at)` and `ammonia_readings (device_id, ammonia_ppm, below_detection, validation_status, valid_samples, recorded_at)` with `on conflict (device_id, recorded_at) do nothing`.
  - `update devices set last_seen = greatest(coalesce(last_seen, '-infinity'), max_recorded_at)`, and `status = 'online'` when that max is within 10 minutes of `now()`.
  - `alter table devices add column serial_id text unique`; recreate `touch_device_config()` with `serial_id` added to both tuples.

- [ ] **Step 1: Write the failing tests** (use `as(operator, 'select ingest_ble_readings($1, $2) as n', [device, records])`):
  - `the assigned operator can upload records` → `n = 2` for one record (one DHT + one ammonia row); rows visible in both tables.
  - `replaying the same records inserts nothing` → `n = 0`, no error.
  - `a user not assigned to the device is refused` → `rejectsWith(as(stranger, …), '42501')`.
  - `more than 288 records is refused` → `22023`.
  - `a record from the future is refused` → `22023`.
  - `last_seen moves forward, never back` — upload an older record after a newer one; `last_seen` unchanged.
  - `admins can set serial_id and it changes config_updated_at`; a second device with the same `serial_id` → `23505`.
- [ ] **Step 2: Run** `npm run test:db` — Expected: new tests FAIL (function does not exist).
- [ ] **Step 3: Implement** the migration and update `database.types.ts`.
- [ ] **Step 4: Run** `npm run test:db && npx tsc --noEmit` — Expected: all PASS.
- [ ] **Step 5: Commit** `feat(db): ingest_ble_readings RPC and devices.serial_id`

---

### Task 5: Offline op `ble_readings` and `api.ingestBleReadings`

**Files:**
- Modify: `src/offline/outbox.ts` (payload type), `src/offline/ops.ts` (`applyLocal`, `applyServerResult`, placeholder removal), `src/offline/remote.ts` (`send`), `src/data/api.ts`, `src/data/offline-api.ts`, `src/data/supabase-api.ts`, `app/(operator)/sync-issues.tsx` (label), `src/i18n/locales/{en,fil,ceb}.ts` (`sync.kind.ble_readings`)
- Test: `src/offline/__tests__/ble-readings.test.ts`

**Interfaces:**
- Consumes: `ReadingRecord` (Task 1), RPC (Task 4).
- Produces:
  - `OpPayloads.ble_readings: { deviceId: string; records: ReadingRecord[] }`
  - `ManokApi.ingestBleReadings(deviceId: string, records: ReadingRecord[]): Promise<void>`
  - Offline: `write('ble_readings', \`ble:${deviceId}\`, …)`; supabaseApi calls the RPC directly.
- Local placeholders: per record one row in `dht22_readings` and one in `ammonia_readings`, id `local:${client_id}:${recorded_at}` (the `local:` prefix makes `reapplyPending` clear and re-apply them), `device_id`, `validation_status`, `valid_samples`, values, `recorded_at`, `received_at = queued_at`. `applyServerResult` deletes `id LIKE 'local:<client_id>:%'` from both tables; the next pull brings the server rows.
- `send`: `rpc('ingest_ble_readings', { p_device_id, p_records })`; errors go through the existing `refuse(...)`; ok → `{ kind: 'ok', value: n }`.
- Label `sync.kind.ble_readings`: en `'Bluetooth readings: %{name}'` (name = device name via the screen's existing `deviceName(id)`), plus fil / ceb translations.

- [ ] **Step 1: Write the failing tests** (pattern from `push.test.ts`: `memoryDb`, `queue(...)`, `sendWith(...)`):
  - `queuing shows the records locally at once` — after `queue(db,'ble_readings',…)` `listRecords(db,'dht22_readings',{deviceIds:['d1']})` has the temperature, and `ammonia_readings` the ppm.
  - `a successful send removes the placeholders` — `push` with `{kind:'ok', value:2}` → no `local:` rows left, outbox empty.
  - `placeholders return after reapplyPending` — `reapplyPending(db, await listOutbox(db,'pending'))` keeps exactly one placeholder per table per record.
  - `a refused upload stays in Sync issues` — `{kind:'failed',…}` → outbox row status `failed`.
- [ ] **Step 2: Run** `npx jest src/offline/__tests__/ble-readings.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the op, the send case, the API methods and the label.
- [ ] **Step 4: Run** `npx jest src/offline && npx tsc --noEmit` — Expected: PASS (existing offline tests still green).
- [ ] **Step 5: Commit** `feat(offline): queue Bluetooth readings and sync them to Supabase`

---

### Task 6: Serial key id on the admin device form

**Files:**
- Modify: `src/data/types.ts` (`DeviceInput.serial_id?: string | null`), `app/(admin)/device-form.tsx` (optional field, trimmed, empty → `null`, max 64 chars), `src/i18n/locales/{en,fil,ceb}.ts` if the form uses i18n keys (it currently uses inline English — match the file)

**Interfaces:**
- Consumes: `devices.serial_id` (Task 4). `save_device` already passes `fields` through; confirm `remote.ts` `save_device` and `supabaseApi.saveDevice` send `serial_id` unchanged.

- [ ] **Step 1: Write the failing test** — in `src/features/admin/__tests__/` (or the form's zod schema if extracted to `src/features/admin/forms.ts`): schema accepts `'MANOKTEK-ESP32-001'`, turns `'  '` into `null`, rejects 65 characters.
- [ ] **Step 2: Run** `npx jest src/features/admin` — Expected: FAIL.
- [ ] **Step 3: Implement** the field (label "Serial key id", hint "Printed on the ESP32, e.g. MANOKTEK-ESP32-001").
- [ ] **Step 4: Run** `npx jest src/features/admin && npx tsc --noEmit` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): serial key id on sensor nodes`

---

### Task 7: BLE session, pairings and link controller

**Files:**
- Modify: `package.json` / `package-lock.json` via `npx expo install react-native-ble-plx`; `app.json` plugins: `["react-native-ble-plx", { "isBackgroundEnabled": false, "modes": [], "bluetoothAlwaysPermission": "ManokTek uses Bluetooth to receive readings from your sensor node.", "neverForLocation": true }]`
- Create: `src/features/ble/session.ts` (web stub), `src/features/ble/session.native.ts`, `src/features/ble/pairings.ts`, `src/features/ble/link.ts`
- Test: `src/features/ble/__tests__/link.test.ts`

**Interfaces:**
- Consumes: `parseSample`, constants (Task 2), `WindowCollector` (Task 3), `api.ingestBleReadings` (Task 5).
- Produces:
  ```ts
  // session.ts / session.native.ts
  export interface FoundNode { peripheralId: string; name: string; rssi: number | null }
  export type Radio = 'on' | 'off' | 'unauthorized' | 'unsupported';
  export interface BleSession {
    available: boolean;                       // false on web
    requestPermissions(): Promise<boolean>;   // Android 12+: BLUETOOTH_SCAN + BLUETOOTH_CONNECT; older: ACCESS_FINE_LOCATION
    onRadio(cb: (r: Radio) => void): () => void;
    scan(onFound: (n: FoundNode) => void): () => void;            // filtered by BLE_SERVICE_UUID; returns stop
    connect(peripheralId: string, onMessage: (base64: string) => void, onLost: () => void): Promise<void>;
    disconnect(): Promise<void>;
  }
  export const bleSession: BleSession;

  // pairings.ts — zustand persist on secureStorage (pattern: src/store/preferences.ts)
  export interface Pairing { deviceId: string; peripheralId: string; serial: string | null }
  export const usePairings: { pairing: Pairing | null; pair(p: Pairing): void; forget(): void };

  // link.ts — no React, all effects injected
  export type LinkState = 'idle' | 'scanning' | 'connecting' | 'connected' | 'reconnecting'
                        | 'bluetooth_off' | 'permission_denied' | 'unavailable';
  export interface LinkSnapshot {
    state: LinkState; found: FoundNode[]; lastSample: BleSample | null; lastSampleAt: number | null;
    windowCount: number; badMessages: number; wrongNode: number; uploadError: string | null;
  }
  export interface LinkDeps {
    session: BleSession;
    ingest: (deviceId: string, records: ReadingRecord[]) => Promise<void>;
    now: () => number;
    setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout;
    setInterval: typeof setInterval; clearInterval: typeof clearInterval;
  }
  export function createBleLink(deps: LinkDeps): {
    subscribe(cb: (s: LinkSnapshot) => void): () => void;
    getSnapshot(): LinkSnapshot;
    startScan(): Promise<void>;   // permissions → scan; stops after SCAN_TIMEOUT_MS
    stopScan(): void;
    connect(p: Pairing): Promise<void>;  // auto-reconnects on loss with backoff 2s→30s
    disconnect(): Promise<void>;         // user-initiated: no reconnect
    dispose(): void;
  };
  ```
- Link rules: each message → `parseSample`; failure → `badMessages++`; `sample.serial && pairing.serial && sample.serial !== pairing.serial` → `wrongNode++`, ignored; else `collector.add`. A 10 s interval calls `collector.flush(now())` while connected **or** reconnecting. Closed records → `ingest(pairing.deviceId, records)`; a thrown error sets `uploadError` (records are already queued locally by the offline API, so nothing is retried here).

- [ ] **Step 1: Write the failing tests** with a fake `BleSession` and Jest fake timers:
  - `scan lists nodes and stops after 15 s` — fake emits two nodes; state `scanning` → after 15 000 ms `idle`, `found.length === 2`.
  - `permission refused sets permission_denied`.
  - `a closed window is sent to ingest once` — connect, feed 30 messages over 5 min, advance past the window end → `ingest` called once with 1 record for the paired `deviceId`.
  - `ignores samples whose serial differs` — pairing serial `MANOKTEK-ESP32-001`, message id `MANOKTEK-ESP32-002` → `wrongNode 1`, `windowCount 0`.
  - `bad messages are counted, not fatal`.
  - `reconnects with backoff after the link is lost` — `onLost()` → state `reconnecting`; `connect` retried at 2 s, then 4 s; capped at 30 s.
  - `flush timer closes a window while disconnected` — 10 samples, `onLost()`, advance to window end + 10 s → `ingest` called with one `incomplete` record.
  - `user disconnect does not reconnect`.
- [ ] **Step 2: Run** `npx jest src/features/ble/__tests__/link.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `link.ts` and `pairings.ts`; then install the library, add the config plugin, and write `session.native.ts` (one `BleManager`; `monitorCharacteristicForDevice(id, BLE_SERVICE_UUID, BLE_READING_CHAR_UUID, …)`; request MTU 185 on Android after connect so JSON is not truncated) and the web stub (`available: false`).
- [ ] **Step 4: Run** `npx jest src/features/ble && npx tsc --noEmit && npx expo-doctor` — Expected: PASS; expo-doctor reports no incompatibility for `react-native-ble-plx`. If it does, stop and report — do not switch libraries without the user.
- [ ] **Step 5: Commit** `feat(ble): session, pairing store and link controller`

---

### Task 8: Bluetooth screen and menu entry

**Files:**
- Create: `app/(operator)/bluetooth.tsx`, `src/features/ble/useBle.ts`
- Modify: `app/(operator)/_layout.tsx` (`<Stack.Screen name="bluetooth" options={{ title: t('ble.title') }} />`), `src/features/navigation/SideMenu.tsx` (item `{ label: t('menu.bluetooth'), href: '/bluetooth' }` after Analytics), `src/i18n/locales/{en,fil,ceb}.ts` (`menu.bluetooth`, `ble.*`)
- Test: `src/features/ble/__tests__/BluetoothScreen.test.tsx`

**Interfaces:**
- Consumes: `createBleLink`, `usePairings`, `bleSession` (Task 7), `useNodeStatuses()` from `src/features/dashboard/hooks.ts`, `api.ingestBleReadings`.
- Produces: `useBle(): LinkSnapshot & { startScan, stopScan, pairAndConnect(node: FoundNode, deviceId: string, serial: string | null), disconnect, forget }` — one module-level link instance (`useSyncExternalStore`), auto-connects to the saved pairing on mount.
- Screen states: unavailable (web) → message; `permission_denied` / `bluetooth_off` → message + "Open settings" (`Linking.openSettings()`); not paired → Scan button + found list → tap → node picker (`useNodeStatuses()`; label `device_name · house_name`; serial from that device's `serial_id`) → connect; paired → status card (state, last sample `t / h / nh3`, `windowCount`/30 this window, waiting-to-sync count from `useSyncStatus`, warnings for `badMessages`, `wrongNode`, `uploadError`), Disconnect / Connect and Forget buttons. Use existing components (`Screen`, `Card`, `Button`, `ListRow`, `Banner`, `Text`).
- en copy: `menu.bluetooth 'Bluetooth'`, `ble.title 'Bluetooth sensor'`, `ble.scan 'Scan for sensor'`, `ble.scanning 'Looking for ManokTek sensors…'`, `ble.noneFound 'No ManokTek node found nearby'`, `ble.pickNode 'Which node is this?'`, `ble.connected 'Connected'`, `ble.reconnecting 'Connection lost — reconnecting…'`, `ble.bluetoothOff 'Turn on Bluetooth to connect.'`, `ble.permission 'Allow Bluetooth permission to connect.'`, `ble.openSettings 'Open settings'`, `ble.unavailable 'Bluetooth is not available on web.'`, `ble.samples '%{count} of 30 samples this 5 minutes'`, `ble.waiting '%{count} waiting to sync'`, `ble.badMessages '%{count} messages could not be read'`, `ble.wrongNode 'Readings from a different sensor were ignored'`, `ble.disconnect 'Disconnect'`, `ble.connect 'Connect'`, `ble.forget 'Forget this sensor'`. fil / ceb: translate in the style of the existing locale files.

- [ ] **Step 1: Write the failing tests** (mock `useBle` like other screen tests mock hooks):
  - not paired → shows `Scan for sensor`; pressing it calls `startScan`.
  - found node pressed → node picker lists `node-1 · Bahay 1`; choosing it calls `pairAndConnect(node, deviceId, serial)`.
  - connected → shows `Connected` and `12 of 30 samples this 5 minutes`.
  - `permission_denied` → shows the permission text and `Open settings`.
- [ ] **Step 2: Run** `npx jest src/features/ble/__tests__/BluetoothScreen.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement** `useBle.ts`, the screen, layout, menu entry and strings.
- [ ] **Step 4: Run** `npx jest && npx tsc --noEmit && npm run lint` — Expected: all PASS.
- [ ] **Step 5: Commit** `feat(ble): Bluetooth pairing screen`

---

### Task 9: Whole-branch verification and device check

- [ ] **Step 1: Run** `npm run lint && npm run typecheck && npm test && npm run test:db` — Expected: all PASS.
- [ ] **Step 2: Run** `npx expo prebuild --clean --platform android --no-install` then inspect `android/app/src/main/AndroidManifest.xml` for `BLUETOOTH_SCAN` (with `neverForLocation`) and `BLUETOOTH_CONNECT` — Expected: present. (Generated folder; do not commit hand edits.)
- [ ] **Step 3: Build a development client** (`npx expo run:android` or `eas build --profile development --platform android`) and install.
- [ ] **Step 4: Manual check with the real ESP32 (or nRF Connect advertising the service/characteristic)** — scan finds `MANOKTEK_ESP32`; pair to node; samples counter rises; after the 5-minute boundary a reading appears on the dashboard in airplane mode; turn internet on → Sync banner clears and the row exists in Supabase `dht22_readings`/`ammonia_readings`.
- [ ] **Step 5: Update** `README.md` (new "Bluetooth sensor" section: dev build required, `npm run start:dev`, message format) and commit `docs: Bluetooth sensor setup`.
