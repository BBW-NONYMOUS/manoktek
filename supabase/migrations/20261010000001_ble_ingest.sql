-- ManokTek — readings received by the phone over Bluetooth
--
-- An ESP32 without WiFi sends samples to the app over BLE; the app builds the
-- same validated 5-minute records the firmware would and uploads them as the
-- signed-in user. Users still cannot write reading tables directly: this RPC
-- checks access to the device and inserts with the definer's rights.

-- ---------------------------------------------------------------------------
-- Serial key id printed on the node (e.g. MANOKTEK-ESP32-001); the app checks
-- it against the id in each Bluetooth message.
-- ---------------------------------------------------------------------------
alter table public.devices add column serial_id text unique;

create or replace function public.touch_device_config()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if (new.device_name, new.house_id, new.assigned_user_id, new.node_location,
      new.temp_offset, new.humidity_offset, new.mq137_r0, new.mq137_curve_a, new.mq137_curve_b,
      new.calibration_notes, new.calibrated_at, new.calibrated_by, new.serial_id)
     is distinct from
     (old.device_name, old.house_id, old.assigned_user_id, old.node_location,
      old.temp_offset, old.humidity_offset, old.mq137_r0, old.mq137_curve_a, old.mq137_curve_b,
      old.calibration_notes, old.calibrated_at, old.calibrated_by, old.serial_id) then
    new.config_updated_at := now();
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- ingest_ble_readings — same record shape and rules as device-api `sync`.
-- Duplicates (device_id, recorded_at) are ignored, so retries and the WiFi
-- path uploading the same window never double-count. Returns rows inserted.
-- It does not touch devices.last_seen/status: queued records can arrive long
-- after the node went away. Liveness comes from ble_heartbeat below.
-- ---------------------------------------------------------------------------
create type public.ble_reading_record as (
  recorded_at           timestamptz,
  temperature           numeric,
  humidity              numeric,
  dht_status            public.validation_status,
  dht_valid_samples     smallint,
  ammonia_ppm           numeric,
  below_detection       boolean,
  ammonia_status        public.validation_status,
  ammonia_valid_samples smallint
);

create or replace function public.ingest_ble_readings(p_device_id uuid, p_records jsonb)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_count   integer;
  v_dht     integer;
  v_nh3     integer;
begin
  if not public.is_active_user() or not public.can_access_device(p_device_id) then
    raise exception 'No access to this sensor node' using errcode = '42501';
  end if;

  if jsonb_typeof(p_records) is distinct from 'array' then
    raise exception 'Records must be an array' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_records);
  if v_count = 0 or v_count > 288 then
    raise exception 'Send between 1 and 288 records per upload' using errcode = '22023';
  end if;

  if exists (select 1 from jsonb_populate_recordset(null::public.ble_reading_record, p_records) where recorded_at is null or dht_status is null or ammonia_status is null) then
    raise exception 'Each record needs recorded_at, dht_status and ammonia_status' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_populate_recordset(null::public.ble_reading_record, p_records) where recorded_at > now() + interval '5 minutes') then
    raise exception 'A record is in the future (check the phone clock)' using errcode = '22023';
  end if;
  -- Records are whole wall-clock 5-minute windows (the app aligns them).
  if exists (select 1 from jsonb_populate_recordset(null::public.ble_reading_record, p_records)
             where extract(epoch from recorded_at)::numeric % 300 <> 0) then
    raise exception 'Each record must end on a 5-minute boundary' using errcode = '22023';
  end if;
  -- Physical sensor ranges (src/shared/risk/window.ts SENSOR_RANGE) and 30 samples per window.
  if exists (select 1 from jsonb_populate_recordset(null::public.ble_reading_record, p_records)
             where temperature not between -40 and 80
                or humidity not between 0 and 100
                or ammonia_ppm not between 0 and 500) then
    raise exception 'A value is outside the sensor range' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_populate_recordset(null::public.ble_reading_record, p_records)
             where dht_valid_samples not between 0 and 30
                or ammonia_valid_samples not between 0 and 30) then
    raise exception 'Valid samples must be between 0 and 30' using errcode = '22023';
  end if;

  insert into public.dht22_readings (device_id, temperature, humidity, validation_status, valid_samples, recorded_at)
  select p_device_id,
         case when dht_status = 'invalid' then null else temperature end,
         case when dht_status = 'invalid' then null else humidity end,
         dht_status, dht_valid_samples, recorded_at
  from jsonb_populate_recordset(null::public.ble_reading_record, p_records)
  order by recorded_at
  on conflict (device_id, recorded_at) do nothing;
  get diagnostics v_dht = row_count;

  insert into public.ammonia_readings (device_id, ammonia_ppm, below_detection, validation_status, valid_samples, recorded_at)
  select p_device_id,
         case when ammonia_status = 'invalid' then null else ammonia_ppm end,
         ammonia_status <> 'invalid' and coalesce(below_detection, coalesce(ammonia_ppm, 0) < 5),
         ammonia_status, ammonia_valid_samples, recorded_at
  from jsonb_populate_recordset(null::public.ble_reading_record, p_records)
  order by recorded_at
  on conflict (device_id, recorded_at) do nothing;
  get diagnostics v_nh3 = row_count;

  return v_dht + v_nh3;
end;
$$;

revoke execute on function public.ingest_ble_readings(uuid, jsonb) from anon, public;
grant execute on function public.ingest_ble_readings(uuid, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- ble_heartbeat — the phone calls this about every minute while connected to
-- the node over Bluetooth. Same as the device-api heartbeat: last_seen = now,
-- online, and when the node was offline, close the open "disconnected" event
-- and log "reconnected" (run_maintenance marks silent nodes offline).
-- ---------------------------------------------------------------------------
create or replace function public.ble_heartbeat(p_device_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_was public.device_status;
begin
  if not public.is_active_user() or not public.can_access_device(p_device_id) then
    raise exception 'No access to this sensor node' using errcode = '42501';
  end if;

  select status into v_was from public.devices where id = p_device_id for update;
  update public.devices set last_seen = now(), status = 'online' where id = p_device_id;

  if v_was = 'offline' then
    update public.device_events
       set ended_at = now()
     where id = (select id from public.device_events
                  where device_id = p_device_id and event_type = 'disconnected' and ended_at is null
                  order by started_at desc limit 1);
    insert into public.device_events (device_id, event_type, details, started_at)
    values (p_device_id, 'reconnected', 'Back online (Bluetooth)', now());
  end if;
end;
$$;

revoke execute on function public.ble_heartbeat(uuid) from anon, public;
grant execute on function public.ble_heartbeat(uuid) to authenticated, service_role;
