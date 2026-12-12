-- =============================================================================
-- R6 / 135b: the vendor's bank account.
--  * The vendor picks a bank and types the account number. The server asks Flutterwave who owns it
--    (Edge Function vendor-bank), compares the name with the verified name, and the vendor sees
--    "Is this your account: NAME?". Only the last four digits are kept.
--  * A name that matches is confirmed by the vendor; one that does not goes to an admin first.
--  * The payout subaccount is made only after the identity check has matched.
--  * Changing an existing account pauses payouts for bank_change_pause_hours (48) and tells the vendor.
--  * Vendors cannot write the account, the subaccount or the pause directly.
-- Down: supabase/rollbacks/20261211000018_vendor_bank_account.down.sql
-- =============================================================================

alter table public.booking_policy_settings
  add column if not exists bank_change_pause_hours integer not null default 48
    check (bank_change_pause_hours between 0 and 720);

-- Bank list from Flutterwave, kept so the vendor can search without a call each time.
create table if not exists public.ng_banks (
  code       text primary key,
  name       text not null,
  fetched_at timestamptz not null default timezone('utc', now())
);
alter table public.ng_banks enable row level security;
drop policy if exists ng_banks_read on public.ng_banks;
create policy ng_banks_read on public.ng_banks for select to authenticated using (true);
grant select on public.ng_banks to authenticated;
grant select, insert, update, delete on public.ng_banks to service_role;

create table if not exists public.vendor_bank_checks (
  id                uuid primary key default gen_random_uuid(),
  vendor_profile_id uuid not null references public.vendor_profiles (id) on delete cascade,
  bank_code         text not null,
  bank_name         text not null,
  account_last4     text not null check (char_length(account_last4) = 4),
  resolved_name     text not null,
  name_match        text not null check (name_match in ('match', 'review')),
  match_score       numeric(3, 2),
  status            text not null default 'resolved'
    check (status in ('resolved', 'confirmed', 'pending_review', 'approved', 'rejected', 'expired')),
  review_note       text,
  reviewed_by       uuid references auth.users (id) on delete set null,
  reviewed_at       timestamptz,
  confirmed_at      timestamptz,
  expires_at        timestamptz not null default timezone('utc', now()) + interval '30 minutes',
  created_at        timestamptz not null default timezone('utc', now())
);
create index if not exists vendor_bank_checks_vendor_idx on public.vendor_bank_checks (vendor_profile_id, created_at desc);
create index if not exists vendor_bank_checks_review_idx on public.vendor_bank_checks (status) where status = 'pending_review';
alter table public.vendor_bank_checks enable row level security;
drop policy if exists vendor_bank_checks_read on public.vendor_bank_checks;
create policy vendor_bank_checks_read on public.vendor_bank_checks for select to authenticated
  using (public.is_admin() or exists (
    select 1 from public.vendor_profiles vp
     where vp.id = vendor_bank_checks.vendor_profile_id and vp.user_id = auth.uid()));
grant select on public.vendor_bank_checks to authenticated;
grant select, insert, update, delete on public.vendor_bank_checks to service_role;

create table if not exists public.vendor_bank_accounts (
  vendor_profile_id     uuid primary key references public.vendor_profiles (id) on delete cascade,
  bank_code             text not null,
  bank_name             text not null,
  account_name          text not null,
  account_last4         text not null check (char_length(account_last4) = 4),
  subaccount_ref        text,
  name_match            text not null check (name_match in ('match', 'review')),
  confirmed_at          timestamptz not null default timezone('utc', now()),
  changed_at            timestamptz,
  payouts_paused_until  timestamptz,
  updated_at            timestamptz not null default timezone('utc', now())
);
alter table public.vendor_bank_accounts enable row level security;
drop policy if exists vendor_bank_accounts_read on public.vendor_bank_accounts;
create policy vendor_bank_accounts_read on public.vendor_bank_accounts for select to authenticated
  using (public.is_admin() or exists (
    select 1 from public.vendor_profiles vp
     where vp.id = vendor_bank_accounts.vendor_profile_id and vp.user_id = auth.uid()));
