-- ManokTek — profile photos
--
-- Photos live in the public `avatars` Storage bucket under `<user id>/…`.
-- The profile stores only the object path; the app builds the public URL,
-- which also works offline from the local copy of the profile.
--
-- Users cannot write avatar_path directly (it is not in the column grant):
-- set_my_avatar() checks the photo is in the caller's own folder and was
-- really uploaded, so a profile can never point at someone else's file or an
-- outside link.

alter table public.profiles add column avatar_path text;

-- ---------------------------------------------------------------------------
-- Bucket: public read (photos are shown in the app), small JPEG/PNG/WebP only.
-- The app resizes to 512 px before upload, so 2 MB is plenty.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Active users manage files in their own folder only.
create policy "avatars: read own folder" on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "avatars: upload to own folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text and public.is_active_user());

create policy "avatars: replace own" on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text and public.is_active_user());

create policy "avatars: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------------
-- Set (or clear, with null) the caller's profile photo.
-- ---------------------------------------------------------------------------
create function public.set_my_avatar(p_path text)
returns public.profiles
language plpgsql security definer set search_path = ''
as $$
declare
  result public.profiles;
begin
  if auth.uid() is null or not public.is_active_user() then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  if p_path is not null then
    if split_part(p_path, '/', 1) <> auth.uid()::text or p_path like '%..%' then
      raise exception 'This photo does not belong to you' using errcode = '42501';
    end if;
    if not exists (select 1 from storage.objects where bucket_id = 'avatars' and name = p_path) then
      raise exception 'The photo was not uploaded. Please try again.' using errcode = 'P0002';
    end if;
  end if;
  update public.profiles set avatar_path = p_path where id = auth.uid() returning * into result;
  return result;
end;
$$;

revoke execute on function public.set_my_avatar(text) from anon, public;
grant execute on function public.set_my_avatar(text) to authenticated, service_role;
