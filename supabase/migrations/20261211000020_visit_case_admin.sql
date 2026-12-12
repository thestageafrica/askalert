-- =============================================================================
-- Phase 2: the admin side of a visit case.
--  * The system checks the rules and writes a RECOMMENDATION on the case. It never refunds by itself.
--  * An admin lists the cases (with contacts, evidence and the recommendation), then decides in one
--    action: refund in full, refund part, pay the vendor, or keep the visit as booked. A reason is
--    required, the money moves, the booking is closed where needed, both people are told, and the
--    audit log gets an entry.
--  * "Accept the recommendation" runs the recommended decision with the admin's note.
--  * Cases nobody has decided are raised with the admins again after 24 and 72 hours.
-- Down: supabase/rollbacks/20261211000020_visit_case_admin.down.sql
-- =============================================================================

alter table public.visit_cases
  add column if not exists recommendation        jsonb,
  add column if not exists decision              text
    check (decision in ('refund_full', 'refund_partial', 'pay_vendor', 'dismiss')),
  add column if not exists decision_amount_minor integer,
  add column if not exists decision_note         text,
  add column if not exists decided_by            uuid references auth.users (id) on delete set null,
  add column if not exists decided_at            timestamptz,
  add column if not exists add_strike            boolean not null default false;

insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('visit_resolved_refund_buyer',  null, 'Your inspection fee was refunded', 'We checked with both sides about the visit. AskAlert refunded {{amount}} to you.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_resolved_refund_vendor', null, 'The visit was reviewed', 'We checked with both sides about the visit. AskAlert refunded the buyer. Contact support if you have questions.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('visit_resolved_part_buyer',    null, 'Part of your inspection fee was refunded', 'We checked with both sides about the visit. AskAlert refunded {{amount}} to you.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_resolved_part_vendor',   null, 'The visit was reviewed', 'We checked with both sides about the visit. Part of the fee went back to the buyer and you will be paid the rest.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('visit_resolved_paid_buyer',    null, 'The visit was reviewed', 'We checked with both sides about the visit. AskAlert decided the visit counts as booked and the vendor will be paid.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_resolved_paid_vendor',   null, 'The visit was reviewed', 'We checked with both sides about the visit and you will be paid for it.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('visit_resolved_open_buyer',    null, 'The visit was reviewed', 'We checked with both sides. The visit stays open as booked.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_resolved_open_vendor',   null, 'The visit was reviewed', 'We checked with both sides. The visit stays open as booked.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('visit_case_waiting',           null, 'A visit case is still waiting', 'A visit case has no decision yet. Contact both sides and decide.', '/admin/disputes/', '["in_app"]'::jsonb, null)
on conflict (event_key) do nothing;

-- The rules, checked against the records. A recommendation is advice for the admin, nothing more. ----
create or replace function public.visit_case_recommendation(p_booking_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  b        public.bookings;
  s        public.booking_policy_settings;
  v_fee    integer;
  v_done   integer;
  v_out    text;
  v_clear  boolean;
  v_text   text;
begin
  select * into b from public.bookings where id = p_booking_id;
  select * into s from public.booking_policy_settings where id = 'default';
  select coalesce(sum(p.amount_minor), 0)::integer into v_fee
    from public.payments p
   where p.purpose = 'inspection_fee' and p.status in ('paid', 'partially_refunded')
     and (p.booking_id = p_booking_id
          or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id));
  select coalesce(sum(r.amount_minor), 0)::integer into v_done
    from public.refunds r join public.payments p on p.id = r.payment_id
   where r.status in ('pending', 'processing', 'succeeded') and p.purpose = 'inspection_fee'
     and (p.booking_id = p_booking_id
          or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id));

  if b.arrived_at is null then
    v_out := 'refund_full'; v_clear := true;
    v_text := case when b.buyer_ready_at is not null
                   then 'Recommended: refund the buyer in full. The vendor never checked in and the buyer said they were ready. Review and accept.'
                   else 'Recommended: refund the buyer in full. Nobody checked in. Contact both sides first, then review and accept.' end;
  elsif b.buyer_ready_at is null then
    v_out := 'pay_vendor'; v_clear := true;
    v_text := 'Recommended: pay the vendor. The vendor checked in and the buyer never said they were ready. Contact both sides, then review and accept.';
  else
    v_out := 'review'; v_clear := false;
    v_text := 'Both sides say they were there but the code was not entered. Contact both sides and decide.';
  end if;

  return jsonb_build_object(
    'outcome', v_out, 'clear', v_clear, 'summary', v_text,
    'fee_minor', v_fee, 'refunded_minor', v_done, 'left_minor', greatest(v_fee - v_done, 0),
    'checks', jsonb_build_array(
      jsonb_build_object('key', 'fee_paid', 'label', 'The inspection fee was paid', 'ok', v_fee > 0),
      jsonb_build_object('key', 'waited', 'label', 'The waiting time has passed', 'ok',
        b.visit_scheduled_at is not null and b.visit_scheduled_at + make_interval(hours => s.visit_silence_hours) <= timezone('utc', now())),
      jsonb_build_object('key', 'vendor_checked_in', 'label', 'The vendor checked in', 'ok', b.arrived_at is not null),
      jsonb_build_object('key', 'code_matched', 'label', 'The buyer''s code was entered', 'ok', b.arrival_proof = 'code'),
      jsonb_build_object('key', 'buyer_ready', 'label', 'The buyer said they were ready', 'ok', b.buyer_ready_at is not null)));
end;
$$;
revoke all on function public.visit_case_recommendation(uuid) from public, anon, authenticated;
grant execute on function public.visit_case_recommendation(uuid) to service_role;

-- The admin list --------------------------------------------------------------------------------------
create or replace function public.admin_list_visit_cases(p_status text default 'open')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_contacts boolean;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  -- Phone numbers are for the roles that make the calls.
  v_contacts := public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'booking_id', c.booking_id, 'status', c.status, 'reason', c.reason,
      'opened_at', c.opened_at, 'closed_reason', c.closed_reason,
      'hours_open', floor(extract(epoch from (timezone('utc', now()) - c.opened_at)) / 3600)::integer,
      'visit_at', b.visit_scheduled_at, 'arrived_at', b.arrived_at, 'arrival_proof', b.arrival_proof,
      'buyer_ready_at', b.buyer_ready_at, 'stage', b.current_stage,
      'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
      'vendor_phone', case when v_contacts then vprof.phone_e164 end,
      'buyer_name', bprof.display_name,
      'buyer_phone', case when v_contacts then bprof.phone_e164 end,
      'recommendation', case when c.status = 'open' then public.visit_case_recommendation(c.booking_id) else c.recommendation end,
      'decision', c.decision, 'decision_amount_minor', c.decision_amount_minor,
      'decision_note', c.decision_note, 'decided_at', c.decided_at, 'add_strike', c.add_strike,
      'timeline', coalesce((
        select jsonb_agg(jsonb_build_object('event_key', e.event_key, 'actor_role', e.actor_role, 'at', e.created_at)
                         order by e.created_at)
          from (select * from public.booking_events ev where ev.booking_id = c.booking_id
                 order by ev.created_at desc limit 12) e), '[]'::jsonb)
    ) order by (c.status = 'open') desc, c.opened_at desc)
    from public.visit_cases c
    join public.bookings b on b.id = c.booking_id
    left join public.vendor_profiles vp on vp.id = b.vendor_profile_id
    left join public.profiles vprof on vprof.id = b.vendor_user_id
    left join public.profiles bprof on bprof.id = b.buyer_user_id
   where p_status = 'all' or c.status = p_status), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_visit_cases(text) from public, anon;
