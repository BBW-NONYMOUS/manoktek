-- ManokTek — alerts INSERT → send-push Edge Function (via pg_net)
--
-- Configure once per environment (values are stored encrypted in Vault):
--   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/send-push', 'send_push_url');
--   select vault.create_secret('<random string, same as PUSH_WEBHOOK_SECRET>', 'push_webhook_secret');
-- Local CLI: use 'http://kong:8000/functions/v1/send-push' as the URL.
--
-- If the secrets are missing, or the HTTP call cannot be queued, the alert is
-- still saved — notifications must never block recording a hazard.

create extension if not exists pg_net;

create or replace function public.queue_alert_push()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'send_push_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'push_webhook_secret';
  if v_url is null or v_secret is null then
    return new;
  end if;

  perform net.http_post(
    url     := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_secret),
    body    := jsonb_build_object('type', 'INSERT', 'table', 'alerts', 'record', to_jsonb(new))
  );
  return new;
exception when others then
  raise warning 'queue_alert_push failed: %', sqlerrm;
  return new;
end;
$$;

create trigger alerts_queue_push
  after insert on public.alerts
  for each row
  when (new.pushed_at is null and new.risk_level <> 'low')
  execute function public.queue_alert_push();
