-- ManokTek — core schema
-- Translates the paper's MySQL-style ERD into idiomatic Postgres:
-- snake_case, uuid/identity keys, timestamptz, enums, and Supabase Auth
-- (auth.users) instead of a custom password table.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Enums (kept in sync with src/shared/risk/types.ts and src/data/types.ts)
-- ---------------------------------------------------------------------------
create type public.user_role as enum ('admin', 'operator');
create type public.house_classification as enum ('backyard', 'small', 'medium');
create type public.node_location as enum ('center', 'front', 'middle', 'rear');
create type public.device_status as enum ('online', 'offline');
create type public.validation_status as enum ('valid', 'invalid', 'incomplete');
create type public.parameter_type as enum ('temperature', 'humidity', 'ammonia');
-- Declaration order matters: low < moderate < high, so greatest()/order by work.
create type public.risk_level as enum ('low', 'moderate', 'high');
create type public.alert_type as enum ('health', 'device', 'conflict', 'actuator');
create type public.alert_status as enum ('unread', 'acknowledged');
create type public.actuator_type as enum ('exhaust_fan', 'heat_lamp', 'led_light');
create type public.actuator_action as enum ('on', 'off');
create type public.trigger_source as enum ('automatic', 'manual');
create type public.command_status as enum ('pending', 'executed', 'failed', 'expired');
create type public.device_event_type as enum (
  'boot', 'disconnected', 'reconnected', 'sensor_fault', 'sensor_recovered',
  'sync_completed', 'sync_failed', 'data_gap'
);

