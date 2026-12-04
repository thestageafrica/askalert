-- Rollback for 20260368000001_phone_verification_p77.sql

drop function if exists public.admin_get_user_phone(uuid);
drop function if exists public.admin_release_verified_phone(uuid, text);
drop function if exists public.complete_phone_verification_from_whatsapp(text, text, text, uuid, boolean);
drop function if exists public.set_vendor_whatsapp_alerts(boolean);
drop function if exists public.cancel_phone_verification();
drop function if exists public.phone_verification_status();
drop function if exists public.request_phone_verification(text);
drop function if exists public.normalize_phone_e164(text);

drop table if exists public.phone_verify_attempts;
drop table if exists public.phone_lookup_events;
drop table if exists public.phone_verification_codes;
drop table if exists public.verified_phones;

drop index if exists public.profiles_verified_phone_e164_unique;
create unique index if not exists profiles_phone_e164_unique
  on public.profiles (phone_e164)
  where phone_e164 is not null and deleted_at is null;
