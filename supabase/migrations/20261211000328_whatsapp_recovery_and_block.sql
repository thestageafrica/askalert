-- After a password reset by WhatsApp: every session and remembered device ends, the payout account is locked for a
-- while, and the owner can reply BLOCK to freeze the account. Staff unfreeze.

create table if not exists public.account_freezes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  source text not null check (source in ('block_reply', 'staff')),
  reason text,
  actor uuid,
  frozen_at timestamptz not null default timezone('utc', now())
);
create table if not exists public.whatsapp_password_resets (
  user_id uuid primary key references auth.users (id) on delete cascade,
  reset_at timestamptz not null,
  payout_locked_until timestamptz not null
);
-- Access tokens issued before this moment no longer count.
create table if not exists public.account_session_cutoffs (
  user_id uuid primary key references auth.users (id) on delete cascade,
  cutoff timestamptz not null
);
alter table public.account_freezes enable row level security;
alter table public.whatsapp_password_resets enable row level security;
alter table public.account_session_cutoffs enable row level security;
revoke all on public.account_freezes, public.whatsapp_password_resets, public.account_session_cutoffs from public, anon, authenticated;

insert into public.app_settings (key, value) values ('whatsapp_reset_payout_lock_hours', '72'::jsonb) on conflict (key) do nothing;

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
           public.aal2_trusted(p_user_id, p_aal) as strong,
           exists (select 1 from public.account_freezes z where z.user_id = p_user_id) as frozen)
  select jsonb_build_object(
           'ok', not frozen and (passed or strong or (not enrolled and not p_password)),
           'need', case when frozen then 'frozen' when passed or strong then null when enrolled then 'totp' when p_password then 'code' end)
    from s;
$$;

create or replace function public.second_step_ok()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and not exists (select 1 from public.account_session_cutoffs c
                     where c.user_id = auth.uid() and c.cutoff > to_timestamp(coalesce((auth.jwt() ->> 'iat')::bigint, 0)))
    and coalesce((public.second_step_state(
      auth.uid(), nullif(auth.jwt() ->> 'session_id', '')::uuid, auth.jwt() ->> 'aal', public.jwt_used_password()) ->> 'ok')::boolean, false);
$$;

create or replace function public.staff_step_ok(p_user_id uuid, p_session_id uuid, p_aal text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (select 1 from public.account_freezes z where z.user_id = p_user_id)
    and (public.aal2_trusted(p_user_id, p_aal)
      or exists (select 1 from public.mfa_session_passes p
                  where p.user_id = p_user_id and p.session_id = p_session_id and p.method = 'recovery'));
$$;

create or replace function public.account_revoke_access(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Whole seconds, as token times are: a sign-in a moment later must still count.
  insert into public.account_session_cutoffs (user_id, cutoff) values (p_user_id, date_trunc('second', now()))
  on conflict (user_id) do update set cutoff = excluded.cutoff;
  delete from public.mfa_session_passes where user_id = p_user_id;
  delete from public.account_devices where user_id = p_user_id;
  if to_regclass('auth.sessions') is not null then
    execute 'delete from auth.sessions where user_id = $1' using p_user_id;
  end if;
end;
$$;
revoke all on function public.account_revoke_access(uuid) from public, anon, authenticated;

create or replace function public.wa_recovery_done(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hours numeric;
  v_identity uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select coalesce((select (value #>> '{}')::numeric from public.app_settings where key = 'whatsapp_reset_payout_lock_hours'), 72) into v_hours;
  perform public.account_revoke_access(p_user_id);
  insert into public.whatsapp_password_resets (user_id, reset_at, payout_locked_until)
  values (p_user_id, timezone('utc', now()), timezone('utc', now()) + make_interval(mins => (v_hours * 60)::integer))
  on conflict (user_id) do update set reset_at = excluded.reset_at, payout_locked_until = excluded.payout_locked_until;
  select i.id into v_identity from public.whatsapp_identities i
   where i.user_id = p_user_id and i.opted_out_at is null and not i.blocked and not i.unreachable
     and i.last_inbound_at > timezone('utc', now()) - interval '24 hours'
   order by i.last_inbound_at desc limit 1;
  if v_identity is not null then
    insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)
    values (v_identity, 'password-changed:' || gen_random_uuid()::text,
      jsonb_build_object('channel', 'whatsapp', 'kind', 'text', 'windowOverride', 'inside_24h',
        'body', 'Your password was changed. Not you? Reply BLOCK'),
      'queued');
  end if;
end;
$$;

-- BLOCK from the account's number, within a week of a reset by WhatsApp.
create or replace function public.wa_block(p_phone text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_user := public.wa_login_owner(p_phone);
  if not exists (select 1 from public.whatsapp_password_resets r where r.user_id = v_user and r.reset_at > timezone('utc', now()) - interval '7 days') then
    return false;
  end if;
  insert into public.account_freezes (user_id, source) values (v_user, 'block_reply') on conflict (user_id) do nothing;
  perform public.account_revoke_access(v_user);
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values ('system', 'account_frozen_by_owner', 'account_freezes', v_user, '{}'::jsonb);
  return true;
end;
$$;

create or replace function public.payout_lock_until(p_user_id uuid)
returns timestamptz
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return (select payout_locked_until from public.whatsapp_password_resets
           where user_id = p_user_id and payout_locked_until > timezone('utc', now()));
end;
$$;

create or replace function public.refuse_locked_payout_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and (new.bank_code, new.account_last4, new.account_name) is not distinct from (old.bank_code, old.account_last4, old.account_name) then
    return new;
  end if;
  if exists (select 1 from public.whatsapp_password_resets r join public.vendor_profiles v on v.user_id = r.user_id
              where v.id = new.vendor_profile_id and r.payout_locked_until > timezone('utc', now())) then
    raise exception 'payout_locked' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.refuse_locked_payout_change() from public, anon, authenticated;
drop trigger if exists vendor_bank_locked_after_reset on public.vendor_bank_accounts;
create trigger vendor_bank_locked_after_reset
  before insert or update on public.vendor_bank_accounts
  for each row execute function public.refuse_locked_payout_change();

-- For the payout cards staff release from.
create or replace function public.admin_payout_locks()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('vendor_profile_id', v.id, 'until', r.payout_locked_until))
                     from public.whatsapp_password_resets r join public.vendor_profiles v on v.user_id = r.user_id
                    where r.payout_locked_until > timezone('utc', now())), '[]'::jsonb);
end;
$$;

revoke all on function public.wa_recovery_done(uuid), public.wa_block(text), public.payout_lock_until(uuid) from public, anon, authenticated;
grant execute on function public.wa_recovery_done(uuid), public.wa_block(text), public.payout_lock_until(uuid) to service_role;
revoke all on function public.admin_payout_locks() from public, anon;
grant execute on function public.admin_payout_locks() to authenticated;

notify pgrst, 'reload schema';
