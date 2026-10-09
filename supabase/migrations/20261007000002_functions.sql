-- ManokTek — helper functions, triggers, views and RPCs

-- ---------------------------------------------------------------------------
-- Access helpers (SECURITY DEFINER so RLS policies can call them without
-- recursing into the profiles/devices policies themselves)
-- ---------------------------------------------------------------------------
create or replace function public.is_active_user()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and is_active);
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles where id = auth.uid() and role = 'admin' and is_active
  );
$$;

create or replace function public.can_access_device(p_device_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_admin() or exists (
    select 1
    from public.devices d
    join public.profiles p on p.id = d.assigned_user_id
    where d.id = p_device_id and p.id = auth.uid() and p.is_active
  );
$$;

create or replace function public.can_access_house(p_house_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_admin() or exists (
    select 1
    from public.devices d
    join public.profiles p on p.id = d.assigned_user_id
    where d.house_id = p_house_id and p.id = auth.uid() and p.is_active
  );
$$;

-- ---------------------------------------------------------------------------
-- Risk classification — same semantics as src/shared/risk/classify.ts:
-- the lowest-risk band containing the value wins; uncovered values fail safe (High).
-- ---------------------------------------------------------------------------
create or replace function public.classify_value(p_parameter public.parameter_type, p_value numeric)
returns public.risk_level
language sql stable set search_path = ''
as $$
  select case
    when p_value is null then null
    else coalesce(
      (select t.risk_level
         from public.thresholds t
        where t.parameter = p_parameter
          and (t.min_value is null or p_value >= t.min_value)
          and (t.max_value is null or p_value <= t.max_value)
        order by t.risk_level asc
        limit 1),
      'high'::public.risk_level)
  end;
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

-- New auth user → profile. Role comes from app_metadata, which only the
-- service role (admin-users Edge Function) can set, so users cannot self-promote.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, username, email, full_name, contact_number, role)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'username', ''),
             split_part(new.email, '@', 1) || '_' || substr(new.id::text, 1, 4)),
    new.email,
    new.raw_user_meta_data ->> 'full_name',
    new.raw_user_meta_data ->> 'contact_number',
    coalesce((new.raw_app_meta_data ->> 'role')::public.user_role, 'operator')
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.touch_updated_at()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();
create trigger alert_settings_touch before update on public.alert_settings
  for each row execute function public.touch_updated_at();

-- Remote override: validate and stamp every new command server-side so the
-- app cannot forge status, timestamps or requester.
create or replace function public.prepare_actuator_command()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_status   public.device_status;
  v_settings public.alert_settings;
begin
  select status into v_status from public.devices where id = new.device_id;
  if v_status is distinct from 'online' then
    raise exception 'This sensor node is offline. Remote control is unavailable until it reconnects.'
      using errcode = 'P0001';
  end if;

  select * into v_settings from public.alert_settings where id = 1;

  new.requested_by   := coalesce(auth.uid(), new.requested_by);
  new.status         := 'pending';
  new.created_at     := now();
  new.executed_at    := null;
  new.error_message  := null;
  new.expires_at     := now() + make_interval(secs => v_settings.command_timeout_seconds);
  -- LED is manual-only, so it has no automatic control to resume.
  new.override_until := case
    when new.actuator_type = 'led_light' then null
    else now() + make_interval(mins => v_settings.manual_override_minutes)
  end;

  -- A newer command for the same actuator supersedes any still-pending one.
  update public.actuator_commands
     set status = 'expired', error_message = 'Replaced by a newer command'
   where device_id = new.device_id
     and actuator_type = new.actuator_type
     and status = 'pending';

  return new;
end;
$$;

create trigger actuator_commands_prepare
  before insert on public.actuator_commands
  for each row execute function public.prepare_actuator_command();

-- Acknowledging an alert records who and when.
create or replace function public.stamp_alert_ack()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.status = 'acknowledged' and old.status is distinct from 'acknowledged' then
    new.acknowledged_at := now();
    new.acknowledged_by := auth.uid();
  elsif new.status = 'unread' then
    new.acknowledged_at := null;
    new.acknowledged_by := null;
  end if;
  return new;