grant select on public.vendor_bank_accounts to authenticated;
grant select, insert, update, delete on public.vendor_bank_accounts to service_role;

insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('vendor_bank_confirmed', 'vendor', 'Payout account saved', 'Your payout account is saved.', '/vendor/account/payout/', '["in_app"]'::jsonb, null),
  ('vendor_bank_changed',   'vendor', 'Payout account changed', 'Your payout account was changed. To keep your account safe, payouts are paused for {{hours}} hours. If this was not you, contact support now.', '/vendor/account/payout/', '["in_app","push"]'::jsonb, null),
  ('vendor_bank_review',    'vendor', 'We are checking your account', 'The name on this account is not the same as your verified name. We will check it and tell you the result.', '/vendor/account/payout/', '["in_app"]'::jsonb, null),
  ('vendor_bank_approved',  'vendor', 'Payout account approved', 'We approved this account. Open the page and enter the account number again to finish.', '/vendor/account/payout/', '["in_app","push"]'::jsonb, null),
  ('vendor_bank_rejected',  'vendor', 'Payout account not approved', 'We could not approve this account. Use an account in your own name or your business name.', '/vendor/account/payout/', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;

-- Is this vendor's payout paused because the account was just changed? ----------------------
create or replace function public.vendor_bank_payouts_paused(p_vendor_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select a.payouts_paused_until > timezone('utc', now())
                     from public.vendor_bank_accounts a
                    where a.vendor_profile_id = p_vendor_profile_id), false);
$$;
revoke all on function public.vendor_bank_payouts_paused(uuid) from public, anon, authenticated;
grant execute on function public.vendor_bank_payouts_paused(uuid) to service_role;

-- Vendors cannot write the account, the subaccount or the pause themselves ---------------------
create or replace function public.vendor_payout_details_keep_confirmed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.vendor_bank_accounts;
begin
  if coalesce(current_setting('askalert.bank_internal', true), '') = 'on'
     or coalesce(auth.role(), '') = 'service_role' or public.is_admin() then
    return new;
  end if;
  select * into a from public.vendor_bank_accounts where vendor_profile_id = new.vendor_profile_id;
  if found then
    new.bank_name := a.bank_name;
    new.account_name := a.account_name;
    new.account_number_last4 := a.account_last4;
  end if;
  return new;
end;
$$;
drop trigger if exists vendor_payout_details_keep_confirmed on public.vendor_payout_details;
create trigger vendor_payout_details_keep_confirmed
  before insert or update on public.vendor_payout_details
  for each row execute function public.vendor_payout_details_keep_confirmed();

create or replace function public.vendor_profiles_guard_subaccount()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.flutterwave_subaccount_id is distinct from old.flutterwave_subaccount_id
     and not (coalesce(current_setting('askalert.bank_internal', true), '') = 'on'
              or coalesce(auth.role(), '') = 'service_role' or public.is_admin()) then
    raise exception 'vendor_profile_locked' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists vendor_profiles_guard_subaccount on public.vendor_profiles;
create trigger vendor_profiles_guard_subaccount
  before update of flutterwave_subaccount_id on public.vendor_profiles
  for each row execute function public.vendor_profiles_guard_subaccount();

