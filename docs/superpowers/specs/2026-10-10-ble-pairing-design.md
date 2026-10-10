# Bluetooth (BLE) pairing with the ESP32 node

Date: 2026-10-10 · Status: approved in chat, implemented (heartbeat added after review)

## Goal

The phone pairs with an ESP32 node over Bluetooth Low Energy and receives its
sensor samples directly, with no WiFi on the ESP32. The app turns samples into
the same validated 5-minute records the server already stores, saves them to
the local SQLite database first, and uploads them to Supabase through the
existing offline sync when the phone is online.

The existing WiFi path (`device-api`) is unchanged; both paths can run side by
side because readings are unique per `(device_id, recorded_at)`.

## ESP32 contract (given)

| Item | Value |
|---|---|
| Advertised name | `MANOKTEK_ESP32` |
| Service UUID | `7a6d1001-6b2f-4c8e-9d31-8f2a6b1c0001` |
| Notify/read characteristic | `7a6d1002-6b2f-4c8e-9d31-8f2a6b1c0001` |
| Serial key id (example) | `MANOKTEK-ESP32-001` |

### Message format (assumed until a real sample is provided)

Each notification is one UTF-8 JSON object = one raw sample:

```json
{"id":"MANOKTEK-ESP32-001","t":28.5,"h":65.2,"nh3":12.4}
```

| Key | Meaning | Required |
|---|---|---|
| `id` | serial key id | no — if present it must match the paired node's `serial_id` |
| `t` | temperature °C | yes (`null`/missing = read failure) |
| `h` | relative humidity % | yes (same) |
| `nh3` | ammonia ppm | yes (same) |

All parsing lives in one module (`src/features/ble/payload.ts`); if the real
firmware sends a different format, only that module changes. Messages that do
not parse are counted and ignored, never crash the connection.

Assumed sample rate: one notification about every 10 s (30 per 5-minute window,
matching the reference node logic in `scripts/simulator/esp32.ts`).

## Decisions

| Topic | Decision |
|---|---|
| Upload path | New RPC `ingest_ble_readings` called as the signed-in user (approach 1). The device key never goes on phones. |
| Queue | New outbox op kind `ble_readings` on the existing `SyncEngine` (retry, backoff, Sync issues screen reused). |
| Records | App groups samples into 5-minute windows (window end = `recorded_at`) using the firmware rules: drop invalid/out-of-range/frozen samples, median of valid, `valid` if ≥ 24, `incomplete` if 1–23, `invalid` if 0. |
| Shared rules | `validateWindow`/`median` move from `scripts/simulator/esp32.ts` to `src/shared/risk/window.ts`; the simulator imports them from there. |
| Device identity | User picks the node (device) once when pairing; the link BLE peripheral id → device id is stored locally. New nullable `devices.serial_id` (unique) is edited in the admin device form and checked against the message `id` when both are present. |
| Library | `react-native-ble-plx` with its Expo config plugin (version chosen to match Expo SDK 58 during planning). Requires a development build; Expo Go no longer supports this screen. |
| Platforms | Android and iOS. Web shows "Bluetooth is not available on web". |
| Lifetime | Foreground only. Auto-reconnect while the app is open; no background BLE. |

## Out of scope

- Alerts, actuator logs or device events from Bluetooth data (readings only).
- Sending fan/lamp commands or configuration to the ESP32 over Bluetooth.
- Background collection when the app is closed.
- WiFi provisioning over Bluetooth.

## Architecture

```
ESP32 ──notify──► BleSession (ble-plx)
                    │ payload.ts: bytes → Sample | error
                    ▼
                  WindowCollector: samples per 5-min window → ReadingRecord
                    │ window closed
                    ▼
                  offlineApi.ingestBleReadings(deviceId, records)
                    ├─ SQLite: placeholder rows in dht22_readings / ammonia_readings
                    └─ outbox: kind 'ble_readings'
                                │ SyncEngine push (online)
                                ▼
                  rpc ingest_ble_readings(p_device_id, p_records)
                                │ next pull replaces placeholders with server rows
```

### Units

`src/features/ble/`:

