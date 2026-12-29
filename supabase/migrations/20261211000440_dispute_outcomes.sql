-- Disputes: a decision now finishes the job. It sets the booking, the request, the refund and the payout together, once.
--   * Outcomes: refund in full, refund part, split and end the job, pay the vendor, redo the work, close without change.
--   * The request leaves Disputed: Completed, Cancelled (shown as Refunded after a full refund) or In progress.
--   * A payout cannot go out while a refund on the same payment is still open, by hand or automatically.
--   * A large decision needs a second person. A decided case can be reopened with a reason. One appeal per side, read by someone else.
--   * Time limits for the other side's answer, the first staff reply, evidence and a senior person, all settings.
-- Down: supabase/rollbacks/20261211000440_dispute_outcomes.down.sql

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label) values
  ('dispute_respond_hours', 48, 1, 720, 'disputes', 'hours', 'Hours the other side has to answer a dispute'),
  ('dispute_first_reply_hours', 24, 1, 720, 'disputes', 'hours', 'Hours for the first staff reply on a dispute'),
  ('dispute_escalate_hours', 72, 1, 2160, 'disputes', 'hours', 'Hours before an open dispute goes to a super admin'),
  ('dispute_evidence_days', 5, 1, 90, 'disputes', 'days', 'Days both sides can add notes and photos to a dispute'),
  ('dispute_appeal_days', 7, 1, 90, 'disputes', 'days', 'Days to appeal a decision'),
  ('dispute_redo_max_days', 60, 1, 365, 'disputes', 'days', 'Latest new date when work is redone (days from today)')
on conflict (key) do nothing;

alter table public.claims drop constraint claims_decision_check;
alter table public.claims add constraint claims_decision_check
  check (decision is null or decision in ('refund_full', 'refund_partial', 'split', 'release_to_vendor', 'redo', 'close'));
alter table public.claims
  add column respond_by timestamptz, add column responded_at timestamptz, add column respond_late_at timestamptz,
  add column first_reply_by timestamptz, add column first_reply_at timestamptz, add column first_reply_late_at timestamptz,
  add column evidence_until timestamptz, add column escalate_by timestamptz, add column escalated_at timestamptz,
  add column redo_at timestamptz, add column reopened_count integer not null default 0,
  add column not_by uuid references public.profiles(id) on delete set null;
comment on column public.claims.not_by is 'Who made the decision that was appealed. They cannot make the next one.';
create index claims_open_deadlines_idx on public.claims (escalate_by) where status in ('open', 'under_review');

-- One appeal for each side of a booking.
alter table public.booking_appeals drop constraint if exists booking_appeals_booking_id_key;
create unique index booking_appeals_side_uidx on public.booking_appeals (booking_id, by_role);

-- A large decision waits here for a second person.
create table public.dispute_proposals (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.claims(id) on delete cascade,
  outcome text not null,
  amount_minor integer check (amount_minor > 0),
  redo_at timestamptz,
  reason text not null,
  moved_minor integer not null check (moved_minor >= 0),
  status text not null default 'waiting' check (status in ('waiting', 'approved', 'refused', 'void')),
  proposed_by uuid not null,
  proposed_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  check (decided_by is null or status = 'void' or decided_by <> proposed_by)
);
create unique index dispute_proposals_one_waiting on public.dispute_proposals (claim_id) where status = 'waiting';
alter table public.dispute_proposals enable row level security;
create policy dispute_proposals_staff on public.dispute_proposals for select to authenticated
  using (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']));
create policy dispute_proposals_service on public.dispute_proposals for all to service_role using (true) with check (true);
revoke all on public.dispute_proposals from anon, authenticated;
grant select on public.dispute_proposals to authenticated;

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(p_sig::regprocedure), chr(13), ''); i int := 1;
begin
  while i < array_length(p_pairs, 1) loop
    if position(p_pairs[i] in d) = 0 then raise exception 'patch_target_missing: % %', p_sig, i; end if;
    d := replace(d, p_pairs[i], p_pairs[i + 1]);
    i := i + 2;
  end loop;
  execute d;
end;
$$;

-- ---------------------------------------------------------------- money: no payout while a refund is open

create function public.payout_refund_open(p_payment_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.refunds r where r.payment_id = p_payment_id and r.covers = 'price' and r.status in ('pending', 'processing'));
$$;
revoke all on function public.payout_refund_open(uuid) from public, anon, authenticated;

create function public.payouts_wait_for_refund() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'pending' and new.status in ('processing', 'paid') and new.payment_id is not null
     and public.payout_refund_open(new.payment_id) then
    raise exception 'refund_not_finished' using errcode = '22023', detail = 'a refund on this payment has not reached the buyer yet';
  end if;
  return new;
end;
$$;
revoke all on function public.payouts_wait_for_refund() from public, anon, authenticated;
create trigger payouts_refund_gate before update of status on public.payouts for each row execute function public.payouts_wait_for_refund();

select pg_temp.patch('public.release_due_payouts()', array[
  $a$not public.payout_awaits_settlement(payment_id) and$a$,
  $a$not public.payout_awaits_settlement(payment_id) and not public.payout_refund_open(payment_id) and$a$]);
select pg_temp.patch('public.payout_fee_apply(uuid)', array[
  $a$       and not public.payout_awaits_settlement(q.payment_id)$a$,
  $a$       and not public.payout_awaits_settlement(q.payment_id) and not public.payout_refund_open(q.payment_id)$a$]);

-- ---------------------------------------------------------------- opening

-- A second dispute on the same booking is a new one, not a repeat of the first.
select pg_temp.patch('public.booking_dispute_base(uuid,integer,text)', array[
  $a$    'dispute:' || p_booking_id::text$a$, $a$    'dispute:' || p_booking_id::text || ':' || p_state_version::text$a$]);

create function public.claims_set_deadlines() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'dispute' and new.evidence_until is null then
    if new.booking_id is not null and new.opened_by_role in ('buyer', 'vendor') then
      new.respond_by := now() + make_interval(hours => public.usage_setting('dispute_respond_hours', 48));
    end if;
    new.first_reply_by := now() + make_interval(hours => public.usage_setting('dispute_first_reply_hours', 24));
    new.escalate_by := now() + make_interval(hours => public.usage_setting('dispute_escalate_hours', 72));
    new.evidence_until := now() + make_interval(days => public.usage_setting('dispute_evidence_days', 5));
  end if;
  return new;