-- What the page shows ---------------------------------------------------------------------------
create or replace function public.vendor_bank_state()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  vp    public.vendor_profiles;
  a     public.vendor_bank_accounts;
  c     public.vendor_bank_checks;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into vp from public.vendor_profiles where user_id = v_uid;
  if not found then
    raise exception 'not_a_vendor' using errcode = '42501';
  end if;
  select * into a from public.vendor_bank_accounts where vendor_profile_id = vp.id;
  select * into c from public.vendor_bank_checks
   where vendor_profile_id = vp.id and status in ('pending_review', 'approved', 'rejected')
   order by created_at desc limit 1;
  return jsonb_build_object(
    'identity_ok', vp.identity_check_status = 'matched',
    'account', case when a.vendor_profile_id is null then null else jsonb_build_object(
      'bank_name', a.bank_name, 'account_name', a.account_name, 'last4', a.account_last4,
      'confirmed_at', a.confirmed_at,
      'paused_until', case when a.payouts_paused_until > timezone('utc', now()) then a.payouts_paused_until end) end,
    'review', case when c.id is null then null else jsonb_build_object(
      'check_id', c.id, 'status', c.status, 'bank_name', c.bank_name, 'last4', c.account_last4,
      'resolved_name', c.resolved_name, 'note', c.review_note,
      'expired', c.expires_at < timezone('utc', now()) and c.status = 'approved') end);
end;
$$;
revoke all on function public.vendor_bank_state() from public, anon;
grant execute on function public.vendor_bank_state() to authenticated;

