-- ManokTek — Realtime publication and scheduled jobs

-- Live updates for the dashboard, controls and alerts. Realtime respects RLS,
-- so operators only receive rows for their own devices.
alter publication supabase_realtime add table
  public.dht22_readings,
  public.ammonia_readings,
  public.alerts,
  public.devices,
  public.actuator_logs,
  public.actuator_commands,
  public.device_events;

-- Every minute: mark silent nodes offline and expire stale remote commands.
create extension if not exists pg_cron;

select cron.schedule(
  'manoktek-maintenance',
  '* * * * *',
  $$select public.run_maintenance()$$
);
