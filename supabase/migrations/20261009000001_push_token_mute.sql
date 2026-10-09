-- ManokTek — "Mute Alarm" for pushes that arrive while the app is closed
--
-- Mute is a per-phone setting (Settings › Notification), so it lives on the
-- phone's push token, not the profile. send-push delivers a muted phone's
-- alerts on the silent Android channels (critical-silent, warnings-silent).

alter table public.push_tokens
  add column muted boolean not null default false;

-- The argument list changes, so replace the function instead of overloading it.
drop function public.register_push_token(text, text);

create function public.register_push_token(p_token text, p_platform text, p_muted boolean default false)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_active_user() then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  insert into public.push_tokens (user_id, expo_push_token, platform, muted, updated_at)
  values (auth.uid(), p_token, p_platform, p_muted, now())
  on conflict (expo_push_token)
  do update set user_id = auth.uid(), platform = excluded.platform, muted = excluded.muted, updated_at = now();
end;
$$;

revoke execute on function public.register_push_token(text, text, boolean) from anon, public;
grant execute on function public.register_push_token(text, text, boolean) to authenticated, service_role;
