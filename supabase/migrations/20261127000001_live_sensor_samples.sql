-- Raw, ten-second Bluetooth observations. Five-minute validated health records
-- remain in dht22_readings/ammonia_readings and keep their existing alert rules.
create table public.sensor_samples (
  id bigint generated always as identity primary key,
  device_id uuid not null references public.devices(id) on delete restrict,
  recorded_at timestamptz not null,
  received_at timestamptz not null default now(),
  temperature numeric check (temperature between -40 and 80),
  humidity numeric check (humidity between 0 and 100),
  ammonia_ppm numeric check (ammonia_ppm between 0 and 500),
  ammonia_estimated boolean,
  ammonia_raw_adc integer check (ammonia_raw_adc between 0 and 4095),
  light_raw_adc integer check (light_raw_adc between 0 and 4095),
  is_dark boolean,
  fan_on boolean,
  bulb_on boolean,
  fan_manual boolean,
  bulb_manual boolean,
  unique (device_id, recorded_at)
);

alter table public.sensor_samples enable row level security;
revoke all on public.sensor_samples from anon, authenticated;
grant select on public.sensor_samples to authenticated;
grant all on public.sensor_samples to service_role;
create policy "samples: read assigned" on public.sensor_samples
  for select to authenticated
  using (public.is_active_user() and public.can_access_device(device_id));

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
    ammonia_raw_adc, light_raw_adc, is_dark, fan_on, bulb_on, fan_manual, bulb_manual
  )
  select p_device_id, recorded_at, temperature, humidity, ammonia_ppm, ammonia_estimated,
         ammonia_raw_adc, light_raw_adc, is_dark, fan_on, bulb_on, fan_manual, bulb_manual
  from jsonb_populate_recordset(null::public.sensor_samples, p_samples)
  order by recorded_at
  on conflict (device_id, recorded_at) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.ingest_ble_samples(uuid, jsonb) from anon, public;
grant execute on function public.ingest_ble_samples(uuid, jsonb) to authenticated, service_role;
alter publication supabase_realtime add table public.sensor_samples;
