-- Rollback: revoke service_role grants added for publish-avatar edge function.
revoke execute on function public.decide_avatar(uuid, text, text, text) from service_role;
-- Note: table grants (profile_avatars, profiles, audit_log) are shared with
-- other edge functions and are not revoked here to avoid breaking them.
