-- Rollback for 20260402000001_profile_avatars_p109.sql

drop policy if exists "avatar_public_read"        on storage.objects;
drop policy if exists "avatar_pending_owner_read" on storage.objects;
drop policy if exists "avatar_pending_upload"     on storage.objects;

revoke execute on function public.decide_avatar(uuid, text, text)     from authenticated;
revoke execute on function public.list_avatar_queue(text, integer)    from authenticated;
revoke execute on function public.set_app_setting(text, text)         from authenticated;
revoke execute on function public.get_app_setting(text)               from authenticated, anon;
revoke execute on function public.get_profile_avatar(uuid, uuid)      from authenticated, anon;
revoke execute on function public.complete_avatar_upload(uuid)        from authenticated;
revoke execute on function public.request_avatar_upload(text)         from authenticated;

drop function if exists public.decide_avatar(uuid, text, text);
drop function if exists public.list_avatar_queue(text, integer);
drop function if exists public.set_app_setting(text, text);
drop function if exists public.get_app_setting(text);
drop function if exists public.get_profile_avatar(uuid, uuid);
drop function if exists public.complete_avatar_upload(uuid);
drop function if exists public.request_avatar_upload(text);

drop table if exists public.profile_avatars;
drop type  if exists public.profile_avatar_status;

drop table if exists public.app_settings;

delete from storage.buckets where id in ('avatars-pending', 'avatars');
