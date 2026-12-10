-- Rollback: 20261210000009_avatar_service_role_grants
revoke insert, update on public.profile_avatars from service_role;
-- Keep select if other service paths need it; full revoke:
revoke select, insert, update on public.profile_avatars from service_role;