grant execute on function public.admin_list_visit_cases(text) to authenticated;

-- The decision ----------------------------------------------------------------------------------------------
create or replace function public.admin_resolve_visit_case(
  p_case_id      uuid,
  p_outcome      text,
  p_amount_minor integer default null,
  p_reason       text    default '',
  p_add_strike   boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  c           public.visit_cases;
  b           public.bookings;
  p           record;
  v_left      integer;
  v_chunk     integer;
  v_remaining integer;
  v_refunded  integer := 0;
  v_ver       integer;
  v_kind      text;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_outcome not in ('refund_full', 'refund_partial', 'pay_vendor', 'dismiss') then
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if p_outcome = 'refund_partial' and coalesce(p_amount_minor, 0) <= 0 then
    raise exception 'amount_required' using errcode = '22023';
  end if;

  select * into c from public.visit_cases where id = p_case_id for update;
  if not found then
    raise exception 'case_not_found' using errcode = 'P0002';
  end if;
  if c.status <> 'open' then
    raise exception 'case_not_open' using errcode = '22023';
  end if;
  select * into b from public.bookings where id = c.booking_id for update;
  if b.current_stage <> 'visit' then
    raise exception 'booking_moved_on' using errcode = '22023';
  end if;

  if p_outcome in ('refund_full', 'refund_partial') then
    v_remaining := case when p_outcome = 'refund_partial' then p_amount_minor else null end;
    for p in
      select py.id, py.amount_minor from public.payments py
       where py.purpose = 'inspection_fee' and py.status in ('paid', 'partially_refunded')
         and (py.booking_id = b.id
              or (b.inspection_booking_id is not null and py.inspection_booking_id = b.inspection_booking_id))
       order by py.paid_at desc nulls last
    loop
      select p.amount_minor - coalesce(sum(r.amount_minor), 0)::integer into v_left
        from public.refunds r
       where r.payment_id = p.id and r.status in ('pending', 'processing', 'succeeded');
      v_left := coalesce(v_left, p.amount_minor);
      continue when v_left <= 0;
      if p_outcome = 'refund_full' then
        perform public.refund_booking_payment(p.id, 'visit_unresolved', btrim(p_reason), null);
        v_refunded := v_refunded + v_left;
      else
        v_chunk := least(v_left, v_remaining);
        perform public.refund_booking_payment(p.id, 'admin_goodwill', btrim(p_reason), v_chunk);
        v_refunded := v_refunded + v_chunk;
        v_remaining := v_remaining - v_chunk;
        exit when v_remaining <= 0;
      end if;
    end loop;
    if p_outcome = 'refund_partial' and v_remaining > 0 then
      raise exception 'refund_exceeds_payment' using errcode = '22023';
    end if;
    if p_outcome = 'refund_full' and v_refunded <= 0 then
      raise exception 'nothing_to_refund' using errcode = '22023';
    end if;
    if p_add_strike then
      perform public.booking_add_vendor_strike(b.id, 'admin_visit_case');
    end if;
  end if;

  -- The booking ends, unless the admin keeps the visit as booked.
  if p_outcome <> 'dismiss' then
    select state_version into v_ver from public.bookings where id = b.id;
    if (select current_stage from public.bookings where id = b.id) not in ('cancelled', 'expired') then
      perform public.booking_advance_stage(
        b.id, 'cancelled', 'admin', v_ver, 'booking_cancelled', null,
        jsonb_build_object('rule', 'visit_case_' || p_outcome), 'visit_case_cancel:' || c.id::text);
    end if;
  end if;

  -- What is left of the vendor payout can go out, or stays stopped for good after a full refund.
  if p_outcome in ('pay_vendor', 'refund_partial') then
    update public.payouts set frozen = false, eligible_at = timezone('utc', now())
     where booking_id = b.id and status = 'pending';
  elsif p_outcome = 'dismiss' then
    update public.payouts set frozen = false where booking_id = b.id and frozen and status = 'pending';
  end if;

  update public.visit_cases
     set status = 'closed', closed_reason = 'admin', closed_at = timezone('utc', now()),
         decision = p_outcome,
         decision_amount_minor = case when p_outcome in ('refund_full', 'refund_partial') then nullif(v_refunded, 0) end,
         decision_note = left(btrim(p_reason), 1000), decided_by = v_uid, decided_at = timezone('utc', now()),
         add_strike = coalesce(p_add_strike, false) and p_outcome in ('refund_full', 'refund_partial')
   where id = c.id;

  perform public.booking_write_event(b.id, 'visit_case_resolved', 'admin', nullif(v_refunded, 0),
    jsonb_build_object('outcome', p_outcome), 'visit_case_resolved:' || c.id::text);

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (v_uid::text, 'visit_case_decided', 'visit_cases', c.id,
          jsonb_build_object('booking_id', b.id, 'outcome', p_outcome, 'refunded_minor', v_refunded,
                             'strike', coalesce(p_add_strike, false), 'note', left(btrim(p_reason), 500)));

  v_kind := case p_outcome when 'refund_full' then 'refund' when 'refund_partial' then 'part'
                           when 'pay_vendor' then 'paid' else 'open' end;
  begin
    perform public.notify(b.buyer_user_id::text, 'buyer', 'visit_resolved_' || v_kind || '_buyer',
      jsonb_build_object('booking_id', b.id, 'amount', public.format_naira_minor(v_refunded)), null,
      'visit_case_decided_b:' || c.id::text, b.id::text, null);
    perform public.notify(b.vendor_user_id::text, 'vendor', 'visit_resolved_' || v_kind || '_vendor',
      jsonb_build_object('booking_id', b.id, 'amount', public.format_naira_minor(v_refunded)), null,
      'visit_case_decided_v:' || c.id::text, b.id::text, null);
  exception when others then
    null; -- A notification problem never undoes the decision.
  end;

  return jsonb_build_object('ok', true, 'case_id', c.id, 'outcome', p_outcome, 'refunded_minor', v_refunded);
end;
$$;
revoke all on function public.admin_resolve_visit_case(uuid, text, integer, text, boolean) from public, anon;
grant execute on function public.admin_resolve_visit_case(uuid, text, integer, text, boolean) to authenticated;

-- Accept the recommendation: the same decision, with the admin's own note ------------------------------------
create or replace function public.admin_accept_visit_recommendation(p_case_id uuid, p_reason text, p_add_strike boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c     public.visit_cases;
  v_rec jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into c from public.visit_cases where id = p_case_id;
  if not found then
    raise exception 'case_not_found' using errcode = 'P0002';
  end if;
  v_rec := public.visit_case_recommendation(c.booking_id);
  if coalesce((v_rec->>'clear')::boolean, false) is not true then
    raise exception 'no_clear_recommendation' using errcode = '22023';
  end if;
  return public.admin_resolve_visit_case(p_case_id, v_rec->>'outcome', null, p_reason, p_add_strike);
end;
$$;
revoke all on function public.admin_accept_visit_recommendation(uuid, text, boolean) from public, anon;
grant execute on function public.admin_accept_visit_recommendation(uuid, text, boolean) to authenticated;

-- Undecided cases are raised with the admins again after 24 and 72 hours ----------------------------------------
create or replace function public.remind_open_visit_cases()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r     record;
  v_n   integer := 0;
  v_age numeric;
begin
  for r in select id, booking_id, opened_at from public.visit_cases where status = 'open' loop
    v_age := extract(epoch from (timezone('utc', now()) - r.opened_at)) / 3600;
    if v_age >= 24 then
      perform public.notify_admins('system', 'A visit case is still waiting',
        'A visit case has no decision yet. Contact both sides and decide.',
        'booking', r.booking_id::text, '/admin/disputes/',
        'visit_case_wait24:' || r.id::text, 'all', null, 'admin_operations');
      v_n := v_n + 1;
    end if;
    if v_age >= 72 then
      perform public.notify_admins('system', 'A visit case has waited three days',
        'A visit case has had no decision for three days. Contact both sides and decide.',
        'booking', r.booking_id::text, '/admin/disputes/',
        'visit_case_wait72:' || r.id::text, 'all', null, 'admin_super');
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.remind_open_visit_cases() from public, anon, authenticated;
grant execute on function public.remind_open_visit_cases() to service_role;

create or replace function public.process_booking_timers()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.process_booking_timers_pre19();
  perform public.close_visit_cases();
  perform public.process_visit_reminders();
  perform public.remind_open_visit_cases();
end;
$$;
revoke all on function public.process_booking_timers() from public, anon, authenticated;
grant execute on function public.process_booking_timers() to service_role;

-- booking_open_visit_case, with the recommendation stored and in the admin message ------------------------------

create or replace function public.booking_open_visit_case(p_booking_id uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  b    public.bookings;
  v_id uuid;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or b.current_stage <> 'visit' then
    return null;
  end if;
  insert into public.visit_cases (booking_id, reason, evidence)
  values (p_booking_id, p_reason, jsonb_build_object(
    'visit_scheduled_at', b.visit_scheduled_at, 'arrived_at', b.arrived_at,
    'arrival_proof', b.arrival_proof, 'buyer_ready_at', b.buyer_ready_at))
  on conflict (booking_id) where status = 'open' do nothing
  returning id into v_id;
  if v_id is null then
    return null;
  end if;

  update public.visit_cases set recommendation = public.visit_case_recommendation(p_booking_id) where id = v_id;

  -- The vendor payout waits for the admin's decision.
  update public.payouts set frozen = true where booking_id = p_booking_id and status = 'pending';

  perform public.booking_write_event(p_booking_id, 'visit_case_opened', 'system', null,
    jsonb_build_object('reason', p_reason), 'visit_case:' || v_id::text);

  begin
    perform public.notify(b.buyer_user_id::text, 'buyer', 'visit_under_review',
      jsonb_build_object('booking_id', p_booking_id), '/app/requests/', 'visit_case_b:' || v_id::text, p_booking_id::text, null);
    perform public.notify(b.vendor_user_id::text, 'vendor', 'visit_under_review',
      jsonb_build_object('booking_id', p_booking_id), '/vendor/bookings/', 'visit_case_v:' || v_id::text, p_booking_id::text, null);
    perform public.notify_admins(
      'system', 'A visit was not confirmed',
      'An inspection visit was not confirmed in time. ' || coalesce((select recommendation->>'summary' from public.visit_cases where id = v_id),
        'Contact both sides and decide what happens next.'),
      'booking', p_booking_id::text, '/admin/disputes/',
      'visit_case_admin:' || v_id::text, 'all', null, 'admin_operations');
  exception when others then
    null; -- A notification problem never stops the case from opening.
  end;
  return v_id;
end;
$$;
