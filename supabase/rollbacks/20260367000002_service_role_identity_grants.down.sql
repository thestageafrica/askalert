-- Rollback for 20260367000002_service_role_identity_grants.sql
-- Note: revoking service_role table privileges breaks Edge Functions that query these tables.

revoke select, insert, update, delete on public.vendor_profiles from service_role;
revoke select on public.app_settings from service_role;
revoke select, insert, update, delete on public.identity_checks from service_role;
revoke insert on public.audit_log from service_role;