-- ---------------------------------------------------------------------------
-- profiles (replaces tbl_users — no password hash; Supabase Auth owns that)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id               uuid primary key references auth.users (id) on delete cascade,
  username         text not null unique check (char_length(username) between 3 and 40),
  full_name        text,
  email            text not null,
  contact_number   text,
  role             public.user_role not null default 'operator',
  is_active        boolean not null default true,
  -- notification preferences (High alerts are always delivered)
  notify_moderate  boolean not null default true,
  notify_device    boolean not null default true,
  language         text not null default 'en' check (language in ('en', 'fil', 'ceb')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- poultry_houses (new — groups one or more sensor nodes)
-- ---------------------------------------------------------------------------
create table public.poultry_houses (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  classification  public.house_classification not null,
  length_m        numeric(7, 2) not null check (length_m > 0),
  width_m         numeric(7, 2) not null check (width_m > 0),
  floor_area_m2   numeric(10, 2) generated always as (length_m * width_m) stored,
  chick_count     integer not null default 0 check (chick_count between 0 and 20000),
  location        text,
  created_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- devices (ESP32 sensor nodes) + calibration
-- ---------------------------------------------------------------------------
create table public.devices (
  id                 uuid primary key default gen_random_uuid(),
  device_name        text not null unique,
  house_id           uuid not null references public.poultry_houses (id) on delete restrict,
  assigned_user_id   uuid references public.profiles (id) on delete set null,
  node_location      public.node_location not null default 'center',
  status             public.device_status not null default 'offline',
  last_seen          timestamptz,
  firmware_version   text,
  -- DHT22 offsets, added to raw readings on the device
  temp_offset        numeric(5, 2) not null default 0,
  humidity_offset    numeric(5, 2) not null default 0,
  -- MQ-137 curve: ppm = a * (Rs/R0)^b
  mq137_r0           numeric(10, 4) not null default 1 check (mq137_r0 > 0),
  mq137_curve_a      numeric(10, 4) not null default 102.2,
  mq137_curve_b      numeric(10, 4) not null default -2.473,
  calibration_notes  text,
  calibrated_at      timestamptz,
  calibrated_by      uuid references public.profiles (id) on delete set null,
  created_at         timestamptz not null default now(),
  -- one node per position per house (Front/Middle/Rear, or a single Center)
  unique (house_id, node_location)
);

-- Device credentials live in their own table with RLS and NO client policies,
-- so the hash can never be selected through the public API.
create table public.device_credentials (
  device_id   uuid primary key references public.devices (id) on delete cascade,
  key_hash    text not null,
  rotated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Readings — one validated 5-minute record per row (median of ≥24/30 samples)
-- The paper's unique (device_id, sensor_type, recorded_at) is enforced per
-- sensor table; the ESP32 offline queue upserts on it, so replays never duplicate.
-- The unique index also serves (device_id, recorded_at desc) scans.
-- ---------------------------------------------------------------------------
create table public.dht22_readings (
  id                 bigint generated always as identity primary key,
  device_id          uuid not null references public.devices (id) on delete cascade,
  temperature        numeric(5, 2),
  humidity           numeric(5, 2),
  validation_status  public.validation_status not null,
  valid_samples      smallint check (valid_samples between 0 and 30),
  recorded_at        timestamptz not null,
  received_at        timestamptz not null default now(),
  constraint dht22_readings_unique unique (device_id, recorded_at),
  constraint dht22_valid_has_values
    check (validation_status <> 'valid' or (temperature is not null and humidity is not null))
);
create index dht22_readings_device_time_idx on public.dht22_readings (device_id, recorded_at desc);

create table public.ammonia_readings (
  id                 bigint generated always as identity primary key,
  device_id          uuid not null references public.devices (id) on delete cascade,
  ammonia_ppm        numeric(6, 2),
  below_detection    boolean not null default false,
  validation_status  public.validation_status not null,
  valid_samples      smallint check (valid_samples between 0 and 30),
  recorded_at        timestamptz not null,
  received_at        timestamptz not null default now(),
  constraint ammonia_readings_unique unique (device_id, recorded_at),
  constraint ammonia_valid_has_value
    check (validation_status <> 'valid' or ammonia_ppm is not null or below_detection)
);
create index ammonia_readings_device_time_idx on public.ammonia_readings (device_id, recorded_at desc);

-- ---------------------------------------------------------------------------
-- thresholds — contiguous bands per parameter (see src/shared/risk/defaults.ts)
-- A value on a shared edge belongs to the LOWER-risk band.
-- ---------------------------------------------------------------------------
create table public.thresholds (
  id          bigint generated always as identity primary key,
  parameter   public.parameter_type not null,
  risk_level  public.risk_level not null,
  min_value   numeric(6, 2),
  max_value   numeric(6, 2),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references public.profiles (id) on delete set null,
  check (min_value is null or max_value is null or min_value < max_value)
);
create index thresholds_parameter_idx on public.thresholds (parameter);

-- ---------------------------------------------------------------------------
-- alerts
-- ---------------------------------------------------------------------------
create table public.alerts (
  id                  bigint generated always as identity primary key,
  device_id           uuid not null references public.devices (id) on delete cascade,
  user_id             uuid references public.profiles (id) on delete set null,
  dht_reading_id      bigint references public.dht22_readings (id) on delete cascade,
  ammonia_reading_id  bigint references public.ammonia_readings (id) on delete cascade,
  parameter           public.parameter_type,
  risk_level          public.risk_level not null,
  alert_type          public.alert_type not null,
  -- Critical = High confirmed by the fast rule (3 raw readings within ~30 s).
  -- Those fire before a 5-minute record exists, so they carry observed_value instead.
  is_critical         boolean not null default false,
  observed_value      numeric(6, 2),
  message             text not null,
  status              public.alert_status not null default 'unread',
  device_ref          text, -- idempotency key from the ESP32 offline queue
  pushed_at           timestamptz,
  acknowledged_at     timestamptz,
  acknowledged_by     uuid references public.profiles (id) on delete set null,
  created_at          timestamptz not null default now(),
  constraint alerts_device_ref_unique unique (device_id, device_ref),
  constraint health_alert_has_reading check (
    alert_type <> 'health' or is_critical
    or dht_reading_id is not null or ammonia_reading_id is not null
  )
);
create index alerts_device_time_idx on public.alerts (device_id, created_at desc);
create index alerts_user_status_idx on public.alerts (user_id, status);

-- ---------------------------------------------------------------------------
-- actuator_commands (new — remote manual override queue)
-- ---------------------------------------------------------------------------
create table public.actuator_commands (
  id              bigint generated always as identity primary key,
  device_id       uuid not null references public.devices (id) on delete cascade,
  actuator_type   public.actuator_type not null,
  action          public.actuator_action not null,
  requested_by    uuid not null references public.profiles (id),
  status          public.command_status not null default 'pending',
  override_until  timestamptz, -- automatic control resumes after this (null for LED: manual only)
  error_message   text,
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null default now() + interval '60 seconds',
  executed_at     timestamptz
);
create index actuator_commands_poll_idx on public.actuator_commands (device_id, status, created_at);

-- ---------------------------------------------------------------------------
-- actuator_logs — every actuator change, automatic or manual
-- ---------------------------------------------------------------------------
create table public.actuator_logs (
  id              bigint generated always as identity primary key,
  device_id       uuid not null references public.devices (id) on delete cascade,
  actuator_type   public.actuator_type not null,
  action          public.actuator_action not null,
  trigger_source  public.trigger_source not null,
  user_id         uuid references public.profiles (id) on delete set null,
  command_id      bigint references public.actuator_commands (id) on delete set null,
  reason          text,
  executed_at     timestamptz not null,
  constraint actuator_logs_unique unique (device_id, actuator_type, executed_at)
);
create index actuator_logs_device_time_idx on public.actuator_logs (device_id, executed_at desc);

-- ---------------------------------------------------------------------------
-- alert_settings (new — single row, admin-configurable)
-- ---------------------------------------------------------------------------
create table public.alert_settings (
  id                             smallint primary key default 1 check (id = 1),
  notification_interval_minutes  integer not null default 15 check (notification_interval_minutes between 1 and 1440),
  standard_confirm_records       integer not null default 2 check (standard_confirm_records between 1 and 12),
  critical_confirm_readings      integer not null default 3 check (critical_confirm_readings between 2 and 10),
  critical_window_seconds        integer not null default 30 check (critical_window_seconds between 10 and 300),
  push_moderate                  boolean not null default true,
  offline_timeout_minutes        integer not null default 3 check (offline_timeout_minutes between 1 and 60),
  command_timeout_seconds        integer not null default 60 check (command_timeout_seconds between 10 and 600),
  manual_override_minutes        integer not null default 30 check (manual_override_minutes between 1 and 1440),
  min_run_minutes                integer not null default 5 check (min_run_minutes between 0 and 60),
  temp_hysteresis                numeric(4, 2) not null default 1.0 check (temp_hysteresis >= 0),
  humidity_hysteresis            numeric(4, 2) not null default 3.0 check (humidity_hysteresis >= 0),
  ammonia_hysteresis             numeric(4, 2) not null default 2.0 check (ammonia_hysteresis >= 0),
  updated_at                     timestamptz not null default now(),
  updated_by                     uuid references public.profiles (id) on delete set null
);
insert into public.alert_settings (id) values (1);

-- ---------------------------------------------------------------------------
-- push_tokens (new)
-- ---------------------------------------------------------------------------
create table public.push_tokens (
  id               bigint generated always as identity primary key,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  expo_push_token  text not null unique,
  platform         text not null check (platform in ('android', 'ios', 'web')),
  updated_at       timestamptz not null default now()
);
create index push_tokens_user_idx on public.push_tokens (user_id);

-- ---------------------------------------------------------------------------
-- device_events (new — disconnections, sensor faults, sync records, data gaps)
-- ---------------------------------------------------------------------------
create table public.device_events (
  id          bigint generated always as identity primary key,
  device_id   uuid not null references public.devices (id) on delete cascade,
  event_type  public.device_event_type not null,
  details     text,
  started_at  timestamptz not null default now(),
  ended_at    timestamptz,
  device_ref  text,
  created_at  timestamptz not null default now(),
  constraint device_events_device_ref_unique unique (device_id, device_ref)
);
create index device_events_device_time_idx on public.device_events (device_id, started_at desc);
