-- =============================================================================
-- Admin review of inspection money, and basic anti-collusion.
--  * No refund runs by itself. A refund started by a cancellation or a timer becomes a request that
--    an admin approves; it goes back to the original payment only.
--  * Payout review of the inspection share: manual_all (default), manual_new_vendors, auto_with_flags.
--    It applies while conditional release is switched on.
--  * A review queue has a target time; past it a super admin is alerted.
--  * Flags are shown to admins. They never penalise anyone by themselves.
--  * Inspection fee limits per service, optionally per area tier, seeded with starting values.
--  * The platform's share of an inspection fee has a minimum.
-- Down: supabase/rollbacks/20261211000037_refund_approval_reviews_flags_fees.down.sql
-- =============================================================================

alter table public.booking_policy_settings
  add column if not exists payout_review_mode text not null default 'manual_all'
    check (payout_review_mode in ('manual_all', 'manual_new_vendors', 'auto_with_flags')),
  add column if not exists new_vendor_jobs integer not null default 3 check (new_vendor_jobs between 0 and 1000);

alter table public.payouts
  add column if not exists review_status text
    check (review_status in ('pending', 'approved', 'rejected', 'info_requested')),
  add column if not exists review_note text,
  add column if not exists reviewed_by uuid references auth.users (id) on delete set null,
  add column if not exists reviewed_at timestamptz,
  add column if not exists review_due_at timestamptz,
  add column if not exists review_escalated_at timestamptz;

create table if not exists public.refund_requests (
  id            uuid primary key default gen_random_uuid(),
  payment_id    uuid not null references public.payments (id) on delete cascade,
  booking_id    uuid references public.bookings (id) on delete cascade,
  amount_minor  integer not null check (amount_minor > 0),
  reason_code   text not null,
  note          text,
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_at  timestamptz not null default timezone('utc', now()),
  due_at        timestamptz not null,
  escalated_at  timestamptz,
  decided_by    uuid references auth.users (id) on delete set null,
  decided_at    timestamptz,
  decision_note text,
  refund_id     uuid references public.refunds (id) on delete set null
);
create unique index if not exists refund_requests_one_pending_idx on public.refund_requests (payment_id) where status = 'pending';
alter table public.refund_requests enable row level security;
grant select, insert, update, delete on public.refund_requests to service_role;

