-- =============================================================================
-- R6 / 135a: disputes on a booking.
--  * Reporting an issue (app or WhatsApp, both call booking_dispute) now also opens an admin case in
--    public.claims, remembers the stage the booking was at, tells the other side and the admins.
--    The payout freeze already comes from the stage change to 'disputed' (bookings_payout_gates);
--    release_due_payouts and admin_release_payout skip frozen payouts.
--  * admin_resolve_booking_dispute: refund in full, refund part, or release to the vendor. A reason
--    is required, every decision is audited, both sides are told.
--  * admin_list_booking_disputes: the desk's list, with what was paid, refunded and is waiting.
-- Down: supabase/rollbacks/20261211000016_booking_disputes.down.sql
-- =============================================================================

alter table public.claims
  add column if not exists opened_by_role text check (opened_by_role is null or opened_by_role in ('buyer', 'vendor', 'admin')),
  add column if not exists stage_before text,
  add column if not exists decision text check (decision is null or decision in ('refund_full', 'refund_partial', 'release_to_vendor')),
  add column if not exists decision_amount_minor integer check (decision_amount_minor is null or decision_amount_minor > 0),
  add column if not exists decision_note text,
  add column if not exists decided_by uuid references public.profiles (id) on delete set null,
  add column if not exists decided_at timestamptz;

-- One open case per booking (only cases opened through the new path carry stage_before).
create unique index if not exists claims_one_open_booking_dispute_uidx
  on public.claims (booking_id)
  where kind = 'dispute' and status in ('open', 'under_review') and booking_id is not null and stage_before is not null;

insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('booking_dispute_resolved', null, 'Issue decided',
   'We reviewed the issue reported on this booking and made a decision. Open the booking to see it.',
   '/app/requests/detail/?id={{booking_id}}', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;

-- 1. Reporting an issue ------------------------------------------------------------------
alter function public.booking_dispute(uuid, integer, text) rename to booking_dispute_base;
revoke all on function public.booking_dispute_base(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.booking_dispute_base(uuid, integer, text) to service_role;

create or replace function public.booking_dispute(
  p_booking_id    uuid,
  p_state_version integer,
  p_reason        text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_b      public.bookings;
  v_role   text;
  v_before text;
  v_res    jsonb;
  v_claim  uuid;
  v_text   text;
  v_vendor_user uuid;
begin
  select * into v_b from public.bookings where id = p_booking_id;
  if found then
    v_before := v_b.current_stage;
    v_role := case when v_uid is null then null
                   when public.is_admin() then 'admin'
                   when v_b.buyer_user_id = v_uid then 'buyer'
                   else 'vendor' end;
    if v_before = 'disputed' then
      raise exception 'already_disputed' using errcode = '22023';
    end if;
  end if;

  v_res := public.booking_dispute_base(p_booking_id, p_state_version, p_reason);
  if coalesce((v_res->>'idempotent')::boolean, false) then
    return v_res;
  end if;

  v_text := btrim(coalesce(p_reason, ''));
  if char_length(v_text) < 10 then
    v_text := 'Issue reported: ' || v_text;
  end if;
  insert into public.claims (
    booking_id, inspection_booking_id, buyer_user_id, vendor_profile_id,
    kind, status, summary, opened_by_role, stage_before)
  values (
    v_b.id, v_b.inspection_booking_id, v_b.buyer_user_id, v_b.vendor_profile_id,
    'dispute', 'open', left(v_text, 2000), v_role, v_before)
  returning id into v_claim;

  select vp.user_id into v_vendor_user from public.vendor_profiles vp where vp.id = v_b.vendor_profile_id;
  if v_role <> 'buyer' then
    perform public.notify(v_b.buyer_user_id::text, 'buyer', 'booking_disputed',
      jsonb_build_object('booking_id', v_b.id), null, 'dispute_open_buyer:' || v_claim::text, v_b.id::text, null);
  end if;
  if v_role <> 'vendor' and v_vendor_user is not null then
    perform public.notify(v_vendor_user::text, 'vendor', 'booking_disputed',
      jsonb_build_object('booking_id', v_b.id), '/vendor/bookings/detail/?id=' || (select m.request_id from public.missions m where m.id = v_b.mission_id)::text,
      'dispute_open_vendor:' || v_claim::text, v_b.id::text, null);
  end if;
  perform public.notify_admins(
    'system', 'An issue was reported on a booking',
    'A payout is frozen until it is decided.',
    'booking', v_b.id::text, '/admin/disputes/',
    'dispute_open_admin:' || v_claim::text, 'all', null, 'admin_operations');

  return v_res || jsonb_build_object('claim_id', v_claim);
end;
$$;
revoke all on function public.booking_dispute(uuid, integer, text) from public, anon;
grant execute on function public.booking_dispute(uuid, integer, text) to authenticated;

-- 2. The decision ---------------------------------------------------------------------------
create or replace function public.admin_resolve_booking_dispute(
  p_claim_id     uuid,
  p_decision     text,
  p_amount_minor integer default null,
  p_reason       text    default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  c           public.claims;
  b           public.bookings;
  p           record;
  v_left      integer;
  v_chunk     integer;
  v_remaining integer;
  v_refunded  integer := 0;
  v_to        text;
  v_ver       integer;
  v_vendor_user uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_decision not in ('refund_full', 'refund_partial', 'release_to_vendor') then
    raise exception 'invalid_decision' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  select * into c from public.claims where id = p_claim_id for update;
  if not found then
    raise exception 'claim_not_found' using errcode = 'P0002';
  end if;
  if c.kind <> 'dispute' or c.booking_id is null or c.stage_before is null then
    raise exception 'not_a_booking_dispute' using errcode = '22023';
  end if;
  if c.status not in ('open', 'under_review') then
    raise exception 'already_decided' using errcode = '22023';
  end if;
  select * into b from public.bookings where id = c.booking_id for update;
  if b.current_stage <> 'disputed' then
    raise exception 'booking_not_disputed' using errcode = '22023';
  end if;
  if p_decision = 'refund_partial' and coalesce(p_amount_minor, 0) <= 0 then
    raise exception 'amount_required' using errcode = '22023';
  end if;

  if p_decision in ('refund_full', 'refund_partial') then
    v_remaining := case when p_decision = 'refund_partial' then p_amount_minor else null end;
    for p in
      select py.id, py.amount_minor from public.payments py
       where py.status in ('paid', 'partially_refunded')
         and py.purpose in ('inspection_fee', 'inspection_balance', 'service_payment', 'change_order', 'booking', 'job_balance')
         and (py.booking_id = b.id
              or (b.inspection_booking_id is not null and py.inspection_booking_id = b.inspection_booking_id))
       order by py.paid_at desc nulls last
    loop
      select p.amount_minor - coalesce(sum(r.amount_minor), 0)::integer into v_left
        from public.refunds r
       where r.payment_id = p.id and r.status in ('pending', 'processing', 'succeeded');
      v_left := coalesce(v_left, p.amount_minor);
      continue when v_left <= 0;
      if p_decision = 'refund_full' then
        perform public.refund_booking_payment(p.id, 'dispute_resolution', btrim(p_reason), null);
        v_refunded := v_refunded + v_left;
      else
        v_chunk := least(v_left, v_remaining);
        perform public.refund_booking_payment(p.id, 'dispute_resolution', btrim(p_reason), v_chunk);
        v_refunded := v_refunded + v_chunk;
        v_remaining := v_remaining - v_chunk;
        exit when v_remaining <= 0;
      end if;
    end loop;
    if p_decision = 'refund_partial' and v_remaining > 0 then
      raise exception 'refund_exceeds_payment' using errcode = '22023';
    end if;
    if p_decision = 'refund_full' and v_refunded <= 0 then
      raise exception 'nothing_to_refund' using errcode = '22023';
    end if;
  end if;

  -- Where the booking goes next: cancelled after a full refund; otherwise back to where it was, or
  -- done if the issue was about the finished job (the vendor is then paid what is left).
  v_to := case when p_decision = 'refund_full' then 'cancelled'
               when c.stage_before in ('service', 'done') then 'done'
               else c.stage_before end;
  select state_version into v_ver from public.bookings where id = b.id;
  perform public.booking_advance_stage(
    b.id, v_to, 'admin', v_ver,
    'dispute_decided', null,
    jsonb_build_object('decision', p_decision, 'claim_id', c.id),
    'dispute_decision:' || c.id::text);

  update public.claims
     set status = 'resolved', decision = p_decision,
         decision_amount_minor = case when p_decision = 'refund_partial' then p_amount_minor
                                      when p_decision = 'refund_full' then nullif(v_refunded, 0) end,
         decision_note = left(btrim(p_reason), 1000), resolution_note = left(btrim(p_reason), 1000),
         decided_by = v_uid, decided_at = timezone('utc', now()),
         resolved_by = v_uid, resolved_at = timezone('utc', now()), updated_at = timezone('utc', now())
   where id = c.id;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (v_uid::text, 'booking_dispute_decided', 'claims', c.id,
          jsonb_build_object('booking_id', b.id, 'decision', p_decision,
                             'refunded_minor', v_refunded, 'to_stage', v_to));

  select vp.user_id into v_vendor_user from public.vendor_profiles vp where vp.id = b.vendor_profile_id;
  perform public.notify(b.buyer_user_id::text, 'buyer', 'booking_dispute_resolved',
    jsonb_build_object('booking_id', b.id), null, 'dispute_decided_buyer:' || c.id::text, b.id::text, null);
  if v_vendor_user is not null then
    perform public.notify(v_vendor_user::text, 'vendor', 'booking_dispute_resolved',
      jsonb_build_object('booking_id', b.id), '/vendor/bookings/detail/?id=' || (select m.request_id from public.missions m where m.id = b.mission_id)::text,
      'dispute_decided_vendor:' || c.id::text, b.id::text, null);
  end if;

  return jsonb_build_object('ok', true, 'claim_id', c.id, 'decision', p_decision,
                            'refunded_minor', v_refunded, 'stage', v_to);
end;
$$;
revoke all on function public.admin_resolve_booking_dispute(uuid, text, integer, text) from public, anon;
grant execute on function public.admin_resolve_booking_dispute(uuid, text, integer, text) to authenticated;

-- 3. The desk's list --------------------------------------------------------------------------
create or replace function public.admin_list_booking_disputes(p_status text default 'open')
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
      'id', c.id, 'booking_id', c.booking_id,
      'status', c.status, 'opened_by_role', c.opened_by_role, 'stage_before', c.stage_before,
      'summary', c.summary, 'created_at', c.created_at,
      'decision', c.decision, 'decision_amount_minor', c.decision_amount_minor,
      'decision_note', c.decision_note, 'decided_at', c.decided_at,
      'paid_minor', (select coalesce(sum(py.amount_minor), 0)::integer from public.payments py
                      where py.status in ('paid', 'partially_refunded', 'refunded')
                        and (py.booking_id = b.id or (b.inspection_booking_id is not null and py.inspection_booking_id = b.inspection_booking_id))),
      'refunded_minor', (select coalesce(sum(r.amount_minor), 0)::integer from public.refunds r
                          join public.payments py on py.id = r.payment_id
                         where r.status in ('pending', 'processing', 'succeeded')
                           and (py.booking_id = b.id or (b.inspection_booking_id is not null and py.inspection_booking_id = b.inspection_booking_id))),
      'frozen_payout_minor', (select coalesce(sum(po.amount_minor), 0)::integer from public.payouts po
                               where po.booking_id = b.id and po.status = 'pending' and po.frozen)
    ) order by c.created_at desc)
    from public.claims c
    join public.bookings b on b.id = c.booking_id
   where c.kind = 'dispute' and c.stage_before is not null
     and (p_status is null or p_status = 'all'
          or (p_status = 'open' and c.status in ('open', 'under_review'))
          or c.status = p_status)
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_booking_disputes(text) from public, anon;
grant execute on function public.admin_list_booking_disputes(text) to authenticated;
