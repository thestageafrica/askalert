drop function if exists public.mfa_clear(uuid);
drop function if exists public.mfa_recovery_use(uuid, text, uuid);
drop function if exists public.mfa_recovery_salt(uuid);
drop function if exists public.mfa_recovery_replace(uuid, text, text[]);
drop table if exists public.mfa_recovery_codes;
notify pgrst, 'reload schema';