-- Flags --------------------------------------------------------------------------------------------
create or replace function public.inspection_flags(p_booking_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  b        public.bookings;
  v_out    text[] := '{}';
  v_pair   integer;
  v_pjobs  integer;
  v_insp   integer;
  v_jobs   integer;
begin
  select * into b from public.bookings where id = p_booking_id;
  if not found then
    return v_out;
  end if;
  select count(*) filter (where x.inspection_fee_minor is not null),
         count(*) filter (where x.current_stage in ('service', 'done'))
    into v_pair, v_pjobs
    from public.bookings x where x.buyer_user_id = b.buyer_user_id and x.vendor_profile_id = b.vendor_profile_id;
  if v_pair >= 2 and v_pjobs = 0 then
    v_out := v_out || 'repeat_pair_no_job'::text;
  end if;
  select count(*) filter (where x.inspection_fee_minor is not null),
         count(*) filter (where x.current_stage in ('service', 'done'))
    into v_insp, v_jobs
    from public.bookings x where x.vendor_profile_id = b.vendor_profile_id;
  if v_insp >= 5 and v_jobs * 10 < v_insp * 3 then
    v_out := v_out || 'vendor_low_job_rate'::text;
  end if;
  if exists (select 1 from public.profiles p where p.id = b.buyer_user_id and p.created_at > timezone('utc', now()) - interval '14 days') then
    v_out := v_out || 'new_buyer'::text;
  end if;
  if exists (select 1 from public.vendor_profiles v where v.id = b.vendor_profile_id and v.created_at > timezone('utc', now()) - interval '14 days') then
    v_out := v_out || 'new_vendor'::text;
  end if;
  if b.arrived_at is not null and (
       exists (select 1 from public.refund_requests q where q.booking_id = b.id and q.status <> 'rejected')
       or exists (select 1 from public.job_price_cases c where c.booking_id = b.id and c.reason = 'inspection_not_done')) then
    v_out := v_out || 'refund_after_checkin'::text;
  end if;
  return v_out;
end;
$$;
revoke all on function public.inspection_flags(uuid) from public, anon, authenticated;
grant execute on function public.inspection_flags(uuid) to service_role;

-- Refunds wait for an admin ------------------------------------------------------------------------
alter function public.refund_booking_payment(uuid, text, text, integer) rename to refund_booking_payment_now;
revoke all on function public.refund_booking_payment_now(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.refund_booking_payment_now(uuid, text, text, integer) to service_role;

-- Same name and arguments as before, so every caller goes through here. An admin acting for
-- themselves is the approval. Anything else (a cancellation, a timer) only asks.
create or replace function public.refund_booking_payment(
  p_payment_id uuid, p_reason_code text, p_note text default '', p_amount_minor integer default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay     public.payments;
  v_b       public.bookings;
  s         public.booking_policy_settings;
  v_amount  integer;
  v_booking uuid;
  v_id      uuid;
  v_system  boolean := coalesce(current_setting('askalert.system_refund', true), '') = '1';
begin
  -- A goodwill amount is only ever an admin's own decision (the no-show review uses it).
  if auth.uid() is not null and (not v_system
      or (p_reason_code = 'admin_goodwill' and public.has_admin_role(array['admin_super', 'admin_operations']))) then
    if not public.has_admin_role(array['admin_super', 'admin_operations']) then
      raise exception 'permission_denied' using errcode = '42501';
    end if;
    return public.refund_booking_payment_now(p_payment_id, p_reason_code, p_note, p_amount_minor);
  end if;

  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;
  if v_pay.status not in ('paid', 'partially_refunded') then
    raise exception 'payment_not_refundable' using errcode = '22023';
  end if;
  v_booking := coalesce(v_pay.booking_id,
    (select ib.booking_id from public.inspection_bookings ib where ib.id = v_pay.inspection_booking_id));
  if p_reason_code = 'buyer_cancel_early' then
    select * into v_b from public.bookings where id = v_booking;
    if v_b.visit_scheduled_at is null
       or v_b.visit_scheduled_at - make_interval(hours => (public.get_booking_policy_settings()).cancel_free_hours)
          < timezone('utc', now()) then
      raise exception 'not_early_enough' using errcode = '22023';
    end if;
  end if;
  v_amount := public.booking_refund_amount(v_pay, p_reason_code, p_amount_minor);
  select * into s from public.booking_policy_settings where id = 'default';

  insert into public.refund_requests (payment_id, booking_id, amount_minor, reason_code, note, due_at)
  values (p_payment_id, v_booking, v_amount, p_reason_code, left(coalesce(p_note, ''), 500),
          timezone('utc', now()) + make_interval(hours => s.review_target_hours))
  on conflict (payment_id) where status = 'pending' do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.refund_requests where payment_id = p_payment_id and status = 'pending';
  else
    update public.payouts set frozen = true where payment_id = p_payment_id and status = 'pending';
    begin
      perform public.notify_admins('system', 'A refund is waiting for approval',
        'A booking refund was asked for. Check the booking and approve or reject it.',
        'booking', v_booking::text, '/admin/disputes/', 'refund_request:' || v_id::text,
        'all', null, 'admin_operations');
    exception when others then null;
    end;
  end if;
  return jsonb_build_object('ok', true, 'status', 'awaiting_approval', 'request_id', v_id, 'amount_minor', v_amount);
end;
$$;
revoke all on function public.refund_booking_payment(uuid, text, text, integer) from public, anon;
grant execute on function public.refund_booking_payment(uuid, text, text, integer) to authenticated, service_role;

create or replace function public.admin_decide_refund_request(p_request_id uuid, p_outcome text, p_note text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  q      public.refund_requests;
  v_note text := btrim(coalesce(p_note, ''));
  v_res  jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_outcome not in ('approve', 'reject') then
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;
  if char_length(v_note) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into q from public.refund_requests where id = p_request_id for update;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;
  if q.status <> 'pending' then
    raise exception 'request_not_pending' using errcode = '22023';
  end if;
  update public.refund_requests
     set status = case when p_outcome = 'approve' then 'approved' else 'rejected' end,
         decided_by = auth.uid(), decided_at = timezone('utc', now()), decision_note = left(v_note, 500)
   where id = q.id;
  -- The payout is no longer paused for this request, unless something else is open.
  update public.payouts po set frozen = false
   where po.payment_id = q.payment_id and po.status = 'pending'
     and not exists (select 1 from public.job_price_cases c where c.booking_id = po.booking_id and c.status = 'open')
     and not exists (select 1 from public.visit_cases c where c.booking_id = po.booking_id and c.status = 'open');
  if p_outcome = 'approve' then
    v_res := public.refund_booking_payment_now(q.payment_id, q.reason_code, v_note,
      case when q.reason_code in ('admin_goodwill', 'dispute_resolution', 'buyer_cancel_late') then q.amount_minor end);
    update public.refund_requests set refund_id = (v_res->>'refund_id')::uuid where id = q.id;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'refund_request_' || p_outcome, 'refund_requests', q.id,
          jsonb_build_object('booking_id', q.booking_id, 'amount_minor', q.amount_minor, 'reason_code', q.reason_code));
  return jsonb_build_object('ok', true, 'refund', v_res);
end;
$$;
revoke all on function public.admin_decide_refund_request(uuid, text, text) from public, anon;
grant execute on function public.admin_decide_refund_request(uuid, text, text) to authenticated;

-- Payout review ------------------------------------------------------------------------------------
create or replace function public.payout_review_required(p_booking_id uuid, p_vendor_profile_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.booking_policy_settings;
begin
  select * into s from public.booking_policy_settings where id = 'default';
  if not s.conditional_payout_release then
    return false;
  end if;
  if s.payout_review_mode = 'manual_all' then
    return true;
  end if;
  if s.payout_review_mode = 'manual_new_vendors' then
    return (select count(*) from public.bookings b
             where b.vendor_profile_id = p_vendor_profile_id and b.current_stage = 'done') < s.new_vendor_jobs;
  end if;
  return cardinality(public.inspection_flags(p_booking_id)) > 0;
end;
$$;
revoke all on function public.payout_review_required(uuid, uuid) from public, anon, authenticated;

-- While a review is needed and not given, or the job price is missing, the share has no release date.
-- Release screens and the automatic timer both look at that date, so neither can pay it.
create or replace function public.payout_inspection_gate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.stage <> 'inspection_fee' or new.booking_id is null or new.status <> 'pending' then
    return new;
  end if;
  if new.review_status is distinct from 'approved'
     and public.payout_review_required(new.booking_id, new.vendor_profile_id) then
    if new.eligible_at is not null and new.review_status is null then
      new.review_status := 'pending';
      new.review_due_at := timezone('utc', now())
        + make_interval(hours => (select review_target_hours from public.booking_policy_settings where id = 'default'));
    end if;
    new.eligible_at := null;
  end if;
  return new;
end;
$$;
revoke all on function public.payout_inspection_gate() from public, anon, authenticated;
drop trigger if exists payout_inspection_gate on public.payouts;
create trigger payout_inspection_gate before insert or update on public.payouts
  for each row execute function public.payout_inspection_gate();

create or replace function public.admin_decide_inspection_review(p_payout_id uuid, p_outcome text, p_note text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  po     public.payouts;
  b      public.bookings;
  v_note text := btrim(coalesce(p_note, ''));
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_outcome not in ('approve', 'reject', 'request_info') then
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;
  if p_outcome <> 'approve' and char_length(v_note) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into po from public.payouts where id = p_payout_id for update;
  if not found or po.stage <> 'inspection_fee' then
    raise exception 'payout_not_found' using errcode = 'P0002';
  end if;
  if po.status <> 'pending' then
    raise exception 'payout_not_releasable' using errcode = '22023';
  end if;
  select * into b from public.bookings where id = po.booking_id;
  update public.payouts
     set review_status = case p_outcome when 'approve' then 'approved' when 'reject' then 'rejected' else 'info_requested' end,
         review_note = left(v_note, 500), reviewed_by = auth.uid(), reviewed_at = timezone('utc', now()),
         -- Payable now if the price has been sent; otherwise when it is.
         eligible_at = case when p_outcome = 'approve'
                             and not (b.current_stage = 'job_price' and b.job_price_minor is null)
                            then timezone('utc', now()) end
   where id = po.id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'inspection_payout_' || p_outcome, 'payouts', po.id,
          jsonb_build_object('booking_id', po.booking_id, 'amount_minor', po.amount_minor));
  if p_outcome = 'request_info' then
    begin
      perform public.notify_vendor_booking_event(b.vendor_user_id, 'payout_info_requested',
        'We need a little more information', 'Our team has a question about your inspection payout. Open the booking.',
        '/vendor/bookings/detail/?id=' || b.id::text, jsonb_build_object('booking_id', b.id));
    exception when others then null;
    end;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_decide_inspection_review(uuid, text, text) from public, anon;
grant execute on function public.admin_decide_inspection_review(uuid, text, text) to authenticated;

create or replace function public.admin_list_inspection_reviews()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'payouts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', po.id, 'booking_id', po.booking_id, 'amount_minor', po.amount_minor,
        'status', po.review_status, 'note', po.review_note, 'due_at', po.review_due_at,
        'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
        'checked_in_at', b.arrived_at,
        'code_confirmed', coalesce(b.arrival_proof = 'code', false),
        -- From check-in to the vendor marking the visit done.
        'minutes_on_site', (select floor(extract(epoch from (e.created_at - b.arrived_at)) / 60)::integer
                              from public.booking_events e
                             where e.booking_id = b.id and e.event_key = 'visit_done' and b.arrived_at is not null
                             order by e.created_at limit 1),
        'price_sent', b.job_price_minor is not null,
        'chat_flags', (select count(*)::integer from public.messages m
                         join public.conversations cv on cv.id = m.conversation_id
                         join public.missions mi on mi.request_id = cv.request_id
                        where mi.id = b.mission_id and m.filtered),
        'prior_bookings', (select count(*)::integer from public.bookings x
                            where x.buyer_user_id = b.buyer_user_id and x.vendor_profile_id = b.vendor_profile_id
                              and x.id <> b.id),
        'flags', to_jsonb(public.inspection_flags(b.id))) order by po.review_due_at)
      from public.payouts po
      join public.bookings b on b.id = po.booking_id
      left join public.vendor_profiles vp on vp.id = po.vendor_profile_id
     where po.stage = 'inspection_fee' and po.status = 'pending'
       and po.review_status in ('pending', 'info_requested', 'rejected')), '[]'::jsonb),
    'refunds', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id, 'booking_id', q.booking_id, 'amount_minor', q.amount_minor, 'reason_code', q.reason_code,
        'requested_at', q.requested_at, 'due_at', q.due_at,
        'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
        'checked_in_at', b.arrived_at, 'code_confirmed', coalesce(b.arrival_proof = 'code', false),
        'flags', to_jsonb(public.inspection_flags(q.booking_id))) order by q.due_at)
      from public.refund_requests q
      left join public.bookings b on b.id = q.booking_id
      left join public.vendor_profiles vp on vp.id = b.vendor_profile_id
     where q.status = 'pending'), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_list_inspection_reviews() from public, anon;
