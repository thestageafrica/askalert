-- =============================================================================
-- Payout timing, a missing job price, and what the buyer can do while waiting.
--  * Conditional payout release (switch on by default): the vendor's inspection share is payable only
--    after the job price is sent. Off = as before (payable after the visit confirm window).
--  * No price by the deadline: a case for the admin with a target time (48 hours by default).
--    Nothing is refunded without an admin.
--  * The platform's side of such a refund is booked against goodwill and recorded as recoverable
--    from the vendor.
--  * While waiting the buyer can remind the vendor, report that no price came, or report that the
--    inspection did not happen.
--  * The platform's share of an inspection fee defaults to 20% (admin editable), with a minimum.
--  * The old automatic "no job price" refund is removed from the timer.
-- Down: supabase/rollbacks/20261211000036_price_deadline_and_payout_release.down.sql
-- =============================================================================

alter table public.booking_policy_settings
  add column if not exists conditional_payout_release boolean not null default true,
  add column if not exists review_target_hours integer not null default 48
    check (review_target_hours between 1 and 336);

create table if not exists public.job_price_cases (
  id            uuid primary key default gen_random_uuid(),
  booking_id    uuid not null references public.bookings (id) on delete cascade,
  reason        text not null check (reason in ('no_job_price', 'reported_by_buyer', 'inspection_not_done')),
  status        text not null default 'open' check (status in ('open', 'closed')),
  opened_at     timestamptz not null default timezone('utc', now()),
  due_at        timestamptz not null,
  escalated_at  timestamptz,
  decision      text check (decision in ('refund', 'more_time', 'price_sent', 'moved_on')),
  decision_note text,
  decided_by    uuid references auth.users (id) on delete set null,
  decided_at    timestamptz
);
create unique index if not exists job_price_cases_one_open_idx on public.job_price_cases (booking_id) where status = 'open';
alter table public.job_price_cases enable row level security;
grant select, insert, update, delete on public.job_price_cases to service_role;

create table if not exists public.goodwill_entries (
  id                uuid primary key default gen_random_uuid(),
  booking_id        uuid not null references public.bookings (id) on delete cascade,
  payment_id        uuid not null references public.payments (id) on delete cascade,
  vendor_profile_id uuid references public.vendor_profiles (id) on delete set null,
  refund_minor      integer not null check (refund_minor > 0),
  goodwill_minor    integer not null check (goodwill_minor >= 0),
  recoverable_minor integer not null check (recoverable_minor >= 0),
  status            text not null default 'open' check (status in ('open', 'recovered', 'written_off')),
  note              text,
  created_at        timestamptz not null default timezone('utc', now()),
  updated_at        timestamptz not null default timezone('utc', now()),
  unique (payment_id)
);
alter table public.goodwill_entries enable row level security;
grant select, insert, update, delete on public.goodwill_entries to service_role;

insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('job_price_reminder_vendor', null, 'Send the job price', 'The buyer is waiting for your job price. Open the booking and send it.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('job_price_overdue_buyer',   null, 'No job price yet', 'The vendor did not send a price in time. Our team is reviewing it and will tell you about your inspection fee.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('job_price_overdue_vendor',  null, 'Your job price is overdue', 'The time to send the price has passed. Our team is reviewing this booking and your payout is paused.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('job_price_case_buyer',      null, 'We are checking this booking', 'We received your report. Our team will contact you.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('job_price_case_vendor',     null, 'The buyer reported a problem', 'Our team is checking this booking and your payout is paused. Open the booking.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('job_price_more_time_vendor', null, 'You have more time for the job price', 'Our team gave you more time. Send the job price from the booking.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('job_price_more_time_buyer', null, 'The vendor has more time', 'Our team checked and gave the vendor more time to send the price.', '/app/requests/', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;

-- Opening a case --------------------------------------------------------------------------------
create or replace function public.booking_open_price_case(p_booking_id uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  b     public.bookings;
  s     public.booking_policy_settings;
  c     public.job_price_cases;
  v_due timestamptz;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or b.current_stage <> 'job_price' or b.job_price_minor is not null then
    return null;
  end if;
  select * into s from public.booking_policy_settings where id = 'default';
  v_due := timezone('utc', now()) + make_interval(hours => s.review_target_hours);

  select * into c from public.job_price_cases where booking_id = p_booking_id and status = 'open';
  if found then
    -- A buyer's early report becomes an overdue price when the deadline passes.
    if c.reason = 'reported_by_buyer' and p_reason = 'no_job_price' then
      update public.job_price_cases set reason = p_reason, due_at = least(due_at, v_due) where id = c.id;
    else
      return c.id;
    end if;
  else
    insert into public.job_price_cases (booking_id, reason, due_at)
    values (p_booking_id, p_reason, v_due) returning * into c;
  end if;

  update public.payouts set frozen = true where booking_id = p_booking_id and status = 'pending';
  perform public.booking_write_event(p_booking_id, 'job_price_case_opened', 'system', null,
    jsonb_build_object('reason', p_reason), 'price_case:' || c.id::text || ':' || p_reason);

  begin
    perform public.notify(b.buyer_user_id::text, 'buyer',
      case when p_reason = 'no_job_price' then 'job_price_overdue_buyer' else 'job_price_case_buyer' end,
      jsonb_build_object('booking_id', p_booking_id), null, 'price_case_b:' || c.id::text || ':' || p_reason, p_booking_id::text, null);
    perform public.notify(b.vendor_user_id::text, 'vendor',
      case when p_reason = 'no_job_price' then 'job_price_overdue_vendor' else 'job_price_case_vendor' end,
      jsonb_build_object('booking_id', p_booking_id), null, 'price_case_v:' || c.id::text || ':' || p_reason, p_booking_id::text, null);
    perform public.notify_admins('system', 'A job price case needs a decision',
      case p_reason
        when 'no_job_price' then 'No job price arrived in time. Contact both sides, then approve the refund or give more time.'
        when 'inspection_not_done' then 'The buyer says the inspection did not happen. Check the check-in record and contact both sides.'
        else 'The buyer reports no job price yet. Contact the vendor and decide.' end,
      'booking', p_booking_id::text, '/admin/disputes/', 'price_case_admin:' || c.id::text || ':' || p_reason,
      'all', null, 'admin_operations');
  exception when others then
    null; -- A notification problem never stops the case from opening.
  end;
  return c.id;
end;
$$;
revoke all on function public.booking_open_price_case(uuid, text) from public, anon, authenticated;
grant execute on function public.booking_open_price_case(uuid, text) to service_role;

-- The admin's decision ------------------------------------------------------------------------------
create or replace function public.admin_resolve_price_case(p_case_id uuid, p_outcome text, p_note text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c       public.job_price_cases;
  b       public.bookings;
  p       record;
  v_note  text := btrim(coalesce(p_note, ''));
  v_left  integer;
  v_held  integer;
  v_total integer := 0;
  v_gw    integer;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_outcome not in ('refund', 'more_time') then
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;
  if char_length(v_note) < 10 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into c from public.job_price_cases where id = p_case_id for update;
  if not found then
    raise exception 'case_not_found' using errcode = 'P0002';
  end if;
  if c.status <> 'open' then
    raise exception 'case_not_open' using errcode = '22023';
  end if;
  select * into b from public.bookings where id = c.booking_id for update;
  if b.current_stage <> 'job_price' then
    raise exception 'booking_moved_on' using errcode = '22023';
  end if;

  -- Closed first, so the refund itself is not treated as waiting on this case.
  update public.job_price_cases
     set status = 'closed', decision = p_outcome, decision_note = left(v_note, 1000),
         decided_by = auth.uid(), decided_at = timezone('utc', now())
   where id = c.id;
  update public.payouts set frozen = false where booking_id = b.id and frozen and status = 'pending';

  if p_outcome = 'refund' then
    for p in
      select py.id, py.amount_minor from public.payments py
       where py.purpose = 'inspection_fee' and py.status in ('paid', 'partially_refunded')
         and (py.booking_id = b.id
              or (b.inspection_booking_id is not null and py.inspection_booking_id = b.inspection_booking_id))
    loop
      select p.amount_minor - coalesce(sum(r.amount_minor), 0)::integer into v_left
        from public.refunds r where r.payment_id = p.id and r.status in ('pending', 'processing', 'succeeded');
      continue when v_left <= 0;
      -- The vendor's share that never left AskAlert is simply cancelled; the rest is goodwill.
      select coalesce(sum(po.amount_minor), 0)::integer into v_held
        from public.payouts po where po.payment_id = p.id and po.status in ('pending', 'failed');
      v_gw := greatest(v_left - v_held, 0);
      -- The admin running this is the approval; the money goes back the way it came in.
      perform public.refund_booking_payment(p.id, 'no_job_price', v_note, null);
      insert into public.goodwill_entries (booking_id, payment_id, vendor_profile_id, refund_minor, goodwill_minor, recoverable_minor, note)
      values (b.id, p.id, b.vendor_profile_id, v_left, v_gw, v_gw, 'No job price was sent')
      on conflict (payment_id) do nothing;
      v_total := v_total + v_left;
    end loop;
    if v_total <= 0 then
      raise exception 'nothing_to_refund' using errcode = '22023';
    end if;
    perform public.booking_write_event(b.id, 'job_price_case_refunded', 'admin', v_total, '{}'::jsonb,
      'price_case_refund:' || c.id::text);
  else
    -- A fresh window for the price.
    update public.bookings
       set stage_timestamps = stage_timestamps || jsonb_build_object('job_price', timezone('utc', now())::text),
           state_version = state_version + 1
     where id = b.id;
    begin
      perform public.notify(b.vendor_user_id::text, 'vendor', 'job_price_more_time_vendor',
        jsonb_build_object('booking_id', b.id), null, 'price_more_v:' || c.id::text, b.id::text, null);
      perform public.notify(b.buyer_user_id::text, 'buyer', 'job_price_more_time_buyer',
        jsonb_build_object('booking_id', b.id), null, 'price_more_b:' || c.id::text, b.id::text, null);
    exception when others then null;
    end;
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'job_price_case_' || p_outcome, 'job_price_cases', c.id,
          jsonb_build_object('booking_id', b.id, 'refunded_minor', v_total));
  return jsonb_build_object('ok', true, 'refunded_minor', v_total);
end;
$$;
revoke all on function public.admin_resolve_price_case(uuid, text, text) from public, anon;
grant execute on function public.admin_resolve_price_case(uuid, text, text) to authenticated;

create or replace function public.admin_list_price_cases()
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
    'cases', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', c.id, 'booking_id', c.booking_id, 'reason', c.reason, 'opened_at', c.opened_at, 'due_at', c.due_at,
          'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
          'fee_minor', coalesce(b.inspection_fee_minor, 0),
          'checked_in_at', b.arrived_at, 'code_confirmed', coalesce(b.arrival_proof = 'code', false)) order by c.due_at)
        from public.job_price_cases c
        join public.bookings b on b.id = c.booking_id
        left join public.vendor_profiles vp on vp.id = b.vendor_profile_id
       where c.status = 'open'), '[]'::jsonb),
    'goodwill', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', g.id, 'booking_id', g.booking_id, 'refund_minor', g.refund_minor,
          'recoverable_minor', g.recoverable_minor, 'created_at', g.created_at,
          'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name)) order by g.created_at desc)
        from public.goodwill_entries g
        left join public.vendor_profiles vp on vp.id = g.vendor_profile_id
       where g.status = 'open' and g.recoverable_minor > 0), '[]'::jsonb),
    'goodwill_this_month_minor', coalesce((
      select sum(goodwill_minor) from public.goodwill_entries
       where created_at >= date_trunc('month', timezone('utc', now()))), 0));
