create or replace function public.second_step_ok()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    or public.second_step_passed(auth.uid(), nullif(auth.jwt() ->> 'session_id', '')::uuid)
    or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status::text = 'verified'));
$$;

create or replace function public.staff_session_ok()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    or public.second_step_passed(auth.uid(), nullif(auth.jwt() ->> 'session_id', '')::uuid));
$$;

drop function if exists public.mfa_unapproved_factors(uuid);
drop function if exists public.staff_step_ok(uuid, uuid, text);
drop function if exists public.second_step_grant(uuid, uuid, text);
drop function if exists public.login_code_consume(uuid, text, uuid);
drop function if exists public.login_code_issue(uuid, text);
drop function if exists public.mfa_approve_factor(uuid, uuid);
drop function if exists public.jwt_used_password();
drop function if exists public.second_step_state(uuid, uuid, text, boolean);
drop function if exists public.aal2_trusted(uuid, text);
alter table public.mfa_session_passes drop column if exists method;
drop table if exists public.login_codes;
drop table if exists public.mfa_approved_factors;
notify pgrst, 'reload schema';