grant execute on function public.admin_list_inspection_reviews() to authenticated;

-- Past the target time, a super admin is told, once ------------------------------------------------
create or replace function public.escalate_money_reviews()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r     record;
  v_now timestamptz := timezone('utc', now());
  v_n   integer := 0;
begin
  for r in
    update public.refund_requests set escalated_at = v_now
     where status = 'pending' and escalated_at is null and due_at <= v_now
    returning id, booking_id
  loop
    v_n := v_n + 1;
    begin
      perform public.notify_admins('system', 'A refund approval is past its target time',
        'A refund has waited past the target time. Approve or reject it.',
        'booking', r.booking_id::text, '/admin/disputes/', 'refund_escalated:' || r.id::text, 'role', 'critical', 'admin_super');
    exception when others then null;
    end;
  end loop;
  for r in
    update public.payouts set review_escalated_at = v_now
     where status = 'pending' and review_status = 'pending' and review_escalated_at is null and review_due_at <= v_now
    returning id, booking_id
  loop
    v_n := v_n + 1;
    begin
      perform public.notify_admins('system', 'A payout review is past its target time',
        'A vendor payout review has waited past the target time.',
        'booking', r.booking_id::text, '/admin/disputes/', 'payout_review_escalated:' || r.id::text, 'role', 'critical', 'admin_super');
    exception when others then null;
    end;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.escalate_money_reviews() from public, anon, authenticated;
