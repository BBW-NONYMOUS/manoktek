-- ManokTek — Row Level Security
-- Every table has RLS. Admin-only actions are enforced HERE (and in Edge
-- Functions), never only by hiding buttons in the app.
-- ESP32 devices never talk to these tables directly: they call the
-- `device-api` Edge Function, which checks the per-device key and writes with
-- the service role for that device_id only.

alter table public.profiles            enable row level security;
alter table public.poultry_houses      enable row level security;
alter table public.devices             enable row level security;
alter table public.device_credentials  enable row level security;
alter table public.dht22_readings      enable row level security;
alter table public.ammonia_readings    enable row level security;
alter table public.thresholds          enable row level security;
alter table public.alerts              enable row level security;
alter table public.actuator_commands   enable row level security;
alter table public.actuator_logs       enable row level security;
alter table public.alert_settings      enable row level security;
alter table public.push_tokens         enable row level security;
alter table public.device_events       enable row level security;

-- Anonymous clients get nothing; everything requires a signed-in user.
revoke all on all tables in schema public from anon;
revoke execute on all functions in schema public from anon, public;
grant execute on all functions in schema public to authenticated, service_role;

-- device_credentials: no client access at all (service role bypasses RLS).
revoke all on public.device_credentials from authenticated;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create policy "profiles: read own or admin" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());

create policy "profiles: update own preferences" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- Users may only change these columns; role / is_active / username / email are
-- changed by the admin-users Edge Function (service role).
revoke insert, update, delete on public.profiles from authenticated;
grant update (full_name, contact_number, notify_moderate, notify_device, language)
  on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- poultry_houses & devices
-- ---------------------------------------------------------------------------
create policy "houses: read assigned or admin" on public.poultry_houses
  for select to authenticated using (public.can_access_house(id));
create policy "houses: admin insert" on public.poultry_houses
  for insert to authenticated with check (public.is_admin());
create policy "houses: admin update" on public.poultry_houses
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "houses: admin delete" on public.poultry_houses
  for delete to authenticated using (public.is_admin());

create policy "devices: read assigned or admin" on public.devices
  for select to authenticated using (public.can_access_device(id));
create policy "devices: admin insert" on public.devices
  for insert to authenticated with check (public.is_admin());
create policy "devices: admin update" on public.devices
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "devices: admin delete" on public.devices
  for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------------
-- readings, logs, events — read-only for app users
-- ---------------------------------------------------------------------------
create policy "dht22: read assigned" on public.dht22_readings
  for select to authenticated using (public.can_access_device(device_id));
create policy "ammonia: read assigned" on public.ammonia_readings
  for select to authenticated using (public.can_access_device(device_id));
create policy "actuator_logs: read assigned" on public.actuator_logs
  for select to authenticated using (public.can_access_device(device_id));
create policy "device_events: read assigned" on public.device_events
  for select to authenticated using (public.can_access_device(device_id));

revoke insert, update, delete on public.dht22_readings, public.ammonia_readings,
  public.actuator_logs, public.device_events from authenticated;

-- ---------------------------------------------------------------------------
-- thresholds & alert_settings — everyone signed in reads, admins write
-- ---------------------------------------------------------------------------
create policy "thresholds: read" on public.thresholds
  for select to authenticated using (public.is_active_user());
create policy "thresholds: admin write" on public.thresholds
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "alert_settings: read" on public.alert_settings
  for select to authenticated using (public.is_active_user());
create policy "alert_settings: admin update" on public.alert_settings
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
revoke insert, delete on public.alert_settings from authenticated;

-- ---------------------------------------------------------------------------
-- alerts — read for assigned devices; only status may be changed (acknowledge)
-- ---------------------------------------------------------------------------
create policy "alerts: read assigned" on public.alerts
  for select to authenticated
  using (user_id = auth.uid() or public.can_access_device(device_id));
create policy "alerts: acknowledge own" on public.alerts
  for update to authenticated
  using (user_id = auth.uid() or public.can_access_device(device_id))
  with check (user_id = auth.uid() or public.can_access_device(device_id));

revoke insert, update, delete on public.alerts from authenticated;
grant update (status) on public.alerts to authenticated;

-- ---------------------------------------------------------------------------
-- actuator_commands — operators queue manual overrides for their own devices
-- ---------------------------------------------------------------------------
create policy "commands: read assigned" on public.actuator_commands
  for select to authenticated using (public.can_access_device(device_id));
create policy "commands: insert for assigned" on public.actuator_commands
  for insert to authenticated
  with check (public.can_access_device(device_id) and requested_by = auth.uid());

-- Only these columns can be supplied; the prepare trigger stamps the rest.
revoke insert, update, delete on public.actuator_commands from authenticated;
grant insert (device_id, actuator_type, action) on public.actuator_commands to authenticated;

-- ---------------------------------------------------------------------------
-- push_tokens — each user manages only their own tokens
-- ---------------------------------------------------------------------------
create policy "push_tokens: own" on public.push_tokens
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());