end;
$$;

create trigger alerts_stamp_ack before update of status on public.alerts
  for each row execute function public.stamp_alert_ack();

-- ---------------------------------------------------------------------------
-- Views (security_invoker so the caller's RLS applies)
-- ---------------------------------------------------------------------------

-- Latest VALID reading per node, per-parameter risk and overall risk
-- (max aggregation), plus the raw status of the newest record for device health.
create or replace view public.latest_node_status
with (security_invoker = true)
as
select
  d.id                          as device_id,
  d.device_name,
  d.house_id,
  h.name                        as house_name,
  d.node_location,
  d.status,
  d.last_seen,
  d.assigned_user_id,
  dht.temperature,
  dht.humidity,
  dht.recorded_at               as dht_recorded_at,
  nh3.ammonia_ppm,
  coalesce(nh3.below_detection, false) as ammonia_below_detection,
  nh3.recorded_at               as ammonia_recorded_at,
  public.classify_value('temperature', dht.temperature) as temperature_risk,
  public.classify_value('humidity', dht.humidity)       as humidity_risk,
  case when nh3.below_detection then 'low'::public.risk_level
       else public.classify_value('ammonia', nh3.ammonia_ppm) end as ammonia_risk,
  greatest(
    public.classify_value('temperature', dht.temperature),
    public.classify_value('humidity', dht.humidity),
    case when nh3.below_detection then 'low'::public.risk_level
         else public.classify_value('ammonia', nh3.ammonia_ppm) end
  )                             as overall_risk,
  last_dht.validation_status    as dht_latest_status,
  last_nh3.validation_status    as ammonia_latest_status,
  last_evt.event_type           as last_event_type,
  last_evt.started_at           as last_event_at
from public.devices d
join public.poultry_houses h on h.id = d.house_id
left join lateral (
  select r.temperature, r.humidity, r.recorded_at
  from public.dht22_readings r
  where r.device_id = d.id and r.validation_status = 'valid'
  order by r.recorded_at desc limit 1
) dht on true
left join lateral (
  select a.ammonia_ppm, a.below_detection, a.recorded_at
  from public.ammonia_readings a
  where a.device_id = d.id and a.validation_status = 'valid'
  order by a.recorded_at desc limit 1
) nh3 on true
left join lateral (
  select r.validation_status from public.dht22_readings r
  where r.device_id = d.id order by r.recorded_at desc limit 1
) last_dht on true
left join lateral (
  select a.validation_status from public.ammonia_readings a
  where a.device_id = d.id order by a.recorded_at desc limit 1
) last_nh3 on true
left join lateral (
  select e.event_type, e.started_at from public.device_events e
  where e.device_id = d.id order by e.started_at desc limit 1
) last_evt on true;

-- Current state of each actuator = its most recent log entry.
create or replace view public.latest_actuator_state
with (security_invoker = true)
as
select distinct on (l.device_id, l.actuator_type)
  l.device_id, l.actuator_type, l.action, l.trigger_source, l.user_id, l.reason, l.executed_at
from public.actuator_logs l
order by l.device_id, l.actuator_type, l.executed_at desc;

-- ---------------------------------------------------------------------------
-- Trend aggregation — the phone never downloads raw rows.
-- Returns EVERY bucket in the period; empty buckets have null values so the
-- chart draws a visible break (power outage / offline gap) instead of a line.
-- Buckets are aligned to Asia/Manila midnight (weeks start on Monday).
-- ---------------------------------------------------------------------------
create or replace function public.get_trends(
  p_device_ids uuid[],
  p_parameter  public.parameter_type,
  p_period     text,
  p_end        timestamptz default now()
)
returns table (
  bucket_start  timestamptz,
  min_value     numeric,
  avg_value     numeric,
  max_value     numeric,
  sample_count  integer
)
language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_bucket interval;
  v_span   interval;
  v_origin timestamptz := '2000-01-03 00:00:00'::timestamp at time zone 'Asia/Manila';
  v_end    timestamptz;
  v_start  timestamptz;
begin
  case p_period
    when 'day'   then v_bucket := interval '15 minutes'; v_span := interval '1 day';
    when 'week'  then v_bucket := interval '2 hours';    v_span := interval '7 days';
    when 'month' then v_bucket := interval '12 hours';   v_span := interval '30 days';
    when 'year'  then v_bucket := interval '7 days';     v_span := interval '364 days';
    else raise exception 'Unknown period %', p_period using errcode = '22023';
  end case;

  v_end   := date_bin(v_bucket, p_end, v_origin) + v_bucket;
  v_start := v_end - v_span;

  return query
  with buckets as (
    select generate_series(v_start, v_end - v_bucket, v_bucket) as b
  ),
  src as (
    select date_bin(v_bucket, r.recorded_at, v_origin) as b,
           case when p_parameter = 'temperature' then r.temperature else r.humidity end as v
    from public.dht22_readings r
    where p_parameter in ('temperature', 'humidity')
      and r.device_id = any (p_device_ids)
      and r.validation_status = 'valid'
      and r.recorded_at >= v_start and r.recorded_at < v_end
    union all
    select date_bin(v_bucket, a.recorded_at, v_origin),
           coalesce(a.ammonia_ppm, 0)
    from public.ammonia_readings a
    where p_parameter = 'ammonia'
      and a.device_id = any (p_device_ids)
      and a.validation_status = 'valid'
      and a.recorded_at >= v_start and a.recorded_at < v_end
  )
  select bk.b,
         min(s.v),
         round(avg(s.v), 2),
         max(s.v),
         count(s.v)::integer
  from buckets bk
  left join src s on s.b = bk.b
  group by bk.b
  order by bk.b;
end;
$$;

-- ---------------------------------------------------------------------------
-- Thresholds: replace all bands of one parameter atomically, validated on the
-- server (mirrors src/shared/risk/validate.ts). Admin only.
-- ---------------------------------------------------------------------------
create or replace function public.replace_thresholds(p_parameter public.parameter_type, p_bands jsonb)
returns setof public.thresholds
language plpgsql security definer set search_path = ''
as $$
declare
  r          record;
  v_prev_max numeric;
  v_i        integer := 0;
  v_n        integer;
  v_low      integer := 0;
  v_low_idx  integer;
  v_prev_lvl public.risk_level;
  v_levels   public.risk_level[] := '{}';
begin
  if not public.is_admin() then
    raise exception 'Only administrators can change thresholds' using errcode = '42501';
  end if;

  v_n := jsonb_array_length(p_bands);
  if v_n = 0 then
    raise exception 'Add at least one range' using errcode = '22023';
  end if;

  for r in
    select (b ->> 'risk_level')::public.risk_level as lvl,
           (b ->> 'min_value')::numeric as min_v,
           (b ->> 'max_value')::numeric as max_v
    from jsonb_array_elements(p_bands) b
    order by (b ->> 'min_value')::numeric asc nulls first
  loop
    v_i := v_i + 1;
    v_levels := v_levels || r.lvl;
    if r.lvl = 'low' then v_low := v_low + 1; v_low_idx := v_i; end if;
    if r.min_v is not null and r.max_v is not null and r.min_v >= r.max_v then
      raise exception 'Range %: minimum must be smaller than maximum', v_i using errcode = '22023';
    end if;
    if v_i > 1 and r.min_v is null then
      raise exception 'Only the lowest range may have no minimum' using errcode = '22023';
    end if;
    if v_i < v_n and r.max_v is null then
      raise exception 'Only the highest range may have no maximum' using errcode = '22023';
    end if;
    if v_i = v_n and r.max_v is not null then
      raise exception 'The highest range must have no maximum' using errcode = '22023';
    end if;
    if v_i > 1 and r.min_v is distinct from v_prev_max then
      raise exception 'Ranges must connect with no gap or overlap (% vs %)', v_prev_max, r.min_v
        using errcode = '22023';
    end if;
    v_prev_max := r.max_v;
  end loop;

  if v_low <> 1 then
    raise exception 'There must be exactly one Low (safe) range' using errcode = '22023';
  end if;
  for v_i in 1 .. v_n loop
    if (v_i < v_low_idx and v_levels[v_i] < v_levels[v_i + 1])
       or (v_i > v_low_idx and v_levels[v_i] < v_levels[v_i - 1]) then
      raise exception 'Risk must not decrease further away from the safe range' using errcode = '22023';
    end if;
  end loop;

  delete from public.thresholds where parameter = p_parameter;

  return query
  insert into public.thresholds (parameter, risk_level, min_value, max_value, updated_by)
  select p_parameter,
         (b ->> 'risk_level')::public.risk_level,
         (b ->> 'min_value')::numeric,
         (b ->> 'max_value')::numeric,
         auth.uid()
  from jsonb_array_elements(p_bands) b
  returning *;
end;
$$;

-- ---------------------------------------------------------------------------
-- Device credentials: admin generates a key; only its SHA-256 is stored.
-- The plaintext is returned ONCE to be flashed onto the ESP32.
-- ---------------------------------------------------------------------------
create or replace function public.rotate_device_key(p_device_id uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_key text;
begin
  if not public.is_admin() then
    raise exception 'Only administrators can manage device keys' using errcode = '42501';
  end if;
  if not exists (select 1 from public.devices where id = p_device_id) then
    raise exception 'Device not found' using errcode = 'P0002';
  end if;

  v_key := encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.device_credentials (device_id, key_hash, rotated_at)
  values (p_device_id, encode(extensions.digest(v_key, 'sha256'), 'hex'), now())
  on conflict (device_id) do update set key_hash = excluded.key_hash, rotated_at = now();
  return v_key;
end;
$$;

-- ---------------------------------------------------------------------------
-- Push tokens: a phone's token belongs to whoever is signed in on it now.
-- (A plain upsert would fail RLS when a shared phone switches users.)
-- ---------------------------------------------------------------------------
create or replace function public.register_push_token(p_token text, p_platform text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_active_user() then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  insert into public.push_tokens (user_id, expo_push_token, platform, updated_at)
  values (auth.uid(), p_token, p_platform, now())
  on conflict (expo_push_token)
  do update set user_id = auth.uid(), platform = excluded.platform, updated_at = now();
end;
$$;

-- ---------------------------------------------------------------------------
-- Scheduled maintenance (pg_cron, every minute):
--  * mark nodes offline when last_seen is older than the configured timeout,
--    logging a device event and a device alert (→ push via webhook)
--  * expire remote commands the device never picked up
-- ---------------------------------------------------------------------------
create or replace function public.run_maintenance()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_timeout integer;
begin
  select offline_timeout_minutes into v_timeout from public.alert_settings where id = 1;

  with gone as (
    update public.devices d
       set status = 'offline'
     where d.status = 'online'
       and (d.last_seen is null or d.last_seen < now() - make_interval(mins => v_timeout))
    returning d.id, d.assigned_user_id, d.device_name, d.node_location, d.last_seen
  ),
  ev as (
    insert into public.device_events (device_id, event_type, details, started_at)
    select g.id, 'disconnected', format('No heartbeat for %s minutes', v_timeout), coalesce(g.last_seen, now())
    from gone g
    returning 1
  )
  insert into public.alerts (device_id, user_id, risk_level, alert_type, message)
  select g.id, g.assigned_user_id, 'moderate', 'device',
         format('%s sensor (%s) is offline. Check its power and Wi-Fi.',
                initcap(g.node_location::text), g.device_name)
  from gone g;

  update public.actuator_commands
     set status = 'expired', error_message = 'The device did not respond in time'
   where status = 'pending' and expires_at < now();
end;
$$;
