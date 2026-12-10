-- Service-role grants for the publish-avatar edge function (2026-12-10).
--
-- publish-avatar uses a service_role client to bypass Storage RLS when
-- copying a photo from avatars-pending to the public avatars bucket.
-- It then writes directly to profile_avatars, profiles, and audit_log
-- (decide_avatar RPC cannot be used from service_role because it checks
--  auth.uid() which is NULL for service_role clients).
--
-- Down: supabase/rollbacks/20261210000012_avatar_publish_service_role_grants.down.sql

-- profile_avatars already has SELECT, INSERT, UPDATE from migration
-- 20261210000009, but add UPDATE explicitly in case that migration was
-- applied before the column set changed.
grant select, insert, update on public.profile_avatars to service_role;

-- profiles: publish-avatar writes avatar_url after a successful publish.
-- process-avatar already does this; confirm the grant is present.
grant select, update on public.profiles to service_role;

-- audit_log: publish-avatar inserts an avatar_approved audit row.
grant select, insert on public.audit_log to service_role;

-- decide_avatar: grant execute to service_role so the function is callable
-- if any future code path invokes it with a service_role client.
-- The function is SECURITY DEFINER so it still enforces its own admin-role
-- check internally (auth.uid() must be non-null + must be an admin).
grant execute on function public.decide_avatar(uuid, text, text, text) to service_role;

-- notify: grant execute to service_role for the best-effort notification
-- call in publish-avatar (non-fatal if it fails, but the grant prevents
-- a noisy permission error in the function logs).
do $$
begin
  grant execute on function public.notify(text, text, text, jsonb, text, text, text, text) to service_role;
exception when undefined_function then
  begin
    grant execute on function public.notify(text, text, text, jsonb, text, text) to service_role;
  exception when undefined_function then null;
  end;
end $$;

-- user_roles: publish-avatar checks admin role via service_role select.
grant select on public.user_roles to service_role;
