-- ManokTek — health alerts for Bluetooth readings
--
-- WiFi nodes (device-api) send their own alerts. Bluetooth nodes only send
-- samples, so nothing raised an alert for them: no pop-up, no push, nothing in
-- the Alerts history — the farmer had to notice the colour of the risk card.
--
-- After every Bluetooth upload we now apply the firmware's standard rule
-- (scripts/simulator/esp32.ts) to the device's validated records:
--   * a parameter alerts once its last alert_settings.standard_confirm_records
--     records are all Moderate/High (one bad 5-minute record is not enough);
--   * once per episode (an episode ends with a Low record), plus once more when
--     it rises from Moderate to High — never for a drop from High to Moderate;
--   * only for a current condition: if the newest record is older than 15
--     minutes (a phone uploading its backlog after being offline) no alert is
--     raised, so nobody gets an urgent push for something that ended hours ago.
-- New rows fire the existing push webhook (alerts_queue_push) and Realtime.

-- Validated records of one parameter since p_since, classified with the
-- current thresholds. Ammonia below the detection limit counts as 0 ppm (safe),
-- as in src/shared/risk/classify.ts.
create or replace function public.ble_parameter_series(
  p_device_id uuid,
  p_parameter public.parameter_type,
  p_since     timestamptz
)
returns table (recorded_at timestamptz, value numeric, reading_id bigint, level public.risk_level)
language sql stable set search_path = ''
as $$
  select s.recorded_at, s.value, s.reading_id, public.classify_value(p_parameter, s.value)
  from (
    select d.recorded_at,
           case when p_parameter = 'temperature' then d.temperature else d.humidity end as value,
           d.id as reading_id
      from public.dht22_readings d
     where p_parameter <> 'ammonia'
       and d.device_id = p_device_id
       and d.validation_status = 'valid'
       and d.recorded_at >= p_since
    union all
    select a.recorded_at,
           case when a.below_detection then 0 else a.ammonia_ppm end,
           a.id
      from public.ammonia_readings a
     where p_parameter = 'ammonia'
       and a.device_id = p_device_id
       and a.validation_status = 'valid'
       and a.recorded_at >= p_since
  ) s;
$$;

create or replace function public.raise_ble_alerts(p_device_id uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  -- Episodes are looked up this far back; a condition that never returns to
  -- Low in a week alerts again once a week rather than never.
  v_since    timestamptz := now() - interval '7 days';
  v_confirm  integer;
  v_device   public.devices;
  v_param    public.parameter_type;
  v_levels   public.risk_level[];
  v_newest   record;
  v_episode  timestamptz;
  v_alerted  public.risk_level;
  v_level    public.risk_level;
  v_safe_min numeric;
  v_issue    text;
  v_n        integer;
  v_count    integer := 0;
begin
  select standard_confirm_records into v_confirm from public.alert_settings where id = 1;
  select * into v_device from public.devices where id = p_device_id;
  if v_device.id is null then
    return 0;
  end if;

  foreach v_param in array enum_range(null::public.parameter_type) loop
    select coalesce(array_agg(s.level order by s.recorded_at desc), '{}')
      into v_levels
      from (select * from public.ble_parameter_series(p_device_id, v_param, v_since)
             order by recorded_at desc limit v_confirm) s;
    continue when coalesce(array_length(v_levels, 1), 0) < v_confirm or 'low' = any (v_levels);

    select * into v_newest
      from public.ble_parameter_series(p_device_id, v_param, v_since)
     order by recorded_at desc limit 1;
    continue when v_newest.recorded_at < now() - interval '15 minutes';
    v_level := v_newest.level;

    select coalesce(max(s.recorded_at), v_since) into v_episode
      from public.ble_parameter_series(p_device_id, v_param, v_since) s
     where s.level = 'low';

    -- Highest alert already raised in this episode (by this rule or by the device).
    select max(a.risk_level) into v_alerted
      from public.alerts a
      left join public.dht22_readings d on d.id = a.dht_reading_id
      left join public.ammonia_readings n on n.id = a.ammonia_reading_id
     where a.device_id = p_device_id
       and a.parameter = v_param
       and a.alert_type = 'health'
       and coalesce(d.recorded_at, n.recorded_at, a.created_at) > v_episode;
    continue when v_alerted is not null and not (v_alerted = 'moderate' and v_level = 'high');

    select t.min_value into v_safe_min
      from public.thresholds t where t.parameter = v_param and t.risk_level = 'low' limit 1;
    v_issue := case
      when v_param = 'temperature' and v_newest.value < v_safe_min then 'Too cold'
      when v_param = 'temperature' then 'Too hot'
      when v_param = 'humidity' and v_newest.value < v_safe_min then 'Air is too dry'
      when v_param = 'humidity' then 'Air is too damp'
      else 'Ammonia is too high'
    end;

    insert into public.alerts (
      device_id, user_id, dht_reading_id, ammonia_reading_id, parameter, risk_level,
      alert_type, observed_value, message, device_ref
    ) values (
      p_device_id,
      v_device.assigned_user_id,
      case when v_param <> 'ammonia' then v_newest.reading_id end,
      case when v_param = 'ammonia' then v_newest.reading_id end,
      v_param,
      v_level,
      'health',
      v_newest.value,
      format('%s — %s in %s section (%s %s).',
             upper(v_level::text), v_issue, initcap(v_device.node_location::text),
             trim_scale(v_newest.value),
             case v_param when 'temperature' then '°C' when 'humidity' then '%' else 'ppm' end),
      format('ble:%s:%s:%s', v_param, v_level, extract(epoch from v_newest.recorded_at)::bigint)
    )
    on conflict (device_id, device_ref) do nothing;
    get diagnostics v_n = row_count;
    v_count := v_count + v_n;
  end loop;

  return v_count;
end;
$$;

revoke execute on function public.ble_parameter_series(uuid, public.parameter_type, timestamptz) from public, anon, authenticated;
revoke execute on function public.raise_ble_alerts(uuid) from public, anon, authenticated;
grant execute on function public.raise_ble_alerts(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- ingest_ble_readings — unchanged from 20261010000001 except the last step,
-- which raises alerts for what was just uploaded.
-- ---------------------------------------------------------------------------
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

  if v_dht + v_nh3 > 0 then
    perform public.raise_ble_alerts(p_device_id);
  end if;

  return v_dht + v_nh3;
end;
$$;

revoke execute on function public.ingest_ble_readings(uuid, jsonb) from anon, public;
grant execute on function public.ingest_ble_readings(uuid, jsonb) to authenticated, service_role;