- `constants.ts` — name, service and characteristic UUIDs.
- `payload.ts` — `parseSample(base64 | string) → { ok: true, sample } | { ok: false, reason }`. Pure.
- `collector.ts` — `WindowCollector`: `add(sample, at)` returns closed windows as
  `ReadingRecord[]`; `flush(now)` closes a window whose end has passed. Pure, clock injected.
- `pairings.ts` — local store of `{ peripheralId, deviceId, name }` (zustand +
  the existing storage helper), one pairing per device.
- `session.ts` — thin wrapper around `BleManager`: permissions, scan (filtered by
  service UUID), connect, monitor characteristic, disconnect, reconnect with
  backoff. Only module that imports `react-native-ble-plx`; a web stub exports
  "unavailable".
- `useBle.ts` — React hook exposing state (`idle | scanning | connecting |
  connected | disconnected | unavailable | permission_denied`), found devices,
  last sample, samples in the current window, parse error count.

`src/offline/`:

- `outbox.ts` — add `ble_readings: { deviceId: string; records: ReadingRecord[] }`.
- `ops.ts` — `applyLocal` writes placeholder reading rows (id
  `local:<client_id>:<recorded_at>`, so `reapplyPending` restores them after a pull); `applyServerResult` removes them.
- `remote.ts` — sends `ble_readings` via `rpc('ingest_ble_readings')`.

`src/data/` — `ingestBleReadings` on `ManokApi` (native: offline API; web: not supported).

Screens:

- `app/(operator)/bluetooth.tsx` — scan / found list / pick node / status card
  (connection state, last sample, samples this window, records waiting to sync),
  disconnect and forget. Entry in the side menu. Strings in en / fil / ceb.
- `app/(admin)/device-form.tsx` — new optional "Serial key id" field.

### Database (new migration)

```sql
alter table public.devices add column serial_id text unique;

create function public.ingest_ble_readings(p_device_id uuid, p_records jsonb)
returns integer  -- rows inserted
language plpgsql security definer set search_path = '' ...
```

- Requires `is_active_user()` and `can_access_device(p_device_id)`, else raises
  `42501`.
- At most 288 records per call (one day); each record validated like
  `device-api` (`recorded_at` not more than 5 min in the future, status enum,
  `valid_samples` 0–30, value ranges).
- Inserts into `dht22_readings` and `ammonia_readings` with
  `on conflict (device_id, recorded_at) do nothing`.
- Also refuses (`22023`) records not on a 5-minute boundary, values outside the
  sensor ranges, and valid samples outside 0–30.
- Does **not** touch `devices.last_seen`/`status`: queued records can arrive long
  after the node went away.
- `ble_heartbeat(p_device_id)` (same access check) keeps a Bluetooth node online:
  the phone calls it every 60 s while connected and online (the server marks a
  node offline after `offline_timeout_minutes`, default 3). Like the `device-api`
  heartbeat it sets `last_seen = now()`, `online`, and when the node was offline
  closes the open `disconnected` event and logs `reconnected`.
- `serial_id` is added to the `touch_device_config` comparison so admin edits
  keep conflict detection.

## Error handling

| Situation | Behaviour |
|---|---|
| Bluetooth off / permission denied | Status card explains and offers "Open settings". |
| No device found in 15 s | Scan stops; "No ManokTek node found nearby". |
| Connection lost | State `disconnected`, reconnect at 2 s, 4 s … 30 s while the screen or app is open; the open window keeps its samples. |
| Message cannot be parsed | Ignored, error count shown. |
| Message `id` ≠ paired node `serial_id` | Sample ignored, warning on the status card. |
| Upload refused (no access, invalid) | Existing "Sync issues" screen, with a `ble_readings` label. |
| Offline | Records stay in the outbox and local tables; sent on reconnect. |

## Testing

- Jest: `payload.ts` (valid, missing fields, bad JSON, base64), `collector.ts`
  (window boundaries, 24-of-30 rule, frozen sensor, flush), `ops`/`push` for
  `ble_readings` with the in-memory DB.
- `scripts/db-test`: `ingest_ble_readings` — access check, duplicate replay
  inserts nothing, `last_seen` update, limit and validation errors.
- Manual: real phone + ESP32 (or nRF Connect as a fake peripheral) on a
  development build.
- `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:db`.
