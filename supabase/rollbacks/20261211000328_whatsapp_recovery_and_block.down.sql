drop trigger if exists vendor_bank_locked_after_reset on public.vendor_bank_accounts;
drop function if exists public.refuse_locked_payout_change();
drop function if exists public.admin_payout_locks();
drop function if exists public.payout_lock_until(uuid);
drop function if exists public.wa_block(text);
drop function if exists public.wa_recovery_done(uuid);
drop function if exists public.account_revoke_access(uuid);

create or replace function public.second_step_state(p_user_id uuid, p_session_id uuid, p_aal text, p_password boolean)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with s as (
    select exists (select 1 from auth.mfa_factors f join public.mfa_approved_factors a on a.factor_id = f.id
                    where f.user_id = p_user_id and f.status::text = 'verified') as enrolled,
           public.second_step_passed(p_user_id, p_session_id) as passed,
           public.aal2_trusted(p_user_id, p_aal) as strong)
  select jsonb_build_object(
           'ok', passed or strong or (not enrolled and not p_password),
           'need', case when passed or strong then null when enrolled then 'totp' when p_password then 'code' end)
    from s;
$$;

create or replace function public.second_step_ok()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and coalesce((public.second_step_state(
    auth.uid(), nullif(auth.jwt() ->> 'session_id', '')::uuid, auth.jwt() ->> 'aal', public.jwt_used_password()) ->> 'ok')::boolean, false);
$$;

create or replace function public.staff_step_ok(p_user_id uuid, p_session_id uuid, p_aal text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.aal2_trusted(p_user_id, p_aal)
    or exists (select 1 from public.mfa_session_passes p
                where p.user_id = p_user_id and p.session_id = p_session_id and p.method = 'recovery');
$$;

drop table if exists public.account_session_cutoffs;
drop table if exists public.whatsapp_password_resets;
drop table if exists public.account_freezes;
delete from public.app_settings where key = 'whatsapp_reset_payout_lock_hours';
notify pgrst, 'reload schema';