end;
$$;
revoke all on function public.admin_list_price_cases() from public, anon;
grant execute on function public.admin_list_price_cases() to authenticated;

create or replace function public.admin_settle_goodwill(p_entry_id uuid, p_status text, p_note text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_status not in ('recovered', 'written_off') or char_length(btrim(coalesce(p_note, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  update public.goodwill_entries
     set status = p_status, note = left(btrim(p_note), 500), updated_at = timezone('utc', now())
   where id = p_entry_id and status = 'open';
  if not found then
    raise exception 'entry_not_open' using errcode = '22023';
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'goodwill_' || p_status, 'goodwill_entries', p_entry_id, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_settle_goodwill(uuid, text, text) from public, anon;
grant execute on function public.admin_settle_goodwill(uuid, text, text) to authenticated;

-- An overdue or refunded price cannot be sent late; an early report closes when the price arrives -----
create or replace function public.booking_price_case_on_price()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.job_price_minor is null and new.job_price_minor is not null and new.current_stage = 'job_price' then
    if exists (select 1 from public.job_price_cases c
                where c.booking_id = new.id
                  and ((c.status = 'open' and c.reason = 'no_job_price') or c.decision = 'refund')) then
      raise exception 'price_overdue' using errcode = '22023';
    end if;
    update public.job_price_cases
       set status = 'closed', decision = 'price_sent', decided_at = timezone('utc', now())
     where booking_id = new.id and status = 'open' and reason = 'reported_by_buyer';
    if found then
      update public.payouts set frozen = false where booking_id = new.id and frozen and status = 'pending';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.booking_price_case_on_price() from public, anon, authenticated;
drop trigger if exists booking_price_case_on_price on public.bookings;
create trigger booking_price_case_on_price before update of job_price_minor on public.bookings
  for each row execute function public.booking_price_case_on_price();

-- Conditional release: the inspection share waits for the job price -------------------------------
create or replace function public.booking_conditional_release()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.booking_policy_settings;
begin
  select * into s from public.booking_policy_settings where id = 'default';
  if not s.conditional_payout_release or new.current_stage <> 'job_price' then
    return new;
  end if;
  if new.job_price_minor is null then
    update public.payouts set eligible_at = null
     where booking_id = new.id and stage = 'inspection_fee' and status = 'pending';
  elsif old.job_price_minor is null then
    update public.payouts
       set eligible_at = timezone('utc', now()) + make_interval(hours => s.fee_auto_confirm_hours)
     where booking_id = new.id and stage = 'inspection_fee' and status = 'pending';
  end if;
  return new;
end;
$$;
revoke all on function public.booking_conditional_release() from public, anon, authenticated;
-- The name sorts after the existing payout trigger, so this one has the last word.
drop trigger if exists zz_booking_conditional_release on public.bookings;
create trigger zz_booking_conditional_release after update of current_stage, job_price_minor on public.bookings
  for each row execute function public.booking_conditional_release();

-- The clock: reminders, cases and escalation. It never refunds. ------------------------------------
create or replace function public.booking_price_cases_tick()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  s     public.booking_policy_settings;
  r     record;
  v_now timestamptz := timezone('utc', now());
  v_age numeric;
  h     integer;
begin
  select * into s from public.booking_policy_settings where id = 'default';

  update public.job_price_cases c
     set status = 'closed', decision = 'moved_on', decided_at = v_now
    from public.bookings b
   where b.id = c.booking_id and c.status = 'open' and b.current_stage <> 'job_price';

  for r in
    select b.id, b.vendor_user_id, (b.stage_timestamps->>'job_price')::timestamptz as since
      from public.bookings b
     where b.current_stage = 'job_price' and b.job_price_minor is null
       and b.stage_timestamps->>'job_price' is not null
       and not exists (select 1 from public.job_price_cases c
                        where c.booking_id = b.id
                          and ((c.status = 'open' and c.reason <> 'reported_by_buyer') or c.decision = 'refund'))
  loop
    begin
      if r.since + make_interval(days => s.no_job_price_days) <= v_now then
        perform public.booking_write_event(r.id, 'no_job_price_timeout', 'system', null, '{}',
          'no_price_timeout:' || r.id::text || ':' || r.since::text);
        perform public.booking_open_price_case(r.id, 'no_job_price');
      else
        v_age := extract(epoch from (v_now - r.since)) / 3600;
        h := case when v_age >= 48 then 48 when v_age >= 24 then 24 end;
        if h is not null then
          perform public.notify(r.vendor_user_id::text, 'vendor', 'job_price_reminder_vendor',
            jsonb_build_object('booking_id', r.id), null,
            'price_rem:' || r.id::text || ':' || h::text || ':' || r.since::text, r.id::text, null);
        end if;
      end if;
    exception when others then
      raise warning 'price case tick failed for a booking: %', sqlstate;
    end;
  end loop;

  -- A case past its target time goes to a super admin, once.
  for r in
    update public.job_price_cases set escalated_at = v_now
     where status = 'open' and escalated_at is null and due_at <= v_now
    returning id, booking_id
  loop
    begin
      perform public.notify_admins('system', 'A job price case is past its target time',
        'A buyer is waiting for a decision past the target time. Decide the case.',
        'booking', r.booking_id::text, '/admin/disputes/', 'price_escalated:' || r.id::text,
        'role', 'critical', 'admin_super');
    exception when others then null;
    end;
  end loop;
end;
$$;
revoke all on function public.booking_price_cases_tick() from public, anon, authenticated;
grant execute on function public.booking_price_cases_tick() to service_role;

alter function public.process_booking_timers() rename to process_booking_timers_pre36;
create or replace function public.process_booking_timers()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.process_booking_timers_pre36();
  perform public.booking_price_cases_tick();
end;
$$;
revoke all on function public.process_booking_timers() from public, anon, authenticated;
grant execute on function public.process_booking_timers() to service_role;

-- What the buyer can do while waiting --------------------------------------------------------------
create or replace function public.booking_waiting_buyer(p_booking_id uuid, p_state_version integer)
returns public.bookings
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.bookings;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into b from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if b.buyer_user_id is distinct from auth.uid() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if b.current_stage <> 'job_price' or b.job_price_minor is not null then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;
  if p_state_version is distinct from b.state_version then
    raise exception 'stale_state_version' using errcode = '40001';
  end if;
  return b;
end;
$$;
revoke all on function public.booking_waiting_buyer(uuid, integer) from public, anon, authenticated;

create or replace function public.booking_buyer_remind_price(p_booking_id uuid, p_state_version integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b     public.bookings := public.booking_waiting_buyer(p_booking_id, p_state_version);
  v_key text := 'buyer_price_rem:' || b.id::text || ':' || extract(epoch from timezone('utc', now()))::text;
begin
  if exists (select 1 from public.booking_events e where e.booking_id = b.id and e.event_key = 'job_price_reminder_sent'
                and e.created_at > timezone('utc', now()) - interval '24 hours') then
    raise exception 'reminded_recently' using errcode = '22023';
  end if;
  perform public.booking_write_event(b.id, 'job_price_reminder_sent', 'buyer', null, '{}', v_key);
  perform public.notify(b.vendor_user_id::text, 'vendor', 'job_price_reminder_vendor',
    jsonb_build_object('booking_id', b.id), null, v_key, b.id::text, null);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.booking_buyer_remind_price(uuid, integer) from public, anon;
grant execute on function public.booking_buyer_remind_price(uuid, integer) to authenticated;

create or replace function public.booking_buyer_report_price(p_booking_id uuid, p_state_version integer, p_kind text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.bookings := public.booking_waiting_buyer(p_booking_id, p_state_version);
begin
  if p_kind not in ('no_price', 'not_done') then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  if exists (select 1 from public.job_price_cases where booking_id = b.id and status = 'open') then
    raise exception 'already_reported' using errcode = '22023';
  end if;
  if p_kind = 'no_price'
     and coalesce((b.stage_timestamps->>'job_price')::timestamptz, timezone('utc', now())) > timezone('utc', now()) - interval '24 hours' then
    raise exception 'too_early_to_report' using errcode = '22023';
  end if;
  perform public.booking_open_price_case(b.id, case when p_kind = 'no_price' then 'reported_by_buyer' else 'inspection_not_done' end);
  update public.bookings set state_version = state_version + 1 where id = b.id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.booking_buyer_report_price(uuid, integer, text) from public, anon;
grant execute on function public.booking_buyer_report_price(uuid, integer, text) to authenticated;

alter function public.get_booking_plan(uuid) rename to get_booking_plan_pre36;
revoke all on function public.get_booking_plan_pre36(uuid) from public, anon, authenticated;
grant execute on function public.get_booking_plan_pre36(uuid) to service_role;

create or replace function public.get_booking_plan(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan   jsonb := public.get_booking_plan_pre36(p_booking_id);
  b        public.bookings;
  c        public.job_price_cases;
  v_action jsonb := v_plan->'next_action';
  v_role   text := v_plan->>'caller_role';
  v_since  timestamptz;
  v_now    timestamptz := timezone('utc', now());
begin
  select * into b from public.bookings where id = p_booking_id;
  select * into c from public.job_price_cases where booking_id = p_booking_id and status = 'open';
  if b.current_stage = 'job_price' and b.job_price_minor is null and jsonb_typeof(v_action) = 'object' then
    v_since := (b.stage_timestamps->>'job_price')::timestamptz;
    if v_role = 'buyer' and v_action->>'key' = 'waiting_for_job_price' then
      v_action := v_action || jsonb_build_object('secondary', jsonb_build_array(
        case when exists (select 1 from public.booking_events e where e.booking_id = b.id and e.event_key = 'job_price_reminder_sent'
                            and e.created_at > v_now - interval '24 hours')
             then jsonb_build_object('key', 'remind_vendor_price', 'disabled', true, 'disabled_reason', 'reminded_recently')
             else jsonb_build_object('key', 'remind_vendor_price') end,
        case when c.id is not null
               then jsonb_build_object('key', 'report_no_price', 'disabled', true, 'disabled_reason', 'already_reported')
             when v_since > v_now - interval '24 hours'
               then jsonb_build_object('key', 'report_no_price', 'disabled', true, 'disabled_reason', 'too_early_to_report')
             else jsonb_build_object('key', 'report_no_price') end,
        case when c.id is not null
               then jsonb_build_object('key', 'report_inspection_not_done', 'disabled', true, 'disabled_reason', 'already_reported')
             else jsonb_build_object('key', 'report_inspection_not_done') end));
    elsif v_role = 'vendor' and c.reason = 'no_job_price' then
      v_action := jsonb_build_object('key', 'price_overdue_vendor');
    end if;
  end if;
  return v_plan || jsonb_build_object(
    'next_action', v_action,
    'price_case', case when c.id is not null then jsonb_build_object('reason', c.reason, 'due_at', c.due_at) end);
end;
$$;
revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

-- The earlier timer, without the automatic refund it used to run.
create or replace function public.process_booking_timers_base()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking record;
  v_pay     record;
  v_now     timestamptz := timezone('utc', now());
  s         public.booking_policy_settings;
begin
  select * into s from public.booking_policy_settings where id = 'default';

  -- Timer 1: inspection fee not paid within 24 h → remind the buyer, then expire.
  for v_booking in
    select b.id, b.buyer_user_id, b.state_version,
           b.stage_timestamps->>'inspection_fee' as stage_entered_at
    from public.bookings b
    where b.current_stage = 'inspection_fee'
  loop
    if (v_booking.stage_entered_at::timestamptz + interval '24 hours') <= v_now
       and (v_booking.stage_entered_at::timestamptz + interval '48 hours') > v_now then
      perform public.booking_write_event(
        v_booking.id, 'inspection_fee_reminder', 'system', null, '{}',
        'fee_reminder_24h:' || v_booking.id::text);
      perform public.notify(
        v_booking.buyer_user_id::text, 'buyer', 'inspection_fee_reminder',
        jsonb_build_object('booking_id', v_booking.id), null,
        'fee_reminder_24h:' || v_booking.id::text, v_booking.id::text, null);
    elsif (v_booking.stage_entered_at::timestamptz + interval '48 hours') <= v_now then
      perform public.booking_advance_stage(
        v_booking.id, 'expired', 'system', v_booking.state_version,
        'inspection_fee_expired', null, '{}', 'fee_expire:' || v_booking.id::text);
      perform public.notify(
        v_booking.buyer_user_id::text, 'buyer', 'booking_cancelled',
        jsonb_build_object('booking_id', v_booking.id, 'reason', 'fee_not_paid'), null,
        'fee_expire_notify:' || v_booking.id::text, v_booking.id::text, null);
    end if;
  end loop;

  -- Timer 2: visit reminders at 24 h and 2 h before the visit (events only; the
  -- messages are wired in Prompt 134).
  for v_booking in
    select b.id, b.buyer_user_id, b.vendor_profile_id, b.state_version, b.visit_scheduled_at
    from public.bookings b
    where b.current_stage = 'visit' and b.visit_scheduled_at is not null
  loop
    if (v_booking.visit_scheduled_at - interval '24 hours') <= v_now
       and (v_booking.visit_scheduled_at - interval '23 hours') > v_now then
      perform public.booking_write_event(
        v_booking.id, 'visit_reminder_24h', 'system', null, '{}',
        'visit_rem_24h:' || v_booking.id::text || ':' || extract(epoch from v_booking.visit_scheduled_at)::bigint::text);
    end if;
    if (v_booking.visit_scheduled_at - interval '2 hours') <= v_now
       and (v_booking.visit_scheduled_at - interval '100 minutes') > v_now then
      perform public.booking_write_event(
        v_booking.id, 'visit_reminder_2h', 'system', null, '{}',
        'visit_rem_2h:' || v_booking.id::text || ':' || extract(epoch from v_booking.visit_scheduled_at)::bigint::text);
    end if;
  end loop;

  -- Timer 2b: a visit nobody checked in for is decided from the timestamps.
  for v_booking in
    select b.id from public.bookings b
     where b.current_stage = 'visit' and b.visit_scheduled_at is not null and b.noshow_outcome is null
       and b.visit_scheduled_at + make_interval(mins => s.checkin_grace_minutes) <= v_now
  loop
    begin
      perform public.booking_resolve_noshow(v_booking.id);
    exception when others then
      perform public.notify_admins('system', 'A missed visit could not be decided',
        'The check-in timer could not decide a missed visit. Review the booking.',
        'booking', v_booking.id::text, '/admin/requests/',
        'noshow_failed:' || v_booking.id::text, 'all', null, 'admin_operations');
    end;
  end loop;

  -- Timer 3 (no job price) is now booking_price_cases_tick(): an admin decides.

  -- Timer 4: auto-confirm after the admin-set hours with no dispute.
  for v_booking in
    select b.id, b.buyer_user_id, b.vendor_user_id, b.state_version, b.vendor_marked_done_at
    from public.bookings b
    where b.current_stage = 'service' and b.vendor_marked_done_at is not null
  loop
    if (v_booking.vendor_marked_done_at + make_interval(hours => s.job_auto_confirm_hours)) <= v_now then
      if not exists (
        select 1 from public.claims c
        where c.booking_id = v_booking.id and c.status in ('open', 'under_review')
      ) then
        perform public.booking_advance_stage(
          v_booking.id, 'done', 'system', v_booking.state_version,
          'job_auto_confirmed', null, jsonb_build_object('auto_confirmed', true),
          'auto_confirm:' || v_booking.id::text);
        perform public.notify(
          v_booking.buyer_user_id::text, 'buyer', 'booking_job_auto_confirmed',
          jsonb_build_object('booking_id', v_booking.id), null,
          'auto_confirm_buyer:' || v_booking.id::text, v_booking.id::text, null);
        perform public.notify(
          v_booking.vendor_user_id::text, 'vendor', 'booking_job_confirmed_done',
          jsonb_build_object('booking_id', v_booking.id), null,
          'auto_confirm_vendor:' || v_booking.id::text, v_booking.id::text, null);
      end if;
    end if;
  end loop;
end;
$$;
revoke all on function public.process_booking_timers_base() from public, anon, authenticated;
grant execute on function public.process_booking_timers_base() to service_role;
