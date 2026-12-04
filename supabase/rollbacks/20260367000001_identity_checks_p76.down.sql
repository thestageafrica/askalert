-- Rollback for 20260367000001_identity_checks_p76.sql
-- Re-apply admin_get_vendor and admin_review_vendor from earlier migrations before dropping columns.

drop function if exists public.admin_resolve_identity_check(uuid, text, text);
drop function if exists public.record_identity_check_outcome(uuid, text, text, text, text, jsonb, text);
drop function if exists public.record_identity_check_start(uuid, uuid, text, text, text, text);
drop function if exists public.vendor_identity_quota(uuid);

drop table if exists public.identity_checks;

alter table public.vendor_profiles
  drop constraint if exists vendor_profiles_identity_check_env_check,
  drop column if exists identity_consented_at,
  drop column if exists identity_consent_version,
  drop column if exists identity_check_env;