grant execute on function public.escalate_money_reviews() to service_role;

alter function public.process_booking_timers() rename to process_booking_timers_pre37;
create or replace function public.process_booking_timers()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.process_booking_timers_pre37();
  perform public.escalate_money_reviews();
end;
$$;
revoke all on function public.process_booking_timers() from public, anon, authenticated;
grant execute on function public.process_booking_timers() to service_role;

-- The buyer is told a refund is waiting for approval -------------------------------------------------
alter function public.get_booking_plan(uuid) rename to get_booking_plan_pre37;
revoke all on function public.get_booking_plan_pre37(uuid) from public, anon, authenticated;
grant execute on function public.get_booking_plan_pre37(uuid) to service_role;

create or replace function public.get_booking_plan(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan jsonb := public.get_booking_plan_pre37(p_booking_id);
begin
  return v_plan || jsonb_build_object('refund_awaiting_minor',
    (select sum(amount_minor)::integer from public.refund_requests where booking_id = p_booking_id and status = 'pending'));
end;
$$;
revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

-- Settings ------------------------------------------------------------------------------------------
alter function public.admin_update_booking_policy(jsonb, text) rename to admin_update_booking_policy_pre37;
revoke all on function public.admin_update_booking_policy_pre37(jsonb, text) from public, anon, authenticated;

create or replace function public.admin_update_booking_policy(p_patch jsonb, p_note text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res   jsonb;
  v_old   public.booking_policy_settings;
  v_new   public.booking_policy_settings;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied: only admin_super may change booking rules' using errcode = '42501';
  end if;
  select * into v_old from public.booking_policy_settings where id = 'default';
  v_res := public.admin_update_booking_policy_pre37(p_patch, p_note);
  if p_patch ?| array['conditional_payout_release', 'review_target_hours', 'payout_review_mode', 'new_vendor_jobs'] then
    -- The column checks refuse an unknown mode or an out-of-range number.
    update public.booking_policy_settings
       set conditional_payout_release = coalesce((p_patch->>'conditional_payout_release')::boolean, conditional_payout_release),
           review_target_hours = coalesce((p_patch->>'review_target_hours')::integer, review_target_hours),
           payout_review_mode = coalesce(p_patch->>'payout_review_mode', payout_review_mode),
           new_vendor_jobs = coalesce((p_patch->>'new_vendor_jobs')::integer, new_vendor_jobs)
     where id = 'default'
    returning * into v_new;
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, 'booking_policy_updated', 'booking_policy_settings', null, jsonb_build_object(
      'old', jsonb_build_object('conditional_payout_release', v_old.conditional_payout_release, 'review_target_hours', v_old.review_target_hours,
                                'payout_review_mode', v_old.payout_review_mode, 'new_vendor_jobs', v_old.new_vendor_jobs),
      'new', jsonb_build_object('conditional_payout_release', v_new.conditional_payout_release, 'review_target_hours', v_new.review_target_hours,
                                'payout_review_mode', v_new.payout_review_mode, 'new_vendor_jobs', v_new.new_vendor_jobs),
      'note', coalesce(p_note, '')));
  end if;
  return v_res;
end;
$$;
revoke all on function public.admin_update_booking_policy(jsonb, text) from public, anon;
grant execute on function public.admin_update_booking_policy(jsonb, text) to authenticated;

-- Fee limits per area tier -------------------------------------------------------------------------
create table if not exists public.area_fee_tiers (
  area_slug text primary key,
  tier      text not null check (tier ~ '^[a-z0-9_-]{1,30}$')
);
create table if not exists public.inspection_fee_tier_limits (
  category_slug text not null,
  service_slug  text not null,
  tier          text not null,
  min_minor     integer not null check (min_minor >= 0),
  max_minor     integer not null,
  primary key (category_slug, service_slug, tier),
  check (min_minor <= max_minor)
);
alter table public.area_fee_tiers enable row level security;
alter table public.inspection_fee_tier_limits enable row level security;
grant select, insert, update, delete on public.area_fee_tiers, public.inspection_fee_tier_limits to service_role;

create or replace function public.admin_set_fee_tier(p_area_slug text, p_tier text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if coalesce(p_tier, '') = '' then
    delete from public.area_fee_tiers where area_slug = p_area_slug;
  else
    insert into public.area_fee_tiers (area_slug, tier) values (p_area_slug, p_tier)
    on conflict (area_slug) do update set tier = excluded.tier;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'area_fee_tier_set', 'area_fee_tiers', null, jsonb_build_object('area', p_area_slug, 'tier', p_tier));
end;
$$;
revoke all on function public.admin_set_fee_tier(text, text) from public, anon;
grant execute on function public.admin_set_fee_tier(text, text) to authenticated;

create or replace function public.admin_set_fee_limit(
  p_category_slug text, p_service_slug text, p_tier text, p_min_minor integer, p_max_minor integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_min_minor is null or p_max_minor is null or p_min_minor < 0 or p_max_minor < p_min_minor then
    raise exception 'inspection_fee_limits_invalid' using errcode = '22023';
  end if;
  if coalesce(p_tier, '') = '' then
    insert into public.catalog_service_rules (category_slug, service_slug, inspection_fee_min_minor, inspection_fee_max_minor, inspection_fee_default_minor, updated_by)
    values (p_category_slug, p_service_slug, p_min_minor, p_max_minor, p_min_minor, auth.uid())
    on conflict (category_slug, service_slug) do update
      set inspection_fee_min_minor = excluded.inspection_fee_min_minor,
          inspection_fee_max_minor = excluded.inspection_fee_max_minor,
          inspection_fee_default_minor = least(greatest(public.catalog_service_rules.inspection_fee_default_minor,
                                                        excluded.inspection_fee_min_minor), excluded.inspection_fee_max_minor),
          updated_by = auth.uid(), updated_at = timezone('utc', now());
  else
    insert into public.inspection_fee_tier_limits (category_slug, service_slug, tier, min_minor, max_minor)
    values (p_category_slug, p_service_slug, p_tier, p_min_minor, p_max_minor)
    on conflict (category_slug, service_slug, tier) do update set min_minor = excluded.min_minor, max_minor = excluded.max_minor;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'inspection_fee_limit_set', 'catalog_service_rules', null,
    jsonb_build_object('category', p_category_slug, 'service', p_service_slug, 'tier', p_tier, 'min', p_min_minor, 'max', p_max_minor));
end;
$$;
revoke all on function public.admin_set_fee_limit(text, text, text, integer, integer) from public, anon;
grant execute on function public.admin_set_fee_limit(text, text, text, integer, integer) to authenticated;

create or replace function public.admin_list_fee_limits()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'services', coalesce((select jsonb_agg(jsonb_build_object('category_slug', r.category_slug, 'service_slug', r.service_slug,
                           'min_minor', r.inspection_fee_min_minor, 'max_minor', r.inspection_fee_max_minor) order by r.category_slug, r.service_slug)
                          from public.catalog_service_rules r), '[]'::jsonb),
    'tiers', coalesce((select jsonb_agg(to_jsonb(t) order by t.category_slug, t.service_slug, t.tier)
                         from public.inspection_fee_tier_limits t), '[]'::jsonb),
    'areas', coalesce((select jsonb_agg(to_jsonb(a) order by a.area_slug) from public.area_fee_tiers a), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_list_fee_limits() from public, anon;
grant execute on function public.admin_list_fee_limits() to authenticated;

-- Starting values (to be tested in the pilot). Only rows still on the open default are changed.
insert into public.catalog_service_rules (category_slug, service_slug, inspection_fee_min_minor, inspection_fee_max_minor, inspection_fee_default_minor)
select v.cat, v.svc, v.lo, v.hi, v.lo
  from (values
    ('home-care', 'plumbing', 500000, 1000000),
    ('home-care', 'electrical', 500000, 1000000),
    ('home-care', 'ac-servicing', 500000, 1000000),
    ('home-care', 'ac-repair', 500000, 1000000),
    ('home-care', 'generator-repair-servicing', 800000, 1500000),
    ('home-care', 'solar-inverter', 1000000, 2500000),
    ('auto-services', 'diagnostics-and-inspection', 800000, 1500000),
    ('carpentry', 'custom-furniture', 1000000, 3000000),
    ('carpentry', 'kitchen-cabinets', 1000000, 3000000),
    ('carpentry', 'pop-and-ceilings', 1000000, 3000000),
    ('carpentry', 'painting', 1000000, 3000000),
    ('carpentry', 'doors-and-frames', 1000000, 3000000),
    ('carpentry', 'wall-panelling', 1000000, 3000000),
    ('carpentry', 'flooring', 1000000, 3000000)
  ) as v(cat, svc, lo, hi)
on conflict (category_slug, service_slug) do update
  set inspection_fee_min_minor = excluded.inspection_fee_min_minor,
      inspection_fee_max_minor = excluded.inspection_fee_max_minor,
      inspection_fee_default_minor = excluded.inspection_fee_default_minor
  where public.catalog_service_rules.inspection_fee_min_minor = 0
    and public.catalog_service_rules.inspection_fee_max_minor = 5000000;

-- The limits for one quote, checked where the fee is set: area tier first, range in the error.
create or replace function public.quotes_validate_type()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tier jsonb;
  v_slug  text;
  v_rules jsonb;
  v_policy text;
  v_fee_changed boolean;
begin
  new.quote_type := case when new.kind = 'inspection_offer' then 'inspection_first' else 'fixed' end;

  -- Structured terms may arrive in the breakdown from the app or WhatsApp parser.
  if new.includes_materials is null and jsonb_typeof(new.breakdown->'includesMaterials') = 'boolean' then
    new.includes_materials := (new.breakdown->>'includesMaterials')::boolean;
  end if;
  if new.includes_transport is null and jsonb_typeof(new.breakdown->'includesTransport') = 'boolean' then
    new.includes_transport := (new.breakdown->>'includesTransport')::boolean;
  end if;
  if new.earliest_availability is null and jsonb_typeof(new.breakdown->'earliestAvailability') = 'string' then
    new.earliest_availability := left(new.breakdown->>'earliestAvailability', 200);
  end if;
  if new.conditions is null and jsonb_typeof(new.breakdown->'conditions') = 'string' then
    new.conditions := left(new.breakdown->>'conditions', 1000);
  end if;

  if new.status not in ('sent', 'viewed', 'countered') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_fee_changed := true;
  else
    v_fee_changed := new.amount_minor is distinct from old.amount_minor
      or new.kind is distinct from old.kind
      or old.status = 'draft';
  end if;
  if not v_fee_changed then
    return new;
  end if;

  v_slug  := public.quote_service_slug(new.request_id, new.request_item_id);
  v_rules := public.catalog_inspection_rules(
    coalesce(v_slug, ''),
    (select r.category_slug from public.requests r where r.id = new.request_id));
  v_policy := v_rules->>'inspection_policy';

  if new.quote_type = 'fixed' and v_policy = 'required' then
    raise exception 'inspection_required' using errcode = '22023',
      detail = 'this service needs an inspection first';
  end if;
  if new.quote_type = 'inspection_first' then
    if v_policy = 'none' then
      raise exception 'inspection_not_allowed' using errcode = '22023';
    end if;
    -- A limit set for the request's area tier wins over the service's own limits.
    select jsonb_build_object('fee_min_minor', t.min_minor, 'fee_max_minor', t.max_minor) into v_tier
      from public.requests r
      join public.area_fee_tiers a on a.area_slug = r.area_slug
      join public.inspection_fee_tier_limits t on t.tier = a.tier and t.category_slug = r.category_slug and t.service_slug = coalesce(v_slug, '')
     where r.id = new.request_id;
    v_rules := v_rules || coalesce(v_tier, '{}'::jsonb);
    if new.amount_minor < (v_rules->>'fee_min_minor')::integer
       or new.amount_minor > (v_rules->>'fee_max_minor')::integer then
      raise exception 'inspection_fee_out_of_range: allowed % to %',
        public.format_naira_minor((v_rules->>'fee_min_minor')::integer),
        public.format_naira_minor((v_rules->>'fee_max_minor')::integer)
        using errcode = '22023',
              detail = format('allowed %s to %s', (v_rules->>'fee_min_minor'), (v_rules->>'fee_max_minor'));
    end if;
  end if;

  return new;
end;
$$;

-- A minimum for the platform's share ----------------------------------------------------------------
alter table public.rate_settings
  add column if not exists insp_fee_platform_min_minor integer not null default 100000
    check (insp_fee_platform_min_minor >= 0);
alter table public.rate_settings alter column insp_fee_platform_share_pct set default 20;
-- Rates are never edited in place: a new row takes over, only where nobody had changed the old default.
insert into public.rate_settings
select (jsonb_populate_record(r, jsonb_build_object(
          'id', gen_random_uuid(), 'effective_from', timezone('utc', now()), 'insp_fee_platform_share_pct', 20))).*
  from public.get_active_rate_settings() r
 where r.id is not null and r.insp_fee_platform_share_pct = 50;

alter function public.admin_update_rate_settings(jsonb, timestamptz, text) rename to admin_update_rate_settings_pre37;
revoke all on function public.admin_update_rate_settings_pre37(jsonb, timestamptz, text) from public, anon, authenticated;

create or replace function public.admin_update_rate_settings(
  p_patch jsonb, p_effective_from timestamptz default null, p_note text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old public.rate_settings;
  v_res jsonb;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied: only admin_super may update rate settings' using errcode = '42501';
  end if;
  select * into v_old from public.get_active_rate_settings();
  v_res := public.admin_update_rate_settings_pre37(p_patch, p_effective_from, p_note);
  update public.rate_settings
     set insp_fee_platform_min_minor = coalesce((p_patch->>'insp_fee_platform_min_minor')::integer, v_old.insp_fee_platform_min_minor)
   where id = (v_res->>'id')::uuid;
  return v_res;
end;
$$;
revoke all on function public.admin_update_rate_settings(jsonb, timestamptz, text) from public, anon;
grant execute on function public.admin_update_rate_settings(jsonb, timestamptz, text) to authenticated;

-- The split, with the minimum applied to the inspection fee.
create or replace function public.split_payment(
  p_amount_minor          integer,
  p_purpose               text,
  p_settings              jsonb,
  p_credited_commission   integer default 0,
  p_full_job_price_minor  integer default null
)
returns jsonb
language plpgsql
immutable
as $$
declare
  v_commission_pct           numeric;
  v_vat_enabled              boolean;
  v_vat_pct                  numeric;
  v_prices_include_vat       boolean;
  v_fee_bearer               text;
  v_processor_fee            integer;
  v_insp_platform_share_pct  numeric;
  v_commission               integer;
  v_vat                      integer;
  v_vendor_amount            integer;
  v_total_commission         integer;
  v_processor_vendor_borne   integer;
  v_processor_platform_borne integer;
  v_buyer_vat                boolean;
begin
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'split_payment: amount_minor must be a positive integer'
      using errcode = '22023';
  end if;
  if p_settings is null then
    raise exception 'split_payment: settings snapshot is required'
      using errcode = '22023';
  end if;

  v_commission_pct          := coalesce((p_settings->>'commission_pct')::numeric, 10);
  v_vat_enabled             := coalesce((p_settings->>'vat_enabled')::boolean, false);
  v_vat_pct                 := coalesce((p_settings->>'vat_pct')::numeric, 7.5);
  v_prices_include_vat      := coalesce((p_settings->>'prices_include_vat')::boolean, false);
  v_fee_bearer              := coalesce(p_settings->>'processor_fee_bearer', 'platform');
  v_processor_fee           := coalesce((p_settings->>'processor_fee_minor')::integer, 0);
  v_insp_platform_share_pct := coalesce((p_settings->>'insp_fee_platform_share_pct')::numeric, 50);
  -- Booking payments: when on, the buyer pays the VAT on top of the stage amount; it is not taken from the vendor.
  v_buyer_vat := v_vat_enabled
                 and coalesce((p_settings->>'buyer_pays_booking_vat')::boolean, false)
                 and p_purpose not in ('buyer_starter', 'vendor_pro', 'credit_topup', 'plan');

  v_processor_vendor_borne   := case when v_fee_bearer = 'vendor'   then v_processor_fee else 0 end;
  v_processor_platform_borne := case when v_fee_bearer = 'platform' then v_processor_fee else 0 end;

  -- Commission and VAT by purpose.
  if p_purpose = 'inspection_fee' then
    -- Platform takes insp_fee_platform_share_pct of the fee. VAT is charged on that commission only.
    v_commission := least(p_amount_minor, greatest(floor(p_amount_minor * v_insp_platform_share_pct / 100.0 + 0.5)::integer,
                          coalesce((p_settings->>'insp_fee_platform_min_minor')::integer, 0)));
    v_vat        := case when v_vat_enabled
                         then floor(v_commission * v_vat_pct / 100.0 + 0.5)::integer
                         else 0 end;
    v_vendor_amount := p_amount_minor - v_commission - case when v_buyer_vat then 0 else v_vat end - v_processor_vendor_borne;

  elsif p_purpose = 'inspection_balance' then
    -- Commission is on the full job price; subtract what was already collected from the fee.
    if p_full_job_price_minor is null then
      raise exception 'split_payment: full_job_price_minor is required for inspection_balance'
        using errcode = '22023';
    end if;
    v_total_commission := floor(p_full_job_price_minor * v_commission_pct / 100.0 + 0.5)::integer;
    v_commission := greatest(0, v_total_commission - coalesce(p_credited_commission, 0));
    v_vat := case when v_vat_enabled
                  then floor(v_commission * v_vat_pct / 100.0 + 0.5)::integer
                  else 0 end;
    v_vendor_amount := p_amount_minor - v_commission - case when v_buyer_vat then 0 else v_vat end - v_processor_vendor_borne;

  elsif p_purpose in ('buyer_starter', 'vendor_pro', 'credit_topup', 'plan') then
    -- Platform revenue: full amount goes to platform, no vendor share.
    if v_vat_enabled and v_prices_include_vat then
      -- VAT already embedded in price: extract it.
      v_vat        := floor(p_amount_minor * v_vat_pct / (100.0 + v_vat_pct) + 0.5)::integer;
      v_commission := p_amount_minor - v_vat;
    elsif v_vat_enabled then
      v_commission := p_amount_minor;
      v_vat        := floor(p_amount_minor * v_vat_pct / 100.0 + 0.5)::integer;
    else
      v_commission := p_amount_minor;
      v_vat        := 0;
    end if;
    v_vendor_amount := 0;

  else
    -- service_payment, change_order, booking_fee, and all other purposes.
    v_commission := floor(p_amount_minor * v_commission_pct / 100.0 + 0.5)::integer;
    v_vat := case when v_vat_enabled
                  then floor(v_commission * v_vat_pct / 100.0 + 0.5)::integer
                  else 0 end;
    v_vendor_amount := p_amount_minor - v_commission - case when v_buyer_vat then 0 else v_vat end - v_processor_vendor_borne;
  end if;

  if v_vendor_amount < 0 then
    raise exception 'split_payment: vendor_amount_minor is negative — commission/VAT/fees exceed payment'
      using errcode = '22023';
  end if;

  return jsonb_build_object(
    'amount_minor',        p_amount_minor,
    'processor_fee_minor', v_processor_fee,
    'commission_minor',    v_commission,
    'vat_minor',           v_vat,
    'vendor_amount_minor', v_vendor_amount,
    'platform_net_minor',  v_commission - v_processor_platform_borne,
    'fee_bearer',          v_fee_bearer,
    'commission_pct',      v_commission_pct,
    'vat_pct',             v_vat_pct,
    'vat_enabled',         v_vat_enabled,
    'vat_on_top',          v_buyer_vat,
    'gross_minor',         p_amount_minor + case when v_buyer_vat then v_vat else 0 end
  );
end;
$$;

-- WhatsApp asks for the fee range before the trigger checks it, so it has to know the area tier too.
alter function public.booking_wa_quote_options(uuid, uuid) rename to booking_wa_quote_options_pre37;
revoke all on function public.booking_wa_quote_options_pre37(uuid, uuid) from public, anon, authenticated;
grant execute on function public.booking_wa_quote_options_pre37(uuid, uuid) to service_role;

create or replace function public.booking_wa_quote_options(p_user_id uuid, p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_opt  jsonb := public.booking_wa_quote_options_pre37(p_user_id, p_lead_id);
  v_tier jsonb;
begin
  if v_opt->>'status' <> 'ok' then
    return v_opt;
  end if;
  select jsonb_build_object('fee_min_minor', t.min_minor, 'fee_max_minor', t.max_minor,
           'fee_default_minor', least(greatest((v_opt->>'fee_default_minor')::integer, t.min_minor), t.max_minor))
    into v_tier
    from public.vendor_leads l
    join public.requests r on r.id = l.request_id
    join public.area_fee_tiers a on a.area_slug = r.area_slug
    join public.inspection_fee_tier_limits t on t.tier = a.tier and t.category_slug = r.category_slug
     and t.service_slug = coalesce(public.quote_service_slug(r.id, null), '')
   where l.id = p_lead_id;
  return v_opt || coalesce(v_tier, '{}'::jsonb);
end;
$$;
revoke all on function public.booking_wa_quote_options(uuid, uuid) from public, anon, authenticated;
grant execute on function public.booking_wa_quote_options(uuid, uuid) to service_role;

-- An admin who decides a visit case in the vendor's favour has reviewed that payout.
alter function public.admin_resolve_visit_case(uuid, text, integer, text, boolean) rename to admin_resolve_visit_case_pre37;
revoke all on function public.admin_resolve_visit_case_pre37(uuid, text, integer, text, boolean) from public, anon, authenticated;

create or replace function public.admin_resolve_visit_case(
  p_case_id uuid, p_outcome text, p_amount_minor integer default null, p_reason text default '', p_add_strike boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Permission and every other check happen in the function underneath.
  v_res jsonb := public.admin_resolve_visit_case_pre37(p_case_id, p_outcome, p_amount_minor, p_reason, p_add_strike);
begin
  if p_outcome in ('pay_vendor', 'refund_partial') then
    update public.payouts po
       set review_status = 'approved', review_note = 'Decided on the visit case', reviewed_by = auth.uid(),
           reviewed_at = timezone('utc', now()), eligible_at = timezone('utc', now())
      from public.visit_cases c
     where c.id = p_case_id and po.booking_id = c.booking_id and po.status = 'pending';
  end if;
  return v_res;
end;
$$;
revoke all on function public.admin_resolve_visit_case(uuid, text, integer, text, boolean) from public, anon;
grant execute on function public.admin_resolve_visit_case(uuid, text, integer, text, boolean) to authenticated;

-- A closed booking with a refund waiting says it is being checked, not that nothing is due.
alter function public.booking_closure_summary(uuid) rename to booking_closure_summary_pre37;
revoke all on function public.booking_closure_summary_pre37(uuid) from public, anon, authenticated;
grant execute on function public.booking_closure_summary_pre37(uuid) to service_role;

create or replace function public.booking_closure_summary(p_booking_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_out jsonb := public.booking_closure_summary_pre37(p_booking_id);
begin
  if coalesce((v_out->>'closed')::boolean, false) and v_out->>'role' = 'buyer'
     and exists (select 1 from public.refund_requests q where q.booking_id = p_booking_id and q.status = 'pending') then
    v_out := jsonb_set(v_out, '{money,state}', '"under_review"');
  end if;
  return v_out;
end;
$$;
revoke all on function public.booking_closure_summary(uuid) from public, anon;
grant execute on function public.booking_closure_summary(uuid) to authenticated;

-- Missed-visit notices no longer promise a refund that an admin has yet to approve.
update public.notification_templates
   set body_tmpl = 'The vendor did not check in on time. Our team checks your refund. Open the booking for the next step.'
 where event_key = 'visit_vendor_no_show';
update public.notification_templates
   set body_tmpl = 'Nobody checked in for the visit. Our team is checking the booking and your refund.'
 where event_key = 'visit_no_evidence';
