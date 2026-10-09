# Offline-first local storage with Supabase sync

Date: 2026-10-08 · Status: approved in chat, implemented

## Goal

The mobile app (Android/iOS) keeps working without internet. Screens read from a
local SQLite database; changes made offline are queued and sent to Supabase
automatically when the phone is back online. Supabase stays the source of truth.
Web stays online-only (expo-sqlite web support is alpha).

## Decisions

| Topic | Decision |
|---|---|
| Offline actions | Acknowledge alerts, profile/preferences, admin edits (houses, devices, calibration, thresholds, alert settings), fan/lamp commands |
| Online-only | Sign in/up, password reset, user management (`admin-users` function), rotate device key, push-token registration, profile list for admins |
| Old commands | Dropped if queued more than `alert_settings.offline_command_max_minutes` (default 10) ago; enforced on the phone **and** in the `prepare_actuator_command` trigger. A newer queued command for the same actuator replaces an older queued one. |
| Conflicts (admin edits) | Optimistic concurrency on `updated_at` (`config_updated_at` for devices, max `updated_at` per parameter for thresholds). On mismatch the user chooses **Keep theirs / Use mine**. |
| Offline data | Last 7 days of readings, alerts, actuator logs, device events, commands (8 days kept so the 7-day trend is complete) |
| Approach | Custom sync on `expo-sqlite` behind the existing `ManokApi` interface (no extra service) |

## Architecture

```
Screens / hooks ── React Query ── ManokApi
                                    ├─ web:    supabaseApi (unchanged)
                                    └─ native: offlineApi
                                                ├─ reads  → SQLite `records`
                                                └─ writes → SQLite + `outbox`
SyncEngine: push outbox → pull changes → re-apply pending changes
Triggers: sign-in, back online, app foreground, Realtime change, every 60 s
```

`src/offline/`:

- `db.ts` — `LocalDb` interface, local schema, record helpers.
- `expo-db.native.ts` / `expo-db.ts` — expo-sqlite adapter / web stub.
- `tables.ts` — what is pulled: snapshot tables (fully replaced each pull:
  own profile, houses, devices, thresholds, alert settings, `latest_node_status`,
  `latest_actuator_state`) and incremental tables (readings by `received_at`;
  alerts, actuator logs, device events, commands by `updated_at`), 1000-row pages,
  2-minute cursor overlap, idempotent upserts.
- `pull.ts` — download + prune older than the window.
- `ops.ts` — every offline change kind: payload, optimistic local apply, and
  "already applied?" comparison used to tell a lost response from a real conflict.
- `outbox.ts` — queue storage, command collapsing.
- `push.ts` — send in order; network/5xx/expired-JWT → retry with backoff and stop;
  everything else → `failed`; version mismatch → `conflict`.
- `remote.ts` — the Supabase calls and error classification.
- `engine.ts` — one sync at a time, re-runs if asked during a run, emits change events.
- `trends.ts` — day/week trend buckets computed locally (same as `get_trends`).

## Supabase changes (`20261008000001_offline_sync.sql`)

- `actuator_commands`: `client_id uuid unique`, `client_queued_at`, `updated_at`;
  trigger rejects commands older than the limit (`MTEXP`) or from a clock > 5 min ahead.
- `alert_settings.offline_command_max_minutes` (1–120, default 10).
- `updated_at` + touch trigger on `poultry_houses`, `alerts`, `device_events`,
  `actuator_commands`; `updated_at` on `actuator_logs`; `devices.config_updated_at`
  bumped only when admin-editable columns change (heartbeats don't cause conflicts).
- `replace_thresholds(p_parameter, p_bands, p_expected_updated_at)` raises `MTCNF` on mismatch.
- Indexes for the sync cursors.

## Behaviour

- Write while online: change is queued and sent immediately; server errors are
  shown as before. Network failure → stays queued, UI shows the local result.
- Write while offline: local result immediately; "N changes waiting to sync" banner.
- Background failures/conflicts appear in the **Sync issues** screen.
- Sign-out warns when changes are unsynced, then erases the local database.
- A different account signing in on the same phone starts from an empty database.

## Testing

Jest against real SQLite (`node:sqlite`, Node ≥ 22) for outbox/push rules, pull
merge/prune, trends. Migration checked with `supabase db reset`. Manual airplane-mode
test on a phone (see the implementation summary).
