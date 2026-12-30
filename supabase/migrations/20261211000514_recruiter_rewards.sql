-- Prompt D, Part 5: cash rewards for people who bring vendors, off.
-- One reward for each vendor, paid by staff by hand, by two people. Nothing is paid before the warranty window of the first job has
-- passed, so nothing ever has to be asked back. There is no wallet and no second level.

insert into public.feature_switches (key, enabled) values ('recruiter_rewards_enabled', false) on conflict (key) do nothing;
insert into public.price_settings (key, value_minor, min_minor, max_minor, unit, grp, label) values
  ('recruiter_reward', 0, 0, 10000000, 'naira', 'recruiter', 'Reward for one vendor, unless the category has its own'),
  ('recruiter_month_cap', 5000000, 0, 100000000, 'naira', 'recruiter', 'Most one recruiter can earn in a month'),
  ('recruiter_budget', 0, 0, 1000000000, 'naira', 'recruiter', 'Budget for all rewards. The programme stops by itself when it is used'),
  ('recruiter_tax', 0, 0, 30, 'percent', 'recruiter', 'Withholding tax taken from a reward')
on conflict (key) do nothing;
insert into public.notification_templates (event_key, mode, title_tmpl, body_tmpl, deep_link, channels) values
  ('recruiter.update', 'buyer', '{{title}}', '{{body}}', '/app/recruiter/', '["in_app"]'::jsonb) on conflict (event_key) do nothing;
alter table public.plan_notices drop constraint plan_notices_kind_check;
alter table public.plan_notices add constraint plan_notices_kind_check check (kind in ('reminder', 'nudge', 'receipt', 'recruiter'));

/** The wording a recruiter accepts. A super admin adds it after it is approved; the switch cannot go on without it. */
create table public.recruiter_terms (
  version integer generated always as identity primary key,
  body text not null check (char_length(body) between 50 and 20000),
  created_by uuid not null,
  created_at timestamptz not null default timezone('utc', now())
);
create table public.recruiters (
  user_id uuid primary key references auth.users (id) on delete restrict,
  invite_id uuid not null unique references public.recruit_invites (id),
  status text not null default 'active' check (status in ('active', 'stopped')),
  terms_version integer not null references public.recruiter_terms (version),
  accepted_at timestamptz not null default timezone('utc', now()),
  stopped_at timestamptz
);
create table public.recruiter_amounts (
  category_slug text primary key check (category_slug ~ '^[a-z0-9-]{2,60}$'),
  amount_minor integer not null check (amount_minor between 0 and 10000000),
  updated_by uuid,
  updated_at timestamptz not null default timezone('utc', now())
);
create table public.recruiter_rewards (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default 'RW-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  recruiter_user_id uuid not null references public.recruiters (user_id),
  vendor_profile_id uuid not null unique references public.vendor_profiles (id) on delete restrict,
  status text not null default 'waiting' check (status in ('waiting', 'checking', 'ready', 'asked', 'approved', 'paid', 'cancelled')),
  wait_reason text check (wait_reason in ('month_cap', 'budget', 'no_amount')),
  category_slug text,
  booking_id uuid references public.bookings (id) on delete restrict,
  gross_minor integer not null default 0 check (gross_minor >= 0),
  tax_percent integer not null default 0 check (tax_percent between 0 and 30),
  tax_minor integer not null default 0 check (tax_minor between 0 and gross_minor),
  net_minor integer generated always as (gross_minor - tax_minor) stored,
  flags text[] not null default '{}',
  flags_cleared text[] not null default '{}',
  created_at timestamptz not null default timezone('utc', now()),
  earned_at timestamptz,
  clears_at timestamptz,
  ready_at timestamptz,
  asked_by uuid, asked_at timestamptz, bank_version text,
  approved_by uuid, approved_at timestamptz,
  paid_by uuid, paid_at timestamptz, paid_reference text check (paid_reference ~ '^[A-Za-z0-9 _/.-]{4,60}$'),
  cancelled_at timestamptz, cancel_reason text check (cancel_reason ~ '^[a-z_]{3,40}$'),
  check (approved_by is null or approved_by <> asked_by),
  check (status <> 'paid' or (approved_by is not null and paid_by is not null and paid_reference is not null))
);
create index recruiter_rewards_person on public.recruiter_rewards (recruiter_user_id, earned_at);