end;
$$;
revoke all on function public.claims_set_deadlines() from public, anon, authenticated;
create trigger claims_set_deadlines before insert on public.claims for each row execute function public.claims_set_deadlines();

-- An answer stops the clock. A staff message leaves both sides time to answer it.
create function public.case_messages_clock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.claim_id is null then return new; end if;
  update public.claims c
     set first_reply_at = case when new.author_role = 'admin' then coalesce(c.first_reply_at, now()) else c.first_reply_at end,
         evidence_until = case when new.author_role = 'admin' and c.evidence_until is not null
                               then greatest(c.evidence_until, now() + make_interval(hours => public.usage_setting('dispute_respond_hours', 48)))
                               else c.evidence_until end,
         responded_at = case when new.author_role in ('buyer', 'vendor') and new.author_role is distinct from c.opened_by_role
                             then coalesce(c.responded_at, now()) else c.responded_at end
   where c.id = new.claim_id and c.status in ('open', 'under_review');
  return new;
end;
$$;
revoke all on function public.case_messages_clock() from public, anon, authenticated;
create trigger case_messages_clock after insert on public.case_messages for each row execute function public.case_messages_clock();

-- After the evidence date nothing more is added, unless staff ask.
select pg_temp.patch('public.support_case_reply(text,uuid,text)', array[
  $a$      raise exception 'case_closed' using errcode = '22023';
    end if;
  else$a$,
  $a$      raise exception 'case_closed' using errcode = '22023';
    end if;
    if not v_admin and c.evidence_until <= now() then
      raise exception 'evidence_closed' using errcode = '22023';
    end if;
  else$a$]);