-- Edge Function calls (service role only) ------------------------------------------------------
create or replace function public.service_vendor_bank_context(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  vp      public.vendor_profiles;
  v_phone text;
begin
  select * into vp from public.vendor_profiles where user_id = p_user_id;
  if not found then
    return jsonb_build_object('vendor', false);
  end if;
  select phone_e164 into v_phone from public.profiles where id = p_user_id;
  return jsonb_build_object(
    'vendor', true,
    'vendor_profile_id', vp.id,
    'identity_ok', vp.identity_check_status = 'matched',
    'verified_names', to_jsonb(array_remove(array[nullif(btrim(vp.legal_name), ''), nullif(btrim(vp.business_name), '')], null)),
    'business_name', coalesce(nullif(btrim(vp.business_name), ''), nullif(btrim(vp.display_name), ''), 'AskAlert vendor'),
    'phone', v_phone);
end;
$$;
revoke all on function public.service_vendor_bank_context(uuid) from public, anon, authenticated;
grant execute on function public.service_vendor_bank_context(uuid) to service_role;

create or replace function public.service_vendor_bank_record_check(
  p_vendor_profile_id uuid, p_bank_code text, p_bank_name text, p_last4 text,
  p_resolved_name text, p_name_match text, p_score numeric
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if (select count(*) from public.vendor_bank_checks
       where vendor_profile_id = p_vendor_profile_id
         and created_at > timezone('utc', now()) - interval '1 hour') >= 6 then
    raise exception 'too_many_checks' using errcode = '22023';
  end if;
  update public.vendor_bank_checks set status = 'expired'
   where vendor_profile_id = p_vendor_profile_id and status = 'resolved';
  insert into public.vendor_bank_checks
    (vendor_profile_id, bank_code, bank_name, account_last4, resolved_name, name_match, match_score)
  values (p_vendor_profile_id, p_bank_code, left(p_bank_name, 120), p_last4, left(p_resolved_name, 200), p_name_match, p_score)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.service_vendor_bank_record_check(uuid, text, text, text, text, text, numeric) from public, anon, authenticated;
grant execute on function public.service_vendor_bank_record_check(uuid, text, text, text, text, text, numeric) to service_role;

create or replace function public.service_vendor_bank_get_check(p_user_id uuid, p_check_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.vendor_bank_checks;
begin
  select c0.* into c from public.vendor_bank_checks c0
    join public.vendor_profiles vp on vp.id = c0.vendor_profile_id
   where c0.id = p_check_id and vp.user_id = p_user_id;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'id', c.id, 'vendor_profile_id', c.vendor_profile_id, 'bank_code', c.bank_code, 'bank_name', c.bank_name,
    'last4', c.account_last4, 'resolved_name', c.resolved_name, 'name_match', c.name_match, 'status', c.status,
    'usable', c.status in ('resolved', 'approved') and c.expires_at > timezone('utc', now()));
end;
$$;
revoke all on function public.service_vendor_bank_get_check(uuid, uuid) from public, anon, authenticated;
grant execute on function public.service_vendor_bank_get_check(uuid, uuid) to service_role;

create or replace function public.service_vendor_bank_confirm(p_check_id uuid, p_subaccount_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c        public.vendor_bank_checks;
  a        public.vendor_bank_accounts;
  vp       public.vendor_profiles;
  v_hours  integer;
  v_change boolean;
  v_until  timestamptz;
begin
  select * into c from public.vendor_bank_checks where id = p_check_id for update;
  if not found or c.status not in ('resolved', 'approved') or c.expires_at <= timezone('utc', now()) then
    raise exception 'check_not_usable' using errcode = '22023';
  end if;
  if c.status = 'resolved' and c.name_match <> 'match' then
    raise exception 'needs_review' using errcode = '22023';
  end if;
  select * into vp from public.vendor_profiles where id = c.vendor_profile_id for update;
  if vp.identity_check_status <> 'matched' then
    raise exception 'identity_not_verified' using errcode = '22023';
  end if;

  select bank_change_pause_hours into v_hours from public.booking_policy_settings where id = 'default';
  select * into a from public.vendor_bank_accounts where vendor_profile_id = c.vendor_profile_id for update;
  v_change := found and (a.bank_code <> c.bank_code or a.account_last4 <> c.account_last4);
  v_until := case when v_change and coalesce(v_hours, 48) > 0
                  then timezone('utc', now()) + make_interval(hours => coalesce(v_hours, 48))
                  else a.payouts_paused_until end;

  perform set_config('askalert.bank_internal', 'on', true);
  perform set_config('askalert.vendor_internal', 'on', true);

  insert into public.vendor_bank_accounts as t
    (vendor_profile_id, bank_code, bank_name, account_name, account_last4, subaccount_ref, name_match,
     confirmed_at, changed_at, payouts_paused_until, updated_at)
  values (c.vendor_profile_id, c.bank_code, c.bank_name, c.resolved_name, c.account_last4, p_subaccount_ref,
          c.name_match, timezone('utc', now()), case when v_change then timezone('utc', now()) end, v_until,
          timezone('utc', now()))
  on conflict (vendor_profile_id) do update
    set bank_code = excluded.bank_code, bank_name = excluded.bank_name, account_name = excluded.account_name,
        account_last4 = excluded.account_last4, subaccount_ref = excluded.subaccount_ref,
        name_match = excluded.name_match, confirmed_at = excluded.confirmed_at,
        changed_at = case when v_change then timezone('utc', now()) else t.changed_at end,
        payouts_paused_until = excluded.payouts_paused_until, updated_at = excluded.updated_at;

  insert into public.vendor_payout_details (vendor_profile_id, bank_name, account_name, account_number_last4, updated_at)
  values (c.vendor_profile_id, c.bank_name, c.resolved_name, c.account_last4, timezone('utc', now()))
  on conflict (vendor_profile_id) do update
    set bank_name = excluded.bank_name, account_name = excluded.account_name,
        account_number_last4 = excluded.account_number_last4, updated_at = excluded.updated_at;

  update public.vendor_profiles
     set flutterwave_subaccount_id = coalesce(p_subaccount_ref, flutterwave_subaccount_id),
         payout_status = 'verified'
   where id = c.vendor_profile_id;
  update public.vendor_bank_checks set status = 'confirmed', confirmed_at = timezone('utc', now()) where id = c.id;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (vp.user_id::text, case when v_change then 'vendor_bank_changed' else 'vendor_bank_confirmed' end,
          'vendor_bank_accounts', c.vendor_profile_id,
          jsonb_build_object('check_id', c.id, 'bank_code', c.bank_code, 'last4', c.account_last4,
                             'name_match', c.name_match, 'paused_until', v_until));

  perform public.notify(vp.user_id::text, 'vendor',
    case when v_change then 'vendor_bank_changed' else 'vendor_bank_confirmed' end,
    jsonb_build_object('hours', coalesce(v_hours, 48)), null, 'vendor_bank_' || c.id::text,
    c.vendor_profile_id::text, null);

  return jsonb_build_object('ok', true, 'changed', v_change,
    'paused_until', case when v_change then v_until end);
end;
$$;
revoke all on function public.service_vendor_bank_confirm(uuid, text) from public, anon, authenticated;
grant execute on function public.service_vendor_bank_confirm(uuid, text) to service_role;

create or replace function public.service_vendor_bank_queue_review(p_check_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c  public.vendor_bank_checks;
  vp public.vendor_profiles;
begin
  select * into c from public.vendor_bank_checks where id = p_check_id for update;
  if not found or c.status <> 'resolved' or c.expires_at <= timezone('utc', now()) then
    raise exception 'check_not_usable' using errcode = '22023';
  end if;
  select * into vp from public.vendor_profiles where id = c.vendor_profile_id;
  update public.vendor_bank_checks
     set status = 'pending_review', expires_at = timezone('utc', now()) + interval '14 days'
   where id = c.id;
  perform public.notify(vp.user_id::text, 'vendor', 'vendor_bank_review', '{}'::jsonb, null,
    'vendor_bank_review:' || c.id::text, c.vendor_profile_id::text, null);
  perform public.notify_admins(
    'system', 'A vendor account name needs checking',
    'The name on a vendor payout account does not match the verified name.',
    'vendor_bank_check', c.id::text, '/admin/payouts/',
    'vendor_bank_review_admin:' || c.id::text, 'all', null, 'admin_operations');
  return jsonb_build_object('ok', true, 'status', 'pending_review');
end;
$$;
revoke all on function public.service_vendor_bank_queue_review(uuid) from public, anon, authenticated;
grant execute on function public.service_vendor_bank_queue_review(uuid) to service_role;

-- Admin review ------------------------------------------------------------------------------------
create or replace function public.admin_list_bank_reviews(p_status text default 'pending_review')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'status', c.status, 'bank_name', c.bank_name, 'last4', c.account_last4,
      'account_name', c.resolved_name, 'match_score', c.match_score, 'created_at', c.created_at,
      'review_note', c.review_note, 'reviewed_at', c.reviewed_at,
      'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
      'verified_name', vp.legal_name,
      'has_account', exists (select 1 from public.vendor_bank_accounts a where a.vendor_profile_id = c.vendor_profile_id)
    ) order by c.created_at desc)
    from public.vendor_bank_checks c
    join public.vendor_profiles vp on vp.id = c.vendor_profile_id
   where (p_status = 'all' or c.status = p_status)
     and c.status in ('pending_review', 'approved', 'rejected')), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_bank_reviews(text) from public, anon;
grant execute on function public.admin_list_bank_reviews(text) to authenticated;

create or replace function public.admin_decide_bank_review(p_check_id uuid, p_approve boolean, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  c     public.vendor_bank_checks;
  vp    public.vendor_profiles;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into c from public.vendor_bank_checks where id = p_check_id for update;
  if not found or c.status <> 'pending_review' then
    raise exception 'not_waiting_for_review' using errcode = '22023';
  end if;
  select * into vp from public.vendor_profiles where id = c.vendor_profile_id;
  update public.vendor_bank_checks
     set status = case when p_approve then 'approved' else 'rejected' end,
         review_note = left(btrim(p_reason), 500), reviewed_by = v_uid, reviewed_at = timezone('utc', now()),
         expires_at = case when p_approve then timezone('utc', now()) + interval '7 days' else expires_at end
   where id = c.id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (v_uid::text, 'vendor_bank_review_decided', 'vendor_bank_checks', c.id,
          jsonb_build_object('approved', p_approve, 'vendor_profile_id', c.vendor_profile_id));
  perform public.notify(vp.user_id::text, 'vendor',
    case when p_approve then 'vendor_bank_approved' else 'vendor_bank_rejected' end,
    '{}'::jsonb, null, 'vendor_bank_decision:' || c.id::text, c.vendor_profile_id::text, null);
  return jsonb_build_object('ok', true, 'status', case when p_approve then 'approved' else 'rejected' end);
end;
$$;
revoke all on function public.admin_decide_bank_review(uuid, boolean, text) from public, anon;
grant execute on function public.admin_decide_bank_review(uuid, boolean, text) to authenticated;

-- The pause length is a booking rule an admin can change.
alter function public.admin_update_booking_policy(jsonb, text) rename to admin_update_booking_policy_base;
revoke all on function public.admin_update_booking_policy_base(jsonb, text) from public, anon, authenticated;
grant execute on function public.admin_update_booking_policy_base(jsonb, text) to service_role;

create or replace function public.admin_update_booking_policy(p_patch jsonb, p_note text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res jsonb;
  v_h   integer;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied: only admin_super may change booking rules' using errcode = '42501';
  end if;
  if p_patch is not null and jsonb_typeof(p_patch) = 'object' and p_patch ? 'bank_change_pause_hours' then
    v_h := (p_patch->>'bank_change_pause_hours')::integer;
    if v_h is null or v_h < 0 or v_h > 720 then
      raise exception 'patch_invalid' using errcode = '22023';
    end if;
  end if;
  v_res := public.admin_update_booking_policy_base(p_patch, p_note);
  if v_h is not null then
    update public.booking_policy_settings set bank_change_pause_hours = v_h where id = 'default';
    v_res := v_res || jsonb_build_object('bank_change_pause_hours', v_h);
  end if;
  return v_res;
end;
$$;
revoke all on function public.admin_update_booking_policy(jsonb, text) from public, anon;
grant execute on function public.admin_update_booking_policy(jsonb, text) to authenticated;

-- A paused vendor's payouts do not go out, by hand or by the timer.

create or replace function public.admin_release_payout(
  p_payout_id uuid,
  p_note      text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_p   public.payouts;
  v_vendor_user uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into v_p from public.payouts where id = p_payout_id for update;
  if not found then
    raise exception 'payout_not_found' using errcode = 'P0002';
  end if;
  if v_p.status = 'processing' or v_p.status = 'paid' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'status', v_p.status);
  end if;
  if v_p.status <> 'pending' then
    raise exception 'payout_not_releasable' using errcode = '22023';
  end if;
  if v_p.frozen then
    raise exception 'payout_frozen' using errcode = '22023',
      detail = 'a dispute is open on this booking';
  end if;
  if public.vendor_bank_payouts_paused(v_p.vendor_profile_id) then
    raise exception 'payouts_paused' using errcode = '22023',
      detail = 'the vendor changed the payout account recently';
  end if;
  if v_p.eligible_at is null or v_p.eligible_at > timezone('utc', now()) then
    raise exception 'payout_not_eligible' using errcode = '22023',
      detail = 'the stage that releases this payout has not been reached';
  end if;

  update public.payouts
     set status = 'processing', released_by = v_uid, released_at = timezone('utc', now()),
         release_note = left(coalesce(p_note, ''), 500)
   where id = p_payout_id;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(v_uid::text, 'admin'), 'payout_released', 'payouts', p_payout_id,
          jsonb_build_object('reference', v_p.reference, 'amount_minor', v_p.amount_minor));

  if v_p.booking_id is not null then
    perform public.booking_write_event(v_p.booking_id, 'payout_released', 'admin', v_p.amount_minor,
      jsonb_build_object('stage', v_p.stage), 'payout_released:' || p_payout_id::text);
  end if;

  select vp.user_id into v_vendor_user from public.vendor_profiles vp where vp.id = v_p.vendor_profile_id;
  if v_vendor_user is not null then
    perform public.notify(v_vendor_user::text, 'vendor', 'payout.processing',
      jsonb_build_object('amount', public.format_naira_minor(v_p.amount_minor)),
      null, 'payout_processing:' || p_payout_id::text, p_payout_id::text, null);
  end if;

  return jsonb_build_object('ok', true, 'status', 'processing', 'reference', v_p.reference);
end;
$$;

create or replace function public.release_due_payouts()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.booking_policy_settings;
  v_p record;
  v_n integer := 0;
  v_vendor_user uuid;
begin
  select * into s from public.booking_policy_settings where id = 'default';
  if s.payout_release_mode <> 'automatic' then
    return 0;
  end if;
  for v_p in
    select * from public.payouts
     where status = 'pending' and not frozen
       and not public.vendor_bank_payouts_paused(vendor_profile_id)
       and eligible_at is not null and eligible_at <= timezone('utc', now())
     order by eligible_at
     for update skip locked
  loop
    update public.payouts
       set status = 'processing', released_at = timezone('utc', now()), release_note = 'automatic'
     where id = v_p.id;
    if v_p.booking_id is not null then
      perform public.booking_write_event(v_p.booking_id, 'payout_released', 'system', v_p.amount_minor,
        jsonb_build_object('stage', v_p.stage), 'payout_released:' || v_p.id::text);
    end if;
    select vp.user_id into v_vendor_user from public.vendor_profiles vp where vp.id = v_p.vendor_profile_id;
    if v_vendor_user is not null then
      perform public.notify(v_vendor_user::text, 'vendor', 'payout.processing',
        jsonb_build_object('amount', public.format_naira_minor(v_p.amount_minor)),
        null, 'payout_processing:' || v_p.id::text, v_p.id::text, null);
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

create or replace function public.admin_list_release_queue(p_state text default 'all')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mode text;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select payout_release_mode into v_mode from public.booking_policy_settings where id = 'default';
  return jsonb_build_object(
    'release_mode', v_mode,
    'rows', coalesce((
      select jsonb_agg(row_json order by sort_at) from (
        select
          jsonb_build_object(
            'id', po.id, 'booking_id', po.booking_id, 'stage', po.stage, 'reference', po.reference,
            'amount_minor', po.amount_minor, 'status', po.status, 'frozen', po.frozen,
            'eligible_at', po.eligible_at, 'release_note', po.release_note,
            'failure_reason', po.failure_reason,
            'paused_until', (select a.payouts_paused_until from public.vendor_bank_accounts a
                              where a.vendor_profile_id = po.vendor_profile_id
                                and a.payouts_paused_until > timezone('utc', now())),
            'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
            'state', case
              when po.status in ('processing', 'paid') then po.status
              when po.status = 'failed' then 'failed'
              when po.frozen then 'frozen'
              when public.vendor_bank_payouts_paused(po.vendor_profile_id) then 'paused'
              when po.eligible_at is not null and po.eligible_at <= timezone('utc', now()) then 'ready'
              else 'waiting' end,
            'ledger', coalesce((
              select jsonb_agg(jsonb_build_object(
                       'account', l.account, 'debit_minor', l.debit_minor, 'credit_minor', l.credit_minor,
                       'memo', l.memo) order by l.created_at, l.id)
                from public.ledger_entries l
               where l.payment_id = po.payment_id and l.refund_id is null and l.entry_group_id is not null), '[]'::jsonb)
          ) as row_json,
          coalesce(po.eligible_at, po.created_at) as sort_at
        from public.payouts po
        left join public.vendor_profiles vp on vp.id = po.vendor_profile_id
        where po.status in ('pending', 'processing', 'failed')
          and (p_state is null or p_state = 'all'
               or (p_state = 'ready' and po.status = 'pending' and not po.frozen and not public.vendor_bank_payouts_paused(po.vendor_profile_id) and po.eligible_at is not null and po.eligible_at <= timezone('utc', now()))
               or (p_state = 'frozen' and po.frozen)
               or (p_state = 'paused' and public.vendor_bank_payouts_paused(po.vendor_profile_id))
               or (p_state = 'failed' and po.status = 'failed'))
        limit 200
      ) q), '[]'::jsonb));
end;
$$;
