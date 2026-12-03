-- The node's own ammonia warning level (LOW / MODERATE / HIGH, or a diagnostic
-- such as CALIBRATING) was the one packet field not kept with each raw sample.
alter table public.sensor_samples
  add column ammonia_warning text check (char_length(ammonia_warning) between 1 and 20);

create or replace function public.ingest_ble_samples(p_device_id uuid, p_samples jsonb)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_count integer;
begin
  if not public.is_active_user() or not public.can_access_device(p_device_id) then
    raise exception 'No access to this sensor node' using errcode = '42501';
  end if;
  if jsonb_typeof(p_samples) is distinct from 'array' then
    raise exception 'Samples must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_samples) not between 1 and 288 then
    raise exception 'Send between 1 and 288 samples per upload' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_populate_recordset(null::public.sensor_samples, p_samples)
    where recorded_at is null or not isfinite(recorded_at) or recorded_at > now() + interval '5 minutes'
  ) then
    raise exception 'Each sample needs a valid time, no more than 5 minutes in the future' using errcode = '22023';
  end if;

  insert into public.sensor_samples (
    device_id, recorded_at, temperature, humidity, ammonia_ppm, ammonia_estimated,
    ammonia_raw_adc, ammonia_warning, light_raw_adc, is_dark, fan_on, bulb_on, fan_manual, bulb_manual
  )
  select p_device_id, recorded_at, temperature, humidity, ammonia_ppm, ammonia_estimated,
         ammonia_raw_adc, ammonia_warning, light_raw_adc, is_dark, fan_on, bulb_on, fan_manual, bulb_manual
  from jsonb_populate_recordset(null::public.sensor_samples, p_samples)
  order by recorded_at
  on conflict (device_id, recorded_at) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
