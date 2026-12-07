-- Rollback for 20260402000001_profile_avatars_p109.sql
-- Does NOT drop app_settings (it pre-existed); only removes what this migration added.

drop policy if exists "avatar_pending_owner_read" on storage.objects;
drop policy if exists "avatar_pending_upload"     on storage.objects;

drop function if exists public.decide_avatar(uuid, text, text);
drop function if exists public.list_avatar_queue(text, integer);
drop function if exists public.set_app_setting(text, text);
drop function if exists public.get_app_setting(text);
drop function if exists public.get_profile_avatar(uuid, uuid);
drop function if exists public.complete_avatar_upload(uuid);
drop function if exists public.request_avatar_upload(text);

drop policy if exists "avatar_owner_insert" on public.profile_avatars;
drop policy if exists "avatar_owner_select" on public.profile_avatars;

drop table if exists public.profile_avatars;
drop type  if exists public.profile_avatar_status;

delete from storage.buckets where id in ('avatars-pending', 'avatars');

delete from public.app_settings where key = 'assistant_avatar_url';