select pg_temp.patch('public.support_start_photo(text,uuid,text)', array[
  $a$  if (select count(*) from public.case_attachments a$a$,
  $a$  if p_kind = 'claim' and exists (select 1 from public.claims where id = p_id and evidence_until <= now()) then
    raise exception 'evidence_closed' using errcode = '22023';
  end if;
  if (select count(*) from public.case_attachments a$a$]);

create function public.dispute_run_timers(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = public as $$
declare r record; v_n integer := 0;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'permission_denied' using errcode = '42501'; end if;
  for r in
    update public.claims c set
        respond_late_at = case when c.respond_by <= p_now and c.responded_at is null then coalesce(c.respond_late_at, p_now) else c.respond_late_at end,
        first_reply_late_at = case when c.first_reply_by <= p_now and c.first_reply_at is null then coalesce(c.first_reply_late_at, p_now) else c.first_reply_late_at end,
        escalated_at = case when c.escalate_by <= p_now then coalesce(c.escalated_at, p_now) else c.escalated_at end
      from public.claims o
     where o.id = c.id and c.status in ('open', 'under_review')
       and ((c.respond_by <= p_now and c.responded_at is null and c.respond_late_at is null)
         or (c.first_reply_by <= p_now and c.first_reply_at is null and c.first_reply_late_at is null)
         or (c.escalate_by <= p_now and c.escalated_at is null))
    returning c.id, c.reopened_count as n,
      c.respond_late_at is distinct from o.respond_late_at as no_answer,
      c.first_reply_late_at is distinct from o.first_reply_late_at as no_reply,
      c.escalated_at is distinct from o.escalated_at as escalated
  loop
    v_n := v_n + 1;
    begin
      if r.no_answer then
        perform public.notify_admins('system', 'A dispute got no answer in time', 'The other side did not answer. You can decide with what is there.',
          'claim', r.id::text, '/admin/disputes/?case=' || r.id::text, 'dispute_no_answer:' || r.id::text || ':' || r.n, 'role', 'info', 'admin_operations');
      end if;
      if r.no_reply then
        perform public.notify_admins('system', 'A dispute is waiting for a first reply', 'Nobody has replied inside the target time.',
          'claim', r.id::text, '/admin/disputes/?case=' || r.id::text, 'dispute_no_reply:' || r.id::text || ':' || r.n, 'role', 'critical', 'admin_operations');
      end if;
      if r.escalated then
        perform public.notify_admins('system', 'A dispute is past its target time', 'It has been open too long. A super admin should decide it.',
          'claim', r.id::text, '/admin/disputes/?case=' || r.id::text, 'dispute_escalated:' || r.id::text || ':' || r.n, 'role', 'critical', 'admin_super');
      end if;
    exception when others then perform public.ops_alert('dispute_run_timers', sqlstate);
    end;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.dispute_run_timers(timestamptz) from public, anon, authenticated;
grant execute on function public.dispute_run_timers(timestamptz) to service_role;
select pg_temp.patch('public.process_booking_timers()', array[
  $a$  perform public.process_visit_photo_timers();$a$,
  $a$  perform public.process_visit_photo_timers();
  perform public.dispute_run_timers();$a$]);

-- ---------------------------------------------------------------- the money picture and the plain words

create function public.dispute_money(p_booking_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with pay as (
    select py.id, py.amount_minor from public.payments py join public.bookings b on b.id = p_booking_id
     where py.status in ('paid', 'partially_refunded', 'refunded')
       and py.purpose in ('inspection_fee', 'inspection_balance', 'service_payment', 'change_order', 'booking', 'job_balance')
       and (py.booking_id = b.id or (b.inspection_booking_id is not null and py.inspection_booking_id = b.inspection_booking_id))
  ), ref as (
    select r.amount_minor, r.status from public.refunds r where r.covers = 'price' and r.payment_id in (select id from pay)
  ), po as (
    select o.amount_minor, o.status from public.payouts o where o.booking_id = p_booking_id
  )
  select jsonb_build_object(
    'paid_minor', (select coalesce(sum(amount_minor), 0)::integer from pay),
    'refunded_minor', (select coalesce(sum(amount_minor), 0)::integer from ref where status = 'succeeded'),
    'refund_waiting_minor', (select coalesce(sum(amount_minor), 0)::integer from ref where status in ('pending', 'processing')),
    'left_minor', (select coalesce(sum(amount_minor), 0)::integer from pay) - (select coalesce(sum(amount_minor), 0)::integer from ref where status in ('pending', 'processing', 'succeeded')),
    'payout_waiting_minor', (select coalesce(sum(amount_minor), 0)::integer from po where status = 'pending'),
    'payout_sent_minor', (select coalesce(sum(amount_minor), 0)::integer from po where status in ('processing', 'paid')));
$$;
revoke all on function public.dispute_money(uuid) from public, anon, authenticated;

create function public.dispute_words(p_claim_id uuid, p_side text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.claims; b public.bookings; v_amount text; v_day text; v_buyer boolean := p_side = 'buyer'; v_what text; v_next text;
begin
  select * into c from public.claims where id = p_claim_id;
  if c.id is null or c.decision is null then return null; end if;
  select * into b from public.bookings where id = c.booking_id;
  v_amount := public.format_naira_minor(coalesce(c.decision_amount_minor, 0));
  v_day := to_char(c.redo_at at time zone 'Africa/Lagos', 'FMDay FMDD FMMonth');
  v_what := case c.decision
    when 'refund_full' then case when v_buyer then 'You get ' || v_amount || ' back.' else 'The buyer gets a full refund.' end
    when 'refund_partial' then case when v_buyer then 'You get ' || v_amount || ' back.' else 'The buyer gets ' || v_amount || ' back.' end
    when 'split' then case when v_buyer then 'The money is shared. You get ' || v_amount || ' back.' else 'The money is shared. The buyer gets ' || v_amount || ' back.' end
    when 'release_to_vendor' then case when v_buyer then 'The vendor is paid for this job. No refund was approved.' else 'You are paid for this job.' end
    when 'redo' then case when v_buyer then 'The vendor will do the work again.' else 'You need to do the work again.' end
    else 'The case was closed and nothing changed.' end;
  v_next := case
    when c.decision = 'refund_full' then case when v_buyer then 'The booking is cancelled. The refund is in the queue and goes back the way you paid.' else 'The booking is cancelled. There is nothing more to do.' end
    when c.decision in ('refund_partial', 'split') and v_buyer then 'The refund is in the queue and goes back the way you paid.'
    when c.decision in ('refund_partial', 'split') then 'You are paid what is left once the refund has reached the buyer.'
    when c.decision = 'release_to_vendor' and v_buyer then 'You can appeal if you do not agree.'
    when c.decision = 'release_to_vendor' then 'Your payment goes through the normal checks and is sent to your account.'
    when c.decision = 'redo' then 'New date: ' || coalesce(v_day, 'to be agreed') || '.'
    when b.current_stage = 'done' then 'The booking stays completed.'
    when b.current_stage in ('cancelled', 'expired') then 'The booking stays closed.'
    else 'The booking carries on from where it was.' end;
  return jsonb_build_object('decision', v_what, 'next_step', v_next);
end;
$$;
revoke all on function public.dispute_words(uuid, text) from public, anon, authenticated;
update public.notification_templates set body_tmpl = '{{decision}} {{next_step}}' where event_key = 'booking_dispute_resolved';

insert into public.notification_templates (event_key, mode, title_tmpl, body_tmpl, deep_link, channels)
select 'booking_dispute_reopened', mode, 'Your case was opened again', 'We are looking at the issue on this booking again. You can add notes and photos.', deep_link, channels
  from public.notification_templates where event_key = 'booking_dispute_resolved'
on conflict (event_key) do nothing;

-- The same four notices push to a phone, for the vendor as well as the buyer (matches supabase/functions/_shared/push-events.ts).
insert into public.push_event_allowlist (event_type, mode, key, throttle_minutes) values
  ('booking_dispute_reopened', 'buyer', 'buyer_dispute_update', 0),
  ('booking_disputed', 'vendor', 'vendor_dispute_update', 0),
  ('booking_dispute_resolved', 'vendor', 'vendor_dispute_update', 0),
  ('booking_dispute_reopened', 'vendor', 'vendor_dispute_update', 0),
  ('booking_appeal_decided', 'vendor', 'vendor_dispute_update', 0);

-- ---------------------------------------------------------------- moving the booking and the request

select pg_temp.patch('public.requests_lifecycle_guard()', array[
  $a$    if not exists ($a$, $a$    -- A dispute decision can move a finished or cancelled request. Set only inside our own functions.
    if coalesce(current_setting('askalert.dispute_move', true), '') <> 'on' and not exists ($a$]);

create function public.dispute_move(p_claim_id uuid, p_to text, p_event text, p_meta jsonb, p_key text) returns void
language plpgsql security definer set search_path = public as $$
declare c public.claims; b public.bookings; r public.requests; v_life public.request_lifecycle;
begin
  select * into c from public.claims where id = p_claim_id;
  select * into b from public.bookings where id = c.booking_id for update;
  if b.current_stage is distinct from p_to then
    update public.bookings
       set current_stage = p_to, state_version = state_version + 1,
           stage_timestamps = coalesce(stage_timestamps, '{}'::jsonb) || jsonb_build_object(p_to, now()::text),
           status = case p_to when 'pay' then 'awaiting_payment' when 'pay_balance' then 'awaiting_payment' when 'service' then 'paid'
                              when 'done' then 'completed' when 'cancelled' then 'cancelled'
                              else case when status in ('completed', 'cancelled') and p_to <> 'disputed' then 'paid' else status end end::public.booking_status,
           -- Work that is done again starts clean, or the old "done" mark would confirm it.
           completed_at = case when p_to = 'service' then null else completed_at end,
           completed_by = case when p_to = 'service' then null else completed_by end,
           buyer_confirmed_at = case when p_to = 'service' then null else buyer_confirmed_at end,
           vendor_marked_done_at = case when p_to = 'service' and c.redo_at is not null then null else vendor_marked_done_at end,
           scheduled_at = case when p_to = 'service' and c.redo_at is not null then c.redo_at else scheduled_at end,
           updated_at = now()
     where id = b.id;
  end if;
  if p_to = 'service' then
    update public.payouts set eligible_at = null where booking_id = b.id and status = 'pending' and stage is distinct from 'inspection_fee';
  end if;
  perform public.booking_write_event(b.id, p_event, 'admin', null, p_meta, p_key);

  select q.* into r from public.requests q join public.missions m on m.request_id = q.id where m.id = b.mission_id for update of q;
  if r.id is null then return; end if;
  v_life := case when p_to in ('cancelled', 'expired') then 'CANCELLED'
                 when p_to = 'done' then 'COMPLETED'
                 when p_to in ('service', 'visit', 'job_price', 'pay_balance', 'disputed')
                      or r.lifecycle in ('COMPLETED', 'CANCELLED', 'CLOSED', 'NEEDS_ADMIN', 'EXPIRED') then 'IN_PROGRESS'
                 else r.lifecycle end;
  perform set_config('askalert.dispute_move', 'on', true);
  update public.requests
     set lifecycle = v_life,
         status = case when v_life = 'CANCELLED' then 'cancelled' when status in ('cancelled', 'closed') then 'active' else status end::public.request_status,
         updated_at = now()
   where id = r.id and (lifecycle is distinct from v_life or (v_life <> 'CANCELLED' and status = 'cancelled'));
  perform set_config('askalert.dispute_move', '', true);
end;
$$;
revoke all on function public.dispute_move(uuid, text, text, jsonb, text) from public, anon, authenticated;

-- What the request shows after a decision, so a full refund reads "Refunded" and not only "Cancelled".
create function public.request_dispute_result(p_request_id uuid) returns text
language sql stable security definer set search_path = public as $$
  select case c.decision when 'refund_full' then 'refunded' when 'redo' then 'redo' else 'decided' end
    from public.claims c join public.bookings b on b.id = c.booking_id join public.missions m on m.id = b.mission_id
   where m.request_id = p_request_id and c.decision is not null and c.status in ('resolved', 'closed')
   order by c.decided_at desc nulls last limit 1;
$$;
revoke all on function public.request_dispute_result(uuid) from public, anon, authenticated;
select pg_temp.patch('public.buyer_list_requests()', array[
  $a$public.request_has_open_dispute((e->>'id')::uuid))$a$,
  $a$public.request_has_open_dispute((e->>'id')::uuid), 'dispute_result', public.request_dispute_result((e->>'id')::uuid))$a$]);
select pg_temp.patch('public.buyer_get_request(uuid)', array[
  $a$public.request_has_open_dispute(p_request_id))$a$,
  $a$public.request_has_open_dispute(p_request_id), 'dispute_result', public.request_dispute_result(p_request_id))$a$]);

-- ---------------------------------------------------------------- the decision

-- Does the work of one decision. Called only by the two functions below, which check who is asking.
create function public.dispute_apply(p_claim_id uuid, p_outcome text, p_amount_minor integer, p_redo_at timestamptz, p_reason text, p_by uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c public.claims; b public.bookings; p record;
  v_left integer; v_chunk integer; v_remaining integer; v_refunded integer := 0; v_from text; v_to text; v_side text; v_user uuid; v_try integer;
begin
  select * into c from public.claims where id = p_claim_id for update;
  select * into b from public.bookings where id = c.booking_id for update;
  v_from := case when b.current_stage = 'disputed' then coalesce(c.stage_before, 'service') else b.current_stage end;

  if p_outcome in ('refund_full', 'refund_partial', 'split') then
    v_remaining := case when p_outcome <> 'refund_full' then p_amount_minor end;
    perform set_config('askalert.system_refund', '1', true);
    for p in
      select py.id, py.amount_minor from public.payments py
       where py.status in ('paid', 'partially_refunded')
         and py.purpose in ('inspection_fee', 'inspection_balance', 'service_payment', 'change_order', 'booking', 'job_balance')
         and (py.booking_id = b.id or (b.inspection_booking_id is not null and py.inspection_booking_id = b.inspection_booking_id))
       order by py.paid_at desc nulls last
    loop
      select p.amount_minor - coalesce(sum(r.amount_minor), 0)::integer into v_left
        from public.refunds r where r.payment_id = p.id and r.covers = 'price' and r.status in ('pending', 'processing', 'succeeded');
      continue when v_left <= 0;
      v_chunk := case when p_outcome = 'refund_full' then v_left else least(v_left, v_remaining) end;
      -- A refund that was only waiting for approval is replaced by this decision.
      update public.refund_requests set status = 'rejected', decided_by = p_by, decided_at = now(), decision_note = 'Replaced by the dispute decision'
       where payment_id = p.id and status = 'pending' and reason_code not in ('fee_shortfall_cancel', 'processing_fee_adjustment');
      perform public.refund_booking_payment_now(p.id, 'dispute_resolution', p_reason, v_chunk);
      v_refunded := v_refunded + v_chunk;
      if p_outcome <> 'refund_full' then
        v_remaining := v_remaining - v_chunk;
        exit when v_remaining <= 0;
      end if;
    end loop;
    perform set_config('askalert.system_refund', '', true);
    if v_refunded <= 0 then raise exception 'nothing_to_refund' using errcode = '22023'; end if;
    if coalesce(v_remaining, 0) > 0 then raise exception 'refund_exceeds_payment' using errcode = '22023'; end if;
  end if;

  v_to := case p_outcome
    when 'refund_full' then 'cancelled'
    when 'redo' then 'service'
    when 'close' then v_from
    -- A split ends the job. Work that never started cannot be "completed".
    when 'split' then case when v_from in ('service', 'done') then 'done' else 'cancelled' end
    when 'release_to_vendor' then case when v_from in ('service', 'done', 'cancelled') then 'done' else v_from end
    else case when v_from in ('service', 'done') then 'done' else v_from end end;

  update public.claims
     set status = 'resolved', decision = p_outcome, decision_amount_minor = nullif(v_refunded, 0),
         redo_at = case when p_outcome = 'redo' then p_redo_at end, stage_before = coalesce(stage_before, v_from),
         decision_note = left(p_reason, 1000), resolution_note = left(p_reason, 1000), decided_by = p_by, decided_at = timezone('utc', now()),
         resolved_by = p_by, resolved_at = timezone('utc', now()), not_by = null, updated_at = timezone('utc', now())
   where id = c.id;
  v_try := c.reopened_count;
  perform public.dispute_move(c.id, v_to, 'dispute_decided', jsonb_build_object('decision', p_outcome, 'claim_id', c.id),
    'dispute_decision:' || c.id::text || ':' || v_try);

  -- A case on a booking that was already finished froze the payout without moving the stage.
  update public.payouts set frozen = false
   where booking_id = b.id and frozen and status = 'pending'
     and not exists (select 1 from public.claims x where x.booking_id = b.id and x.id <> c.id and x.kind = 'dispute' and x.status in ('open', 'under_review'));
  if p_outcome in ('refund_partial', 'split', 'release_to_vendor') and v_to in ('done', 'cancelled') then
    update public.payouts set eligible_at = timezone('utc', now())
     where booking_id = b.id and status = 'pending' and (eligible_at is null or eligible_at > timezone('utc', now()));
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (p_by::text, 'booking_dispute_decided', 'claims', c.id,
          jsonb_build_object('booking_id', b.id, 'decision', p_outcome, 'refunded_minor', v_refunded, 'from_stage', v_from, 'to_stage', v_to));

  foreach v_side in array array['buyer', 'vendor'] loop
    v_user := case when v_side = 'buyer' then b.buyer_user_id else (select vp.user_id from public.vendor_profiles vp where vp.id = b.vendor_profile_id) end;
    continue when v_user is null;
    perform public.notify(v_user::text, v_side, 'booking_dispute_resolved',
      jsonb_build_object('booking_id', b.id) || public.dispute_words(c.id, v_side),
      case when v_side = 'vendor' then '/vendor/disputes/?case=' else '/app/disputes/?case=' end || c.id::text,
      'dispute_decided_' || v_side || ':' || c.id::text || case when v_try > 0 then ':' || v_try else '' end, b.id::text, null);
  end loop;
  return jsonb_build_object('ok', true, 'claim_id', c.id, 'decision', p_outcome, 'refunded_minor', v_refunded, 'stage', v_to);
end;
$$;
revoke all on function public.dispute_apply(uuid, text, integer, timestamptz, text, uuid) from public, anon, authenticated;

-- What a decision would move: the refund, or the payout it lets go.
create function public.dispute_moved_minor(p_booking_id uuid, p_outcome text, p_amount_minor integer) returns integer
language sql stable security definer set search_path = public as $$
  select case p_outcome when 'refund_full' then (m->>'left_minor')::integer
                        when 'release_to_vendor' then (m->>'payout_waiting_minor')::integer
                        when 'refund_partial' then greatest(p_amount_minor, (m->>'payout_waiting_minor')::integer)
                        when 'split' then greatest(p_amount_minor, (m->>'payout_waiting_minor')::integer)
                        else 0 end
    from (select public.dispute_money(p_booking_id) as m) x;
$$;
revoke all on function public.dispute_moved_minor(uuid, text, integer) from public, anon, authenticated;

create function public.admin_resolve_dispute(p_claim_id uuid, p_outcome text, p_reason text, p_amount_minor integer default null, p_redo_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.claims; b public.bookings; s public.payout_approval_settings; m jsonb; v_moved integer; v_id uuid; v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_outcome is null or p_outcome not in ('refund_full', 'refund_partial', 'split', 'release_to_vendor', 'redo', 'close') then
    raise exception 'invalid_decision' using errcode = '22023';
  end if;
  if char_length(v_reason) < 10 then raise exception 'reason_required' using errcode = '22023'; end if;
  select * into c from public.claims where id = p_claim_id for update;
  if c.id is null then raise exception 'claim_not_found' using errcode = 'P0002'; end if;
  if c.booking_id is null then raise exception 'not_a_booking_dispute' using errcode = '22023'; end if;
  if c.status not in ('open', 'under_review') then
    -- The same person pressing the same button again changes nothing.
    if c.decision = p_outcome and c.decided_by = auth.uid() and c.decision_note = left(v_reason, 1000)
       and (p_amount_minor is null or p_amount_minor = c.decision_amount_minor) then
      return jsonb_build_object('ok', true, 'idempotent', true, 'claim_id', c.id, 'decision', c.decision);
    end if;
    raise exception 'already_decided' using errcode = '22023';
  end if;
  if c.not_by = auth.uid() then raise exception 'different_reviewer' using errcode = '42501'; end if;
  select * into b from public.bookings where id = c.booking_id for update;
  if exists (select 1 from public.claims x where x.booking_id = b.id and x.id <> c.id and x.kind = 'dispute' and x.status in ('open', 'under_review')
              and x.stage_before is not null and c.stage_before is null) then
    raise exception 'other_case_open' using errcode = '22023';
  end if;
  m := public.dispute_money(b.id);
  if p_outcome in ('refund_partial', 'split') then
    if coalesce(p_amount_minor, 0) <= 0 then raise exception 'amount_required' using errcode = '22023'; end if;
    if p_amount_minor > (m->>'left_minor')::integer then raise exception 'refund_exceeds_payment' using errcode = '22023'; end if;
    if p_outcome = 'split' and p_amount_minor = (m->>'left_minor')::integer then raise exception 'split_needs_both' using errcode = '22023'; end if;
  elsif p_outcome = 'refund_full' and (m->>'left_minor')::integer <= 0 then
    raise exception 'nothing_to_refund' using errcode = '22023';
  elsif p_outcome = 'release_to_vendor' and b.current_stage = 'cancelled' and (m->>'payout_waiting_minor')::integer <= 0 then
    raise exception 'nothing_to_release' using errcode = '22023';
  elsif p_outcome = 'redo' then
    if p_redo_at is null then raise exception 'date_required' using errcode = '22023'; end if;
    if p_redo_at <= now() or p_redo_at > now() + make_interval(days => public.usage_setting('dispute_redo_max_days', 60)) then
      raise exception 'date_out_of_range' using errcode = '22023';
    end if;
    if (m->>'left_minor')::integer <= 0 then raise exception 'nothing_paid' using errcode = '22023'; end if;
  end if;
  if exists (select 1 from public.dispute_proposals where claim_id = c.id and status = 'waiting') then
    raise exception 'waiting_for_second_person' using errcode = '22023';
  end if;

  v_moved := public.dispute_moved_minor(b.id, p_outcome, p_amount_minor);
  select * into s from public.payout_approval_settings where id = 'default';
  if s.enabled and v_moved > 0 and v_moved >= s.threshold_minor then
    insert into public.dispute_proposals (claim_id, outcome, amount_minor, redo_at, reason, moved_minor, proposed_by)
    values (c.id, p_outcome, case when p_outcome in ('refund_partial', 'split') then p_amount_minor end, null, left(v_reason, 1000), v_moved, auth.uid())
    returning id into v_id;
    update public.claims set status = 'under_review', updated_at = timezone('utc', now()) where id = c.id;
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, 'booking_dispute_proposed', 'claims', c.id, jsonb_build_object('decision', p_outcome, 'moved_minor', v_moved, 'proposal_id', v_id));
    perform public.notify_admins('system', 'A dispute decision needs a second person', 'It moves a large amount. Open the case to approve or refuse it.',
      'claim', c.id::text, '/admin/disputes/?case=' || c.id::text, 'dispute_proposal:' || v_id::text, 'role', 'critical', 'admin_super');
    return jsonb_build_object('ok', true, 'status', 'waiting_for_second_person', 'claim_id', c.id, 'proposal_id', v_id);
  end if;
  return public.dispute_apply(c.id, p_outcome, p_amount_minor, p_redo_at, v_reason, auth.uid());
end;
$$;
revoke all on function public.admin_resolve_dispute(uuid, text, text, integer, timestamptz) from public, anon;
grant execute on function public.admin_resolve_dispute(uuid, text, text, integer, timestamptz) to authenticated;

create function public.admin_decide_dispute_proposal(p_proposal_id uuid, p_approve boolean, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare q public.dispute_proposals; c public.claims; v_out jsonb; v_note text := btrim(coalesce(p_note, ''));
begin
  if not public.has_admin_role(array['admin_super', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into q from public.dispute_proposals where id = p_proposal_id;
  if q.id is null then raise exception 'proposal_not_found' using errcode = 'P0002'; end if;
  select * into c from public.claims where id = q.claim_id for update;
  select * into q from public.dispute_proposals where id = p_proposal_id for update;
  if q.status <> 'waiting' then return jsonb_build_object('ok', false, 'code', q.status); end if;
  if q.proposed_by = auth.uid() then raise exception 'own_request' using errcode = '42501'; end if;
  if c.not_by = auth.uid() then raise exception 'different_reviewer' using errcode = '42501'; end if;
  if not coalesce(p_approve, false) then
    if char_length(v_note) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;
    update public.dispute_proposals set status = 'refused', decided_by = auth.uid(), decided_at = now(), decision_note = left(v_note, 500) where id = q.id;
  else
    if not public.totp_entered_recently() then raise exception 'fresh_code_required' using errcode = '42501'; end if;
    if c.status not in ('open', 'under_review') or public.dispute_moved_minor(c.booking_id, q.outcome, q.amount_minor) <> q.moved_minor then
      update public.dispute_proposals set status = 'void', decided_by = auth.uid(), decided_at = now(), decision_note = 'amount_changed' where id = q.id;
      return jsonb_build_object('ok', false, 'code', 'void');
    end if;
    update public.dispute_proposals set status = 'approved', decided_by = auth.uid(), decided_at = now(), decision_note = left(v_note, 500) where id = q.id;
    v_out := public.dispute_apply(c.id, q.outcome, q.amount_minor, q.redo_at, q.reason, q.proposed_by);
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, case when p_approve then 'booking_dispute_approved' else 'booking_dispute_refused' end, 'claims', c.id,
          jsonb_build_object('proposal_id', q.id, 'moved_minor', q.moved_minor, 'note', left(v_note, 500)));
  return coalesce(v_out, jsonb_build_object('ok', true, 'status', 'refused'));
end;
$$;
revoke all on function public.admin_decide_dispute_proposal(uuid, boolean, text) from public, anon;
grant execute on function public.admin_decide_dispute_proposal(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------- reopening, and a booking stuck in Disputed

create function public.dispute_reopen(p_claim_id uuid, p_reason text, p_by uuid, p_not_by uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.claims; b public.bookings; v_side text; v_user uuid;
begin
  select * into c from public.claims where id = p_claim_id for update;
  select * into b from public.bookings where id = c.booking_id for update;
  update public.claims
     set status = 'under_review', stage_before = b.current_stage, decision = null, decision_amount_minor = null, decision_note = null, resolution_note = null,
         outcome = null, outcome_amount_minor = null, redo_at = null, decided_by = null, decided_at = null, resolved_by = null, resolved_at = null,
         not_by = p_not_by, reopened_count = reopened_count + 1, first_reply_at = null, first_reply_late_at = null, escalated_at = null,
         first_reply_by = now() + make_interval(hours => public.usage_setting('dispute_first_reply_hours', 24)),
         escalate_by = now() + make_interval(hours => public.usage_setting('dispute_escalate_hours', 72)),
         evidence_until = now() + make_interval(days => public.usage_setting('dispute_evidence_days', 5)), updated_at = timezone('utc', now())
   where id = c.id;
  perform public.dispute_move(c.id, 'disputed', 'dispute_reopened', jsonb_build_object('claim_id', c.id), 'dispute_reopened:' || c.id::text || ':' || (c.reopened_count + 1));
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (p_by::text, 'booking_dispute_reopened', 'claims', c.id,
          jsonb_build_object('booking_id', b.id, 'before', c.decision, 'refunded_before_minor', c.decision_amount_minor, 'reason', left(p_reason, 500)));
  foreach v_side in array array['buyer', 'vendor'] loop
    v_user := case when v_side = 'buyer' then b.buyer_user_id else (select vp.user_id from public.vendor_profiles vp where vp.id = b.vendor_profile_id) end;
    continue when v_user is null;
    perform public.notify(v_user::text, v_side, 'booking_dispute_reopened', jsonb_build_object('booking_id', b.id),
      case when v_side = 'vendor' then '/vendor/disputes/?case=' else '/app/disputes/?case=' end || c.id::text,
      'dispute_reopened_' || v_side || ':' || c.id::text || ':' || (c.reopened_count + 1), b.id::text, null);
  end loop;
end;
$$;
revoke all on function public.dispute_reopen(uuid, text, uuid, uuid) from public, anon, authenticated;

create function public.admin_reopen_dispute(p_claim_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.claims; v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if char_length(v_reason) < 10 then raise exception 'reason_required' using errcode = '22023'; end if;
  select * into c from public.claims where id = p_claim_id for update;
  if c.id is null then raise exception 'claim_not_found' using errcode = 'P0002'; end if;
  if c.booking_id is null then raise exception 'not_a_booking_dispute' using errcode = '22023'; end if;
  if c.status in ('open', 'under_review') then return jsonb_build_object('ok', true, 'idempotent', true); end if;
  if exists (select 1 from public.claims x where x.booking_id = c.booking_id and x.id <> c.id and x.kind = 'dispute' and x.status in ('open', 'under_review')) then
    raise exception 'other_case_open' using errcode = '22023';
  end if;
  perform public.dispute_reopen(c.id, v_reason, auth.uid(), null);
  return jsonb_build_object('ok', true, 'status', 'under_review');
end;
$$;
revoke all on function public.admin_reopen_dispute(uuid, text) from public, anon;
grant execute on function public.admin_reopen_dispute(uuid, text) to authenticated;

-- A booking in Disputed with no open case could not be moved by anyone. This gives it a case, which is then decided as usual.
create function public.admin_open_stuck_dispute(p_booking_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.bookings; v_id uuid; v_from text; v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if char_length(v_reason) < 10 then raise exception 'reason_required' using errcode = '22023'; end if;
  select * into b from public.bookings where id = p_booking_id for update;
  if b.id is null then raise exception 'booking_not_found' using errcode = 'P0002'; end if;
  if b.current_stage <> 'disputed' then raise exception 'booking_not_disputed' using errcode = '22023'; end if;
  select id into v_id from public.claims where booking_id = b.id and status in ('open', 'under_review') order by created_at desc limit 1;
  if v_id is not null then return jsonb_build_object('ok', true, 'idempotent', true, 'claim_id', v_id); end if;
  select e.key into v_from from jsonb_each_text(coalesce(b.stage_timestamps, '{}'::jsonb)) e
   where e.key in ('visit', 'job_price', 'pay_balance', 'pay', 'service', 'done') order by e.value::timestamptz desc limit 1;
  insert into public.claims (booking_id, inspection_booking_id, buyer_user_id, vendor_profile_id, kind, status, summary, opened_by_role, stage_before)
  values (b.id, b.inspection_booking_id, b.buyer_user_id, b.vendor_profile_id, 'dispute', 'under_review', left(v_reason, 2000), 'admin', coalesce(v_from, 'service'))
  returning id into v_id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'booking_dispute_opened_by_staff', 'claims', v_id, jsonb_build_object('booking_id', b.id));
  return jsonb_build_object('ok', true, 'claim_id', v_id);
end;
$$;
revoke all on function public.admin_open_stuck_dispute(uuid, text) from public, anon;
grant execute on function public.admin_open_stuck_dispute(uuid, text) to authenticated;

-- ---------------------------------------------------------------- the two older functions

-- Kept for screens that are still open in a browser: it now does the whole job.
create or replace function public.admin_resolve_booking_dispute(p_claim_id uuid, p_decision text, p_amount_minor integer default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if p_decision is null or p_decision not in ('refund_full', 'refund_partial', 'release_to_vendor') then
    if not public.has_admin_role(array['admin_super', 'admin_operations']) then raise exception 'permission_denied' using errcode = '42501'; end if;
    raise exception 'invalid_decision' using errcode = '22023';
  end if;
  return public.admin_resolve_dispute(p_claim_id, p_decision, p_reason, case when p_decision = 'refund_partial' then p_amount_minor end, null);
end;
$$;

-- A case with a booking is decided with the money in view. This one only closes a case; it no longer writes a refund nobody sends.
select pg_temp.patch('public.admin_resolve_claim(uuid,text,text,integer)', array[
  $a$  select * into c from public.claims where id = p_claim_id;$a$,
  $a$  select * into c from public.claims where id = p_claim_id for update;
  if public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) and c.id is not null then
    if c.status not in ('open', 'under_review') then
      raise exception 'already_decided' using errcode = '22023';
    end if;
    if p_outcome in ('vendor_refund', 'goodwill_credit') then
      raise exception '%', case when c.booking_id is null then 'no_payment' else 'use_booking_issues' end using errcode = '22023';
    end if;
  end if;$a$,
  $a$  -- The buyer never saw$a$,
  $a$  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'claim_closed', 'claims', c.id, jsonb_build_object('outcome', p_outcome));
  -- The buyer never saw$a$]);

-- ---------------------------------------------------------------- appeals

select pg_temp.patch('public.booking_request_appeal(uuid,text)', array[
  $a$interval '7 days'$a$, $a$make_interval(days => public.usage_setting('dispute_appeal_days', 7))$a$,
  $a$where a.booking_id = p_booking_id) then$a$, $a$where a.booking_id = p_booking_id and a.by_role = v_role) then$a$]);
select pg_temp.patch('public.booking_closure_summary_4a(uuid)', array[
  $a$interval '7 days'$a$, $a$make_interval(days => public.usage_setting('dispute_appeal_days', 7))$a$,
  $a$from public.booking_appeals where booking_id = b.id;$a$, $a$from public.booking_appeals where booking_id = b.id and by_role = v_role;$a$]);
-- "Changed" opens the case again, for a new decision by someone else.
select pg_temp.patch('public.admin_close_booking_appeal(uuid,text,text)', array[
  $a$  a     public.booking_appeals;$a$, $a$  a     public.booking_appeals;
  v_claim public.claims;$a$,
  $a$  update public.booking_appeals$a$,
  $a$  select * into v_claim from public.claims where booking_id = a.booking_id and decided_at is not null order by decided_at desc limit 1;
  if v_uid = coalesce(v_claim.decided_by, (select vc.decided_by from public.visit_cases vc where vc.booking_id = a.booking_id and vc.decided_at is not null order by vc.decided_at desc limit 1)) then
    raise exception 'different_reviewer' using errcode = '42501';
  end if;
  if p_outcome = 'changed' and v_claim.id is not null and v_claim.status not in ('open', 'under_review') then
    perform public.dispute_reopen(v_claim.id, 'Appeal: ' || btrim(p_note), v_uid, v_claim.decided_by);
  end if;
  update public.booking_appeals$a$]);

-- ---------------------------------------------------------------- what people read

select pg_temp.patch('public.case_json_base(text,uuid,text)', array[
  $a$c.stage_before is not null as booking_issue$a$, $a$c.booking_id is not null as booking_issue$a$]);

create function public.dispute_case_extra(p_kind text, p_id uuid, p_viewer text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_build_object('dispute', jsonb_build_object(
        'words', public.dispute_words(c.id, case when p_viewer = 'vendor' then 'vendor' else 'buyer' end),
        'respond_by', case when c.responded_at is null and p_viewer in ('buyer', 'vendor') and p_viewer is distinct from c.opened_by_role then c.respond_by end,
        'evidence_until', c.evidence_until,
        'can_add', c.status in ('open', 'under_review') and (c.evidence_until is null or c.evidence_until > now()),
        'redo_at', c.redo_at,
        'appeal_until', case when c.decided_at is not null and c.booking_id is not null then c.decided_at + make_interval(days => public.usage_setting('dispute_appeal_days', 7)) end,
        'appeal', (select jsonb_build_object('status', a.status, 'outcome', a.outcome) from public.booking_appeals a
                    where a.booking_id = c.booking_id and a.by_role = p_viewer),
        'refund_waiting', c.booking_id is not null and (public.dispute_money(c.booking_id)->>'refund_waiting_minor')::integer > 0))
      from public.claims c where p_kind = 'claim' and c.id = p_id and c.kind = 'dispute'), '{}'::jsonb);
$$;
revoke all on function public.dispute_case_extra(text, uuid, text) from public, anon, authenticated;
select pg_temp.patch('public.case_json(text,uuid,text)', array[
  $a$  select v || jsonb_build_object($a$, $a$  select v || public.dispute_case_extra(p_kind, p_id, p_viewer) || jsonb_build_object($a$]);

create or replace function public.admin_list_booking_disputes_unrecorded(p_status text default 'open') returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_finance', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'booking_id', c.booking_id, 'status', c.status, 'opened_by_role', c.opened_by_role, 'stage_before', c.stage_before,
      'stage', b.current_stage, 'summary', c.summary, 'created_at', c.created_at,
      'decision', c.decision, 'decision_amount_minor', c.decision_amount_minor, 'decision_note', c.decision_note, 'decided_at', c.decided_at, 'redo_at', c.redo_at,
      'respond_by', c.respond_by, 'responded_at', c.responded_at, 'first_reply_by', c.first_reply_by, 'first_reply_at', c.first_reply_at,
      'evidence_until', c.evidence_until, 'escalate_by', c.escalate_by, 'escalated_at', c.escalated_at, 'reopened_count', c.reopened_count,
      'not_mine', c.not_by is not distinct from auth.uid(),
      'frozen_payout_minor', (select coalesce(sum(po.amount_minor), 0)::integer from public.payouts po where po.booking_id = b.id and po.status = 'pending' and po.frozen),
      'proposal', (select jsonb_build_object('id', q.id, 'outcome', q.outcome, 'amount_minor', q.amount_minor, 'moved_minor', q.moved_minor,
                            'reason', q.reason, 'proposed_at', q.proposed_at, 'mine', q.proposed_by = auth.uid())
                     from public.dispute_proposals q where q.claim_id = c.id and q.status = 'waiting'),
      'history', (select jsonb_agg(jsonb_build_object('action', l.action, 'at', l.created_at, 'decision', coalesce(l.payload->>'decision', l.payload->>'before')) order by l.created_at)
                    from public.audit_log l where l.table_name = 'claims' and l.record_id = c.id and l.action like 'booking_dispute_%')
    ) || (public.dispute_money(b.id)) order by c.escalated_at desc nulls last, c.created_at desc)
    from public.claims c
    join public.bookings b on b.id = c.booking_id
   where (p_status is null or p_status = 'all' or (p_status = 'open' and c.status in ('open', 'under_review')) or c.status = p_status)
  ), '[]'::jsonb);
end;
$$;

create function public.admin_stuck_disputes() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_finance', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('booking_id', b.id, 'code', b.public_code, 'since', b.updated_at) order by b.updated_at)
    from public.bookings b where b.current_stage = 'disputed'
     and not exists (select 1 from public.claims c where c.booking_id = b.id and c.status in ('open', 'under_review'))), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_stuck_disputes() from public, anon;
grant execute on function public.admin_stuck_disputes() to authenticated;

-- ---------------------------------------------------------------- requests left behind by decisions made before today

do $$
declare r record;
begin
  for r in
    select distinct on (b.id) c.id as claim_id, b.current_stage, q.lifecycle
      from public.claims c join public.bookings b on b.id = c.booking_id
      join public.missions m on m.id = b.mission_id join public.requests q on q.id = m.request_id
     where c.decision is not null and b.current_stage in ('done', 'cancelled') and q.lifecycle not in ('COMPLETED', 'CANCELLED', 'CLOSED')
       and not exists (select 1 from public.claims x where x.booking_id = b.id and x.status in ('open', 'under_review'))
     order by b.id, c.decided_at desc
  loop
    perform public.dispute_move(r.claim_id, r.current_stage, 'dispute_request_fixed', '{}'::jsonb, 'dispute_request_fixed');
  end loop;
end $$;