alter table public.recruiter_terms enable row level security;
alter table public.recruiters enable row level security;
alter table public.recruiter_amounts enable row level security;
alter table public.recruiter_rewards enable row level security;
create policy recruiter_terms_staff on public.recruiter_terms for select to authenticated using (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']));
create policy recruiters_staff on public.recruiters for select to authenticated using (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']));
create policy recruiter_amounts_staff on public.recruiter_amounts for select to authenticated using (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']));
create policy recruiter_rewards_staff on public.recruiter_rewards for select to authenticated using (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']));
revoke all on public.recruiter_terms, public.recruiters, public.recruiter_amounts, public.recruiter_rewards from public, anon, authenticated;

create function public.recruiter_switch_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.key = 'recruiter_rewards_enabled' and new.enabled and not exists (select 1 from public.recruiter_terms) then
    raise exception 'recruiter_terms_required' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger recruiter_switch_guard before insert or update on public.feature_switches for each row execute function public.recruiter_switch_guard();

create function public.recruiter_audit(p_action text, p_id uuid, p_data jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = public as $$
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (coalesce(auth.uid()::text, 'system'), p_action, 'recruiter_rewards', p_id, p_data);
$$;

/** In the app and by email. Amounts and references only: never a vendor's name. */
create function public.recruiter_tell(p_user uuid, p_title text, p_body text, p_key text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.notify(p_user::text, 'buyer', 'recruiter.update', jsonb_build_object('title', p_title, 'body', p_body), null, 'recruiter:' || p_key);
  insert into public.plan_notices (user_id, mode, kind, dedupe_key, title, body, path, email_status)
  values (p_user, 'buyer', 'recruiter', 'recruiter:' || p_key, p_title, p_body, '/app/recruiter/', 'queued') on conflict (dedupe_key) do nothing;
end;
$$;

create function public.recruiter_spent() returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(sum(gross_minor), 0)::bigint from public.recruiter_rewards where status <> 'cancelled';
$$;
create function public.recruiter_open() returns boolean language sql stable security definer set search_path = public as $$
  select public.feature_on('recruiter_rewards_enabled') and public.recruiter_spent() < public.usage_setting('recruiter_budget', 0);
$$;
create function public.recruiter_amount(p_category text) returns integer language sql stable security definer set search_path = public as $$
  select coalesce((select amount_minor from public.recruiter_amounts where category_slug = p_category), public.usage_setting('recruiter_reward', 0));
$$;

/** What two accounts must not share. The values stay inside the database. */
create function public.recruiter_marks(p_user uuid) returns table (reason text, mark text)
language sql stable security definer set search_path = public as $$
  select m.reason, m.mark from public.plug_marks(p_user) m
  union select 'same_device', d.device_hash from public.account_devices d where d.user_id = p_user
  union select 'same_phone', v.phone_e164 from public.verified_phones v where v.user_id = p_user
  union select 'same_phone', p.phone_e164 from public.profiles p where p.id = p_user and p.phone_e164 is not null;
$$;

create function public.recruiter_cancel(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare r public.recruiter_rewards;
begin
  update public.recruiter_rewards set status = 'cancelled', cancelled_at = timezone('utc', now()), cancel_reason = p_reason where id = p_id and status not in ('paid', 'cancelled') returning * into r;
  if r.id is null then return; end if;
  perform public.recruiter_audit('recruiter_reward_cancelled', r.id, jsonb_build_object('reason', p_reason, 'gross_minor', r.gross_minor));
  if r.earned_at is not null then
    perform public.recruiter_tell(r.recruiter_user_id, 'A reward was cancelled', 'Reward ' || r.ref || ' will not be paid. Open AskAlert to see why.', 'cancelled:' || r.id);
  end if;
end;
$$;

/** Moves one reward on, or back. Read from the booking, the refunds and the claims every time, never from what was true before. */
create function public.recruiter_check(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  r public.recruiter_rewards; vp public.vendor_profiles; j record; v_now timestamptz := timezone('utc', now()); v_block text; v_flags text[]; v_amount integer; v_tax integer; v_cat text; v_booking uuid; v_wait text;
begin
  select * into r from public.recruiter_rewards where id = p_id for update;
  if r.id is null or r.status in ('paid', 'cancelled') then return r.status; end if;
  select * into vp from public.vendor_profiles where id = r.vendor_profile_id;

  -- The same person twice: the recruiter as the vendor, or a vendor who was already brought in under another account.
  select m.reason into v_block from public.recruiter_marks(vp.user_id) m
   where m.reason in ('same_bank_account', 'same_identity', 'same_device', 'same_phone') and m.mark is not null and exists (
     select 1 from (select r.recruiter_user_id as u union
                    select v.user_id from public.recruiter_rewards o join public.vendor_profiles v on v.id = o.vendor_profile_id
                     where o.id <> r.id and (o.created_at, o.id) < (r.created_at, r.id) and o.cancel_reason is null) x
      cross join lateral public.recruiter_marks(x.u) k where k.reason = m.reason and k.mark = m.mark)
   order by m.reason limit 1;
  if v_block is not null then perform public.recruiter_cancel(r.id, v_block); return 'cancelled'; end if;
  if vp.status::text <> 'approved' then return r.status; end if;

  if r.booking_id is null then
    if not public.feature_on('recruiter_rewards_enabled') then return r.status; end if;
    -- The first paid job this vendor finished, by the rules the referral programme already uses.
    select b.id into v_booking from public.bookings b cross join lateral public.plug_job(vp.user_id, b.id) k
     where b.vendor_user_id = vp.user_id and b.completed_at is not null and (k.state in ('clear', 'reverse') or k.clears_at is not null) order by k.paid_at, b.id limit 1;
    if v_booking is null then return r.status; end if;
    j := public.plug_job(vp.user_id, v_booking);
    if j.state = 'reverse' then
      update public.recruiter_rewards set booking_id = v_booking where id = r.id;
      perform public.recruiter_cancel(r.id, j.reason);
      return 'cancelled';
    end if;
    select coalesce(q.category_slug, vp.category_slugs[1]) into v_cat from public.bookings b left join public.missions m on m.id = b.mission_id left join public.requests q on q.id = m.request_id where b.id = v_booking;
    perform pg_advisory_xact_lock(hashtext('recruiter_budget'));
    v_amount := public.recruiter_amount(v_cat);
    v_wait := case when v_amount = 0 then 'no_amount'
      when public.recruiter_spent() + v_amount > public.usage_setting('recruiter_budget', 0) then 'budget'
      when v_amount + (select coalesce(sum(o.gross_minor), 0) from public.recruiter_rewards o where o.recruiter_user_id = r.recruiter_user_id and o.status <> 'cancelled'
             and date_trunc('month', o.earned_at at time zone 'Africa/Lagos') = date_trunc('month', now() at time zone 'Africa/Lagos')) > public.usage_setting('recruiter_month_cap', 0) then 'month_cap' end;
    if v_wait is not null then
      update public.recruiter_rewards set wait_reason = v_wait where id = r.id;
      if v_wait = 'budget' then
        perform public.notify_admins('system', 'Recruiter rewards have stopped', 'The budget is used. A super admin can raise it in Usage costs and limits, Recruiter rewards.', null, null,
          '/supply/?tab=recruiters', 'recruiter_budget:' || public.usage_setting('recruiter_budget', 0) || ':' || to_char(now() at time zone 'Africa/Lagos', 'YYYYMM'), 'all', 'warn');
      end if;
      return r.status;
    end if;
    v_tax := public.usage_setting('recruiter_tax', 0);
    update public.recruiter_rewards set status = 'checking', wait_reason = null, category_slug = v_cat, booking_id = v_booking, gross_minor = v_amount, tax_percent = v_tax,
           tax_minor = round(v_amount * v_tax / 100.0)::integer, earned_at = v_now where id = r.id returning * into r;
    perform public.recruiter_tell(r.recruiter_user_id, 'You earned a reward', 'Reward ' || r.ref || ' can be paid after the warranty time of the job has passed.', 'earned:' || r.id);
  end if;

  j := public.plug_job(vp.user_id, r.booking_id);
  if j.state = 'reverse' then perform public.recruiter_cancel(r.id, j.reason); return 'cancelled'; end if;
  select coalesce(array_agg(distinct f.reason), '{}') into v_flags from (
    select m.reason from public.recruiter_marks(vp.user_id) m join public.recruiter_marks(r.recruiter_user_id) k using (reason, mark) where m.reason in ('same_address', 'same_card')
    union all
    select 'buyer_is_recruiter' from public.bookings b where b.id = r.booking_id and (b.buyer_user_id = r.recruiter_user_id or exists (
      select 1 from public.recruiter_marks(b.buyer_user_id) m join public.recruiter_marks(r.recruiter_user_id) k using (reason, mark) where m.reason <> 'same_address'))) f;
  v_flags := array(select distinct x from unnest(r.flags || v_flags) x order by 1);
  if v_flags <> r.flags then
    update public.recruiter_rewards set flags = v_flags where id = r.id;
    if r.status in ('ready', 'asked', 'approved') then r.status := 'checking'; end if;
    perform public.notify_admins('system', 'A recruiter reward needs a look', 'Open Finding vendors, Recruiters.', null, null, '/supply/?tab=recruiters', 'recruiter_flag:' || r.id || ':' || cardinality(v_flags), 'all', 'warn');
  end if;
  if j.state = 'clear' and v_flags <@ r.flags_cleared then
    if r.status = 'checking' then
      update public.recruiter_rewards set status = 'ready', ready_at = v_now, clears_at = j.clears_at where id = r.id;
      return 'ready';
    end if;
    return r.status;
  end if;
  -- A claim or a new flag after the window: whoever asked for the payment starts again.
  update public.recruiter_rewards set status = 'checking', clears_at = j.clears_at, asked_by = null, asked_at = null, bank_version = null, approved_by = null, approved_at = null where id = r.id;
  return 'checking';
end;
$$;

create function public.recruiter_run() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_new integer := 0; v_n integer := 0; r record;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  if public.recruiter_open() then
    -- Only the recruiter's own link counts, and only for someone who signed up after the terms were accepted.
    insert into public.recruiter_rewards (recruiter_user_id, vendor_profile_id)
    select c.user_id, v.id from public.recruiters c join public.recruit_touches t on t.invite_id = c.invite_id join public.vendor_profiles v on v.user_id = t.user_id
     where c.status = 'active' and t.user_id <> c.user_id on conflict (vendor_profile_id) do nothing;
    get diagnostics v_new = row_count;
  end if;
  for r in select id from public.recruiter_rewards where status not in ('paid', 'cancelled') order by created_at, id limit 2000 loop
    begin
      perform public.recruiter_check(r.id);
      v_n := v_n + 1;
    exception when others then
      perform public.ops_alert('recruiter_check', sqlstate);
    end;
  end loop;
  return jsonb_build_object('new', v_new, 'checked', v_n);
end;
$$;
select cron.schedule('askalert-recruiter-rewards', '25 * * * *', 'select public.recruiter_run()');

-- The recruiter ------------------------------------------------------------------------------------------------------------
create function public.my_recruiter() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); c public.recruiters; t public.recruiter_terms; v_open boolean := public.recruiter_open();
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into c from public.recruiters where user_id = v_uid;
  if c.user_id is null and not v_open then return jsonb_build_object('state', 'closed'); end if;
  select * into t from public.recruiter_terms order by version desc limit 1;
  return jsonb_build_object('state', case when c.user_id is null then 'join' when c.status = 'stopped' then 'stopped' when not v_open then 'paused' else 'open' end,
    'terms', case when c.user_id is null then jsonb_build_object('version', t.version, 'body', t.body) end,
    'code', case when c.status = 'active' then (select i.code from public.recruit_invites i where i.id = c.invite_id and i.revoked_at is null) end,
    'bank_ready', exists (select 1 from public.vendor_bank_accounts b join public.vendor_profiles v on v.id = b.vendor_profile_id where v.user_id = v_uid),
    'reward_minor', public.usage_setting('recruiter_reward', 0), 'month_cap_minor', public.usage_setting('recruiter_month_cap', 0), 'tax_percent', public.usage_setting('recruiter_tax', 0),
    'amounts', coalesce((select jsonb_agg(jsonb_build_object('category', a.category_slug, 'amount_minor', a.amount_minor) order by a.category_slug) from public.recruiter_amounts a), '[]'::jsonb),
    'signed_up', (select count(*) from public.recruiter_rewards r where r.recruiter_user_id = v_uid),
    'approved', (select count(*) from public.recruiter_rewards r join public.vendor_profiles v on v.id = r.vendor_profile_id where r.recruiter_user_id = v_uid and v.status = 'approved'),
    'rewards', coalesce((select jsonb_agg(jsonb_build_object('ref', r.ref, 'status', case when r.status in ('ready', 'asked', 'approved') then 'ready' else r.status end, 'wait', r.wait_reason,
        'gross_minor', r.gross_minor, 'tax_minor', r.tax_minor, 'net_minor', r.net_minor, 'at', coalesce(r.paid_at, r.cancelled_at, r.earned_at, r.created_at),
        'why', case when r.cancel_reason is null then null when r.cancel_reason in ('refunded', 'below_minimum') then 'refund' when r.cancel_reason in ('dispute_lost', 'chargeback') then 'dispute' else 'rules' end)
        order by r.created_at desc) from public.recruiter_rewards r where r.recruiter_user_id = v_uid), '[]'::jsonb));
end;
$$;

create function public.recruiter_join(p_version integer, p_accept boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_invite uuid; v_code text;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('recruiter:' || v_uid));
  if exists (select 1 from public.recruiters where user_id = v_uid) then return jsonb_build_object('ok', true); end if;
  if not public.recruiter_open() then raise exception 'not_open' using errcode = '22023'; end if;
  if p_accept is distinct from true or p_version is distinct from (select max(version) from public.recruiter_terms) then raise exception 'terms_required' using errcode = '22023'; end if;
  v_code := public.recruit_invite_code();
  insert into public.recruit_invites (code, source_key, recruiter_user_id, label, created_by) values (v_code, 'field_recruiter', v_uid, 'Recruiter', v_uid) returning id into v_invite;
  insert into public.recruiters (user_id, invite_id, terms_version) values (v_uid, v_invite, p_version);
  return jsonb_build_object('ok', true);
end;
$$;

-- Staff --------------------------------------------------------------------------------------------------------------------
create function public.admin_recruiter_rewards(p_state text default 'to_do') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_money boolean := public.has_admin_role(array['admin_super', 'admin_finance']);
begin
  perform public.supply_staff(array['admin_super', 'admin_operations', 'admin_finance']);
  if p_state not in ('to_do', 'open', 'paid', 'cancelled') then raise exception 'invalid_state' using errcode = '22023'; end if;
  return jsonb_build_object('on', public.feature_on('recruiter_rewards_enabled'), 'open', public.recruiter_open(), 'spent_minor', public.recruiter_spent(), 'budget_minor', public.usage_setting('recruiter_budget', 0),
    'recruiters', (select count(*) from public.recruiters where status = 'active'), 'rows', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'ref', r.ref, 'recruiter', p.public_code, 'recruiter_id', r.recruiter_user_id, 'stopped', c.status = 'stopped', 'vendor_profile_id', r.vendor_profile_id, 'status', r.status,
          'wait', r.wait_reason, 'category', r.category_slug, 'gross_minor', r.gross_minor, 'tax_minor', r.tax_minor, 'net_minor', r.net_minor,
          'flags', to_jsonb(array(select x from unnest(r.flags) x where not x = any (r.flags_cleared))), 'clears_at', r.clears_at, 'asked_by_me', r.asked_by = auth.uid(), 'paid_at', r.paid_at, 'paid_reference', case when v_money then r.paid_reference end,
          'cancel_reason', r.cancel_reason, 'bank', case when v_money then (select jsonb_build_object('bank', b.bank_name, 'name', b.account_name, 'last4', b.account_last4, 'paused', public.vendor_bank_payouts_paused(b.vendor_profile_id))
            from public.vendor_bank_accounts b join public.vendor_profiles v on v.id = b.vendor_profile_id where v.user_id = r.recruiter_user_id) end) order by r.created_at)
        from (select * from public.recruiter_rewards x where case p_state when 'to_do' then x.status in ('ready', 'asked', 'approved') or (x.status = 'checking' and not x.flags <@ x.flags_cleared)
                when 'open' then x.status in ('waiting', 'checking') else x.status = p_state end order by x.created_at limit 200) r
        join public.recruiters c on c.user_id = r.recruiter_user_id left join public.profiles p on p.id = r.recruiter_user_id), '[]'::jsonb));
end;
$$;

/** ask (one person), approve (another person, with a fresh code), send_back, paid (after the bank transfer was made by hand). */
create function public.admin_recruiter_pay(p_id uuid, p_step text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.recruiter_rewards; v_vendor uuid; v_bank text; v_state text; v_hours integer; v_who uuid;
begin
  perform public.supply_staff(array['admin_super', 'admin_finance']);
  perform public.recruiter_check(p_id);
  select * into r from public.recruiter_rewards where id = p_id for update;
  if r.id is null then raise exception 'reward_unknown' using errcode = 'P0002'; end if;
  select v.id into v_vendor from public.vendor_profiles v join public.vendor_bank_accounts b on b.vendor_profile_id = v.id where v.user_id = r.recruiter_user_id;
  v_bank := public.payout_approval_bank_version(v_vendor);
  select expiry_hours into v_hours from public.payout_approval_settings where id = 'default';
  if p_step in ('approve', 'paid') and (r.bank_version is distinct from v_bank or r.asked_at < timezone('utc', now()) - make_interval(hours => coalesce(v_hours, 48))) and r.status in ('asked', 'approved') then
    update public.recruiter_rewards set status = 'ready', asked_by = null, asked_at = null, bank_version = null, approved_by = null, approved_at = null where id = r.id;
    perform public.recruiter_audit('recruiter_payout_voided', r.id, jsonb_build_object('reason', case when r.bank_version is distinct from v_bank then 'bank_account_changed' else 'too_old' end));
    return jsonb_build_object('ok', false, 'code', 'ask_again');
  end if;
  if p_step = 'ask' then
    if r.status <> 'ready' then raise exception 'not_ready' using errcode = '22023'; end if;
    if v_vendor is null then raise exception 'bank_missing' using errcode = '22023'; end if;
    if public.vendor_bank_payouts_paused(v_vendor) then raise exception 'bank_paused' using errcode = '22023'; end if;
    update public.recruiter_rewards set status = 'asked', asked_by = auth.uid(), asked_at = timezone('utc', now()), bank_version = v_bank where id = r.id;
    for v_who in select distinct user_id from public.user_roles where role in ('admin_super', 'admin_finance') and status = 'active' and user_id <> auth.uid() loop
      perform public.notify_admins('system', 'A recruiter payout needs a second approval', 'Open Finding vendors, Recruiters.', null, null, '/supply/?tab=recruiters',
        'recruiter_ask:' || r.id || ':' || to_char(now(), 'YYYYMMDDHH24MI') || ':' || v_who, 'admin', 'info', null, v_who);
    end loop;
    v_state := 'asked';
  elsif p_step = 'approve' then
    if r.status <> 'asked' then raise exception 'not_ready' using errcode = '22023'; end if;
    if r.asked_by = auth.uid() then raise exception 'own_request' using errcode = '42501'; end if;
    if r.recruiter_user_id = auth.uid() then raise exception 'own_reward' using errcode = '42501'; end if;
    if not public.totp_entered_recently() then raise exception 'fresh_code_required' using errcode = '42501'; end if;
    update public.recruiter_rewards set status = 'approved', approved_by = auth.uid(), approved_at = timezone('utc', now()) where id = r.id;
    v_state := 'approved';
  elsif p_step = 'send_back' then
    if r.status not in ('asked', 'approved') then raise exception 'not_ready' using errcode = '22023'; end if;
    p_note := public.request_admin_reason(p_note, true);
    update public.recruiter_rewards set status = 'ready', asked_by = null, asked_at = null, bank_version = null, approved_by = null, approved_at = null where id = r.id;
    v_state := 'ready';
  elsif p_step = 'paid' then
    if r.status <> 'approved' then raise exception 'not_ready' using errcode = '22023'; end if;
    if coalesce(btrim(p_note), '') !~ '^[A-Za-z0-9 _/.-]{4,60}$' then raise exception 'reference_required' using errcode = '22023'; end if;
    update public.recruiter_rewards set status = 'paid', paid_by = auth.uid(), paid_at = timezone('utc', now()), paid_reference = btrim(p_note) where id = r.id;
    perform public.recruiter_tell(r.recruiter_user_id, 'Your reward was paid', 'Reward ' || r.ref || ': ₦' || to_char(r.net_minor / 100.0, 'FM999,999,990.00') || ' was sent to your bank account.', 'paid:' || r.id);
    v_state := 'paid';
  else
    raise exception 'invalid_step' using errcode = '22023';
  end if;
  perform public.recruiter_audit('recruiter_payout_' || p_step, r.id, jsonb_build_object('gross_minor', r.gross_minor, 'tax_minor', r.tax_minor, 'net_minor', r.net_minor));
  return jsonb_build_object('ok', true, 'status', v_state);
end;
$$;

create function public.admin_recruiter_review(p_id uuid, p_decision text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.recruiter_rewards; v_reason text;
begin
  perform public.supply_staff(array['admin_super', 'admin_operations']);
  v_reason := public.request_admin_reason(p_reason, true);
  select * into r from public.recruiter_rewards where id = p_id for update;
  if r.id is null then raise exception 'reward_unknown' using errcode = 'P0002'; end if;
  if r.status in ('paid', 'cancelled') then raise exception 'not_ready' using errcode = '22023'; end if;
  if p_decision = 'clear' then
    update public.recruiter_rewards set flags_cleared = flags where id = r.id;
  elsif p_decision = 'flag' then
    update public.recruiter_rewards set flags = array(select distinct x from unnest(flags || 'staff'::text) x order by 1), flags_cleared = array_remove(flags_cleared, 'staff'), status = case when status = 'waiting' then status else 'checking' end,
      asked_by = null, asked_at = null, bank_version = null, approved_by = null, approved_at = null where id = r.id;
  elsif p_decision = 'cancel' then
    perform public.recruiter_cancel(r.id, 'fraud');
  else
    raise exception 'invalid_decision' using errcode = '22023';
  end if;
  perform public.recruiter_audit('recruiter_review_' || p_decision, r.id, jsonb_build_object('reason', v_reason, 'flags', to_jsonb(r.flags)));
  if p_decision = 'clear' then perform public.recruiter_check(r.id); end if;
  return jsonb_build_object('ok', true);
end;
$$;

create function public.admin_stop_recruiter(p_user uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_reason text;
begin
  perform public.supply_staff(array['admin_super', 'admin_operations']);
  v_reason := public.request_admin_reason(p_reason, true);
  update public.recruiters set status = 'stopped', stopped_at = timezone('utc', now()) where user_id = p_user and status = 'active';
  if not found then raise exception 'recruiter_unknown' using errcode = 'P0002'; end if;
  update public.recruit_invites set revoked_at = timezone('utc', now()) where id = (select invite_id from public.recruiters where user_id = p_user) and revoked_at is null;
  perform public.recruiter_audit('recruiter_stopped', p_user, jsonb_build_object('reason', v_reason));
  return jsonb_build_object('ok', true);
end;
$$;

create function public.admin_recruiter_setup() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.supply_staff(array['admin_super', 'admin_operations', 'admin_finance']);
  return jsonb_build_object('terms', (select jsonb_build_object('version', t.version, 'body', t.body, 'created_at', t.created_at) from public.recruiter_terms t order by t.version desc limit 1),
    'amounts', coalesce((select jsonb_agg(jsonb_build_object('category', a.category_slug, 'amount_minor', a.amount_minor) order by a.category_slug) from public.recruiter_amounts a), '[]'::jsonb), 'default_minor', public.usage_setting('recruiter_reward', 0));
end;
$$;

create function public.admin_save_recruiter_terms(p_body text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v integer; v_reason text;
begin
  perform public.supply_staff(array['admin_super']);
  v_reason := public.request_admin_reason(p_reason, true);
  if char_length(btrim(coalesce(p_body, ''))) not between 50 and 20000 then raise exception 'terms_length' using errcode = '22023'; end if;
  insert into public.recruiter_terms (body, created_by) values (btrim(p_body), auth.uid()) returning version into v;
  perform public.recruiter_audit('recruiter_terms_saved', null, jsonb_build_object('version', v, 'reason', v_reason));
  return jsonb_build_object('ok', true, 'version', v);
end;
$$;

/** The amount for one category. Null takes the category's own amount away. Rewards already earned keep theirs. */
create function public.admin_save_recruiter_amount(p_category text, p_amount_minor integer, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_reason text; v_old integer;
begin
  perform public.supply_staff(array['admin_super']);
  v_reason := public.request_admin_reason(p_reason, true);
  if coalesce(p_category, '') !~ '^[a-z0-9-]{2,60}$' or p_amount_minor not between 0 and 10000000 then raise exception 'invalid_amount' using errcode = '22023'; end if;
  select amount_minor into v_old from public.recruiter_amounts where category_slug = p_category;
  if p_amount_minor is null then
    delete from public.recruiter_amounts where category_slug = p_category;
  else
    insert into public.recruiter_amounts (category_slug, amount_minor, updated_by) values (p_category, p_amount_minor, auth.uid())
    on conflict (category_slug) do update set amount_minor = excluded.amount_minor, updated_by = excluded.updated_by, updated_at = timezone('utc', now());
  end if;
  perform public.recruiter_audit('recruiter_amount_saved', null, jsonb_build_object('category', p_category, 'old', v_old, 'new', p_amount_minor, 'reason', v_reason));
  return jsonb_build_object('ok', true);
end;
$$;

/** One line for each month: what was paid, the tax taken out, and what reached people. For the accountant. */
create function public.admin_recruiter_books() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.supply_staff(array['admin_super', 'admin_finance', 'admin_readonly']);
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.month desc) from (
    select to_char(paid_at + interval '1 hour', 'YYYY-MM') as month, count(*) as rewards, sum(gross_minor)::bigint as gross_minor, sum(tax_minor)::bigint as tax_minor, sum(net_minor)::bigint as net_minor
      from public.recruiter_rewards where status = 'paid' group by 1) x), '[]'::jsonb);
end;
$$;

revoke all on function public.recruiter_switch_guard(), public.recruiter_audit(text, uuid, jsonb), public.recruiter_tell(uuid, text, text, text), public.recruiter_spent(), public.recruiter_open(), public.recruiter_amount(text),
  public.recruiter_marks(uuid), public.recruiter_cancel(uuid, text), public.recruiter_check(uuid), public.recruiter_run() from public, anon, authenticated;
grant execute on function public.recruiter_run() to service_role;
revoke all on function public.my_recruiter(), public.recruiter_join(integer, boolean), public.admin_recruiter_rewards(text), public.admin_recruiter_pay(uuid, text, text), public.admin_recruiter_review(uuid, text, text),
  public.admin_stop_recruiter(uuid, text), public.admin_recruiter_setup(), public.admin_save_recruiter_terms(text, text), public.admin_save_recruiter_amount(text, integer, text), public.admin_recruiter_books() from public, anon;
grant execute on function public.my_recruiter(), public.recruiter_join(integer, boolean), public.admin_recruiter_rewards(text), public.admin_recruiter_pay(uuid, text, text), public.admin_recruiter_review(uuid, text, text),
  public.admin_stop_recruiter(uuid, text), public.admin_recruiter_setup(), public.admin_save_recruiter_terms(text, text), public.admin_save_recruiter_amount(text, integer, text), public.admin_recruiter_books() to authenticated;
notify pgrst, 'reload schema';
