-- A signed-in user who connects to an ESP32 over Bluetooth is registered to
-- that node automatically, so the phone may upload its readings. Before this,
-- only the single assigned user (or an administrator) could, and a node that an
-- administrator had not assigned synced for nobody else.

-- Extra users of a node, next to devices.assigned_user_id. Only written by
-- claim_ble_node; clients have no direct access.
create table public.device_members (
  device_id  uuid not null references public.devices (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  added_at   timestamptz not null default now(),
  primary key (device_id, user_id)
);
create index device_members_user_idx on public.device_members (user_id);

alter table public.device_members enable row level security;
revoke all on public.device_members from anon, authenticated;
grant all on public.device_members to service_role;

create or replace function public.can_access_device(p_device_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_admin() or (
    public.is_active_user() and (
      exists (
        select 1 from public.devices d
        where d.id = p_device_id and d.assigned_user_id = auth.uid()
      )
      or exists (
        select 1 from public.device_members m
        where m.device_id = p_device_id and m.user_id = auth.uid()
      )
    )
  );
$$;

create or replace function public.can_access_house(p_house_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_admin() or (
    public.is_active_user() and exists (
      select 1 from public.devices d
      where d.house_id = p_house_id
        and (
          d.assigned_user_id = auth.uid()
          or exists (
            select 1 from public.device_members m
            where m.device_id = d.id and m.user_id = auth.uid()
          )
        )
    )
  );
$$;

-- Registers the caller to the node with this serial key id and returns its id.
-- The node must already exist (administrators add nodes); nobody loses access.
create or replace function public.claim_ble_node(p_serial text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_assigned uuid;
begin
  if auth.uid() is null or not public.is_active_user() then
    raise exception 'Sign in to register a sensor node' using errcode = '42501';
  end if;
  if p_serial is null or p_serial !~ '^[A-Za-z0-9_-]{4,64}$' then
    raise exception 'Invalid serial key id' using errcode = '22023';
  end if;

  select d.id, d.assigned_user_id into v_id, v_assigned
  from public.devices d
  where d.serial_id = p_serial
  for update;
  if v_id is null then
    raise exception 'No sensor node is registered with this serial key id' using errcode = 'P0002';
  end if;

  if public.is_admin() or v_assigned = auth.uid() then
    return v_id;
  end if;

  if v_assigned is null then
    update public.devices set assigned_user_id = auth.uid() where id = v_id;
  else
    insert into public.device_members (device_id, user_id)
    values (v_id, auth.uid())
    on conflict do nothing;
  end if;
  return v_id;
end;
$$;

revoke execute on function public.claim_ble_node(text) from anon, public;
grant execute on function public.claim_ble_node(text) to authenticated, service_role;
