-- ManokTek — offline-first sync support for the mobile app
--
-- The app keeps a local SQLite copy (last 7 days) and queues changes made
-- without internet. This migration adds what the sync needs on the server:
--  * change cursors (updated_at / received_at) so the phone downloads only what changed
--  * versions for admin-editable rows so offline edits can detect conflicts
--  * idempotent, age-limited remote commands queued while offline

-- ---------------------------------------------------------------------------
-- Settings: how old an offline-queued fan/lamp command may be when it is sent
-- ---------------------------------------------------------------------------
alter table public.alert_settings
  add column offline_command_max_minutes integer not null default 10
    check (offline_command_max_minutes between 1 and 120);

-- ---------------------------------------------------------------------------
-- Change cursors
-- ---------------------------------------------------------------------------
alter table public.poultry_houses   add column updated_at timestamptz not null default now();
alter table public.alerts           add column updated_at timestamptz not null default now();
alter table public.device_events    add column updated_at timestamptz not null default now();
alter table public.actuator_logs    add column updated_at timestamptz not null default now();
alter table public.actuator_commands
  add column updated_at       timestamptz not null default now(),
  -- idempotency key generated on the phone, so a retried upload never duplicates
  add column client_id        uuid unique,
  -- when the user tapped the switch (may be earlier than created_at when queued offline)
  add column client_queued_at timestamptz;

create trigger poultry_houses_touch before update on public.poultry_houses
  for each row execute function public.touch_updated_at();
create trigger alerts_touch before update on public.alerts
  for each row execute function public.touch_updated_at();
create trigger device_events_touch before update on public.device_events
  for each row execute function public.touch_updated_at();
create trigger actuator_commands_touch before update on public.actuator_commands
  for each row execute function public.touch_updated_at();

create index dht22_readings_received_idx    on public.dht22_readings (received_at);
create index ammonia_readings_received_idx  on public.ammonia_readings (received_at);
create index alerts_updated_idx             on public.alerts (updated_at);
create index device_events_updated_idx      on public.device_events (updated_at);
create index actuator_logs_updated_idx      on public.actuator_logs (updated_at);
create index actuator_commands_updated_idx  on public.actuator_commands (updated_at);

-- ---------------------------------------------------------------------------
-- Devices: heartbeats update last_seen/status every minute, so a plain
-- updated_at would make every offline admin edit look like a conflict.
-- config_updated_at changes only when an admin-editable column changes.
-- ---------------------------------------------------------------------------
alter table public.devices add column config_updated_at timestamptz not null default now();

create or replace function public.touch_device_config()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if (new.device_name, new.house_id, new.assigned_user_id, new.node_location,
      new.temp_offset, new.humidity_offset, new.mq137_r0, new.mq137_curve_a, new.mq137_curve_b,
      new.calibration_notes, new.calibrated_at, new.calibrated_by)
     is distinct from
     (old.device_name, old.house_id, old.assigned_user_id, old.node_location,
      old.temp_offset, old.humidity_offset, old.mq137_r0, old.mq137_curve_a, old.mq137_curve_b,
      old.calibration_notes, old.calibrated_at, old.calibrated_by) then
    new.config_updated_at := now();
  end if;
  return new;
end;
$$;

create trigger devices_touch_config before update on public.devices
  for each row execute function public.touch_device_config();

-- ---------------------------------------------------------------------------
-- Remote commands: reject offline-queued commands that waited too long
-- (errcode MTEXP, so the app can tell the user it was not sent).
-- ---------------------------------------------------------------------------
create or replace function public.prepare_actuator_command()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_status   public.device_status;
  v_settings public.alert_settings;
begin
  select * into v_settings from public.alert_settings where id = 1;

  if new.client_queued_at is not null then
    if new.client_queued_at > now() + interval '5 minutes' then
      raise exception 'Not sent: this phone''s clock is wrong. Set the correct time and try again.'
        using errcode = 'MTEXP';
    end if;
    if new.client_queued_at < now() - make_interval(mins => v_settings.offline_command_max_minutes) then
      raise exception 'Not sent: this command waited more than % minutes for internet.',
        v_settings.offline_command_max_minutes
        using errcode = 'MTEXP';
    end if;
  end if;

  select status into v_status from public.devices where id = new.device_id;
  if v_status is distinct from 'online' then
    raise exception 'This sensor node is offline. Remote control is unavailable until it reconnects.'
      using errcode = 'P0001';
  end if;

  new.requested_by   := coalesce(auth.uid(), new.requested_by);
  new.status         := 'pending';
  new.created_at     := now();
  new.updated_at     := now();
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

grant insert (client_id, client_queued_at) on public.actuator_commands to authenticated;

-- ---------------------------------------------------------------------------
-- Thresholds: optional optimistic-concurrency check (errcode MTCNF)
-- ---------------------------------------------------------------------------
drop function public.replace_thresholds(public.parameter_type, jsonb);

create function public.replace_thresholds(
  p_parameter            public.parameter_type,
  p_bands                jsonb,
  p_expected_updated_at  timestamptz default null
)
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
  v_levels   public.risk_level[] := '{}';
begin
  if not public.is_admin() then
    raise exception 'Only administrators can change thresholds' using errcode = '42501';
  end if;

  -- Serialize concurrent saves of the same parameter, then compare versions.
  perform 1 from public.thresholds where parameter = p_parameter for update;
  if p_expected_updated_at is not null
     and (select max(updated_at) from public.thresholds where parameter = p_parameter)
         is distinct from p_expected_updated_at then
    raise exception 'Someone else changed these ranges.' using errcode = 'MTCNF';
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

revoke execute on function public.replace_thresholds(public.parameter_type, jsonb, timestamptz) from anon, public;
grant execute on function public.replace_thresholds(public.parameter_type, jsonb, timestamptz) to authenticated, service_role;
revoke execute on function public.touch_device_config() from anon, public;
