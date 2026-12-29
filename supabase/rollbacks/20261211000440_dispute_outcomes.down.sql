-- Rollback of 20261211000440_dispute_outcomes.sql. Decisions already made stay as they are, money included.

drop trigger if exists payouts_refund_gate on public.payouts;
drop trigger if exists claims_set_deadlines on public.claims;
drop trigger if exists case_messages_clock on public.case_messages;
drop function if exists public.admin_stuck_disputes();
drop function if exists public.admin_open_stuck_dispute(uuid, text);
drop function if exists public.admin_reopen_dispute(uuid, text);
drop function if exists public.admin_decide_dispute_proposal(uuid, boolean, text);
drop function if exists public.admin_resolve_dispute(uuid, text, text, integer, timestamptz);
drop function if exists public.dispute_reopen(uuid, text, uuid, uuid);
drop function if exists public.dispute_moved_minor(uuid, text, integer);
drop function if exists public.dispute_apply(uuid, text, integer, timestamptz, text, uuid);

CREATE OR REPLACE FUNCTION public.release_due_payouts()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s public.booking_policy_settings;
  v_p record;
  v_n integer := 0;
  v_vendor_user uuid;
  v_route text := public.payout_default_route();
begin
  perform public.payout_approvals_expire();
  select * into s from public.booking_policy_settings where id = 'default';
  if s.payout_release_mode <> 'automatic' then
    return 0;
  end if;
  for v_p in
    select * from public.payouts
     where status = 'pending' and not frozen and not public.payout_awaits_settlement(payment_id) and failure_reason is null
       and not public.vendor_bank_payouts_paused(vendor_profile_id)
       and eligible_at is not null and eligible_at <= timezone('utc', now())
     order by eligible_at
     for update skip locked
  loop
    begin
    if not public.payout_is_split(v_p.id) then
      if v_route = 'transfer' and not exists (
           select 1 from public.vendor_bank_accounts a
            where a.vendor_profile_id = v_p.vendor_profile_id and a.name_match = 'match'
              and a.confirmed_at is not null and a.transfer_beneficiary_ref is not null) then
        continue;
      end if;
      if v_route = 'manual' and (v_p.transfer_unsure or v_p.provider_transfer_id is not null) then
        continue;
      end if;
      update public.payouts set method = case v_route when 'transfer' then 'transfer' else 'direct_split' end where id = v_p.id;
    end if;
    if not public.payout_fee_apply(v_p.id) then continue; end if;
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
    exception when sqlstate 'AA002' then
      null;
    end;
  end loop;
  return v_n;
end;
$function$;

CREATE OR REPLACE FUNCTION public.payout_fee_apply(p_payout_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p public.payouts;
  c record;
  v_ids uuid[] := '{}';
  v_carried integer := 0;
  v jsonb;
  v_user uuid;
begin
  select * into p from public.payouts where id = p_payout_id for update;
  if p.id is null or p.status <> 'pending' then
    return false;
  end if;
  if public.payout_is_split(p.id) or p.fee_snapshot is null then
    return true;
  end if;
  for c in
    select q.id, q.amount_minor from public.payouts q
     where q.vendor_profile_id = p.vendor_profile_id and q.id <> p.id and not public.payout_is_split(q.id)
       and q.status = 'pending' and not q.frozen and q.below_minimum_at is not null
       and q.eligible_at is not null and q.eligible_at <= timezone('utc', now())
       and not public.payout_awaits_settlement(q.payment_id)
       and not exists (select 1 from public.bookings b where b.id = q.booking_id and b.current_stage = 'disputed')
     for update of q
  loop
    v_ids := v_ids || c.id;
    v_carried := v_carried + c.amount_minor;
  end loop;
  v := public.payout_fee_for(p.fee_snapshot, (p.amount_minor + v_carried)::bigint);
  if (v->>'held')::boolean then
    if p.below_minimum_at is null then
      update public.payouts set below_minimum_at = timezone('utc', now()) where id = p.id;
      select vp.user_id into v_user from public.vendor_profiles vp where vp.id = p.vendor_profile_id;
      if v_user is not null then
        perform public.notify(v_user::text, 'vendor', 'payout.below_minimum',
          jsonb_build_object('amount', public.format_naira_minor(p.amount_minor), 'amount_minor', p.amount_minor),
          null, 'payout_below_min:' || p.id::text, p.id::text, null);
      end if;
    end if;
    return false;
  end if;
  update public.payouts
     set status = 'processing', carried_by = p.id, released_at = timezone('utc', now()), release_note = 'carried'
   where id = any(v_ids);
  update public.payouts
     set carried_in_minor = v_carried,
         payout_fee_minor = (v->>'deducted_fee_minor')::integer,
         stamp_duty_minor = (v->>'deducted_stamp_minor')::integer,
         payout_fee_cost_minor = (v->>'fee_minor')::integer,
         stamp_duty_cost_minor = (v->>'stamp_duty_minor')::integer,
         below_minimum_at = null
   where id = p.id;
  return true;
end;
$function$;

CREATE OR REPLACE FUNCTION public.booking_dispute_base(p_booking_id uuid, p_state_version integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid     uuid := auth.uid();
  v_booking public.bookings;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if v_booking.buyer_user_id is distinct from v_uid
     and not public.is_admin()
     and not exists (
       select 1 from public.vendor_profiles vp
       where vp.id = v_booking.vendor_profile_id and vp.user_id = v_uid
     ) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  -- Can dispute from any non-terminal stage
  if v_booking.current_stage in ('done','cancelled','expired') then
    raise exception 'terminal_stage' using errcode = '22023';
  end if;

  return public.booking_advance_stage(
    p_booking_id, 'disputed',
    case when public.is_admin() then 'admin'
         when v_booking.buyer_user_id = v_uid then 'buyer'
         else 'vendor' end,
    p_state_version,
    'booking_disputed',
    null,
    jsonb_build_object('reason', coalesce(p_reason, '')),
    'dispute:' || p_booking_id::text
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.support_case_reply(p_kind text, p_id uuid, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid    uuid := auth.uid();
  v_body   text := btrim(coalesce(p_body, ''));
  v_party  text;
  v_admin  boolean;
  c        public.claims;
  t        public.support_tickets;
  v_vendor uuid;
  v_msg    uuid;
begin
  if p_kind not in ('claim', 'ticket') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  if char_length(v_body) < 2 or char_length(v_body) > 2000 then
    raise exception 'message_length' using errcode = '22023';
  end if;
  v_party := public.case_party(p_kind, p_id);
  v_admin := v_party is null and public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']);
  if v_party is null and not v_admin then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  if p_kind = 'claim' then
    select * into c from public.claims where id = p_id for update;
    if c.id is null then
      raise exception 'case_not_found' using errcode = 'P0002';
    end if;
    if not v_admin and c.status not in ('open', 'under_review') then
      raise exception 'case_closed' using errcode = '22023';
    end if;
  else
    select * into t from public.support_tickets where id = p_id for update;
    if t.id is null then
      raise exception 'case_not_found' using errcode = 'P0002';
    end if;
    if not v_admin and t.status = 'closed' then
      raise exception 'case_closed' using errcode = '22023';
    end if;
  end if;

  if not v_admin and (select count(*) from public.case_messages m
                       where m.author_user_id = v_uid and m.created_at > timezone('utc', now()) - interval '1 hour') >= public.usage_setting('support_replies_per_hour', 20) then
    raise exception 'too_many_cases' using errcode = '22023';
  end if;

  insert into public.case_messages (claim_id, ticket_id, author_user_id, author_role, body)
  values (c.id, t.id, v_uid, case when v_admin then 'admin' else v_party end, v_body)
  returning id into v_msg;

  if p_kind = 'claim' then
    update public.claims
       set status = case when v_admin and status = 'open' then 'under_review' else status end,
           updated_at = timezone('utc', now())
     where id = c.id;
    select vp.user_id into v_vendor from public.vendor_profiles vp where vp.id = c.vendor_profile_id;
    if v_party is distinct from 'buyer' and (c.booking_id is not null or c.opened_by_role is distinct from 'vendor') then
      perform public.case_notify(c.buyer_user_id, 'buyer', c.id, v_msg::text || ':buyer');
    end if;
    if v_party is distinct from 'vendor' and (c.booking_id is not null or c.opened_by_role = 'vendor') then
      perform public.case_notify(v_vendor, 'vendor', c.id, v_msg::text || ':vendor');
    end if;
  else
    update public.support_tickets
       set status = case when v_admin and status = 'open' then 'in_progress'
                         when not v_admin and status = 'resolved' then 'open'
                         else status end,
           updated_at = timezone('utc', now())
     where id = t.id;
    if v_admin then
      perform public.case_notify(t.user_id, t.mode, t.id, v_msg::text);
    end if;
  end if;

  if not v_admin then
    perform public.case_notify_staff(p_id, 'A new reply on a case', v_msg::text);
  end if;
  return jsonb_build_object('ok', true, 'message_id', v_msg);
end;
$function$;

CREATE OR REPLACE FUNCTION public.support_start_photo(p_kind text, p_id uuid, p_content_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid  uuid := auth.uid();
  v_ext  text := case p_content_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/webp' then 'webp' end;
  v_id   uuid := gen_random_uuid();
  v_path text;
begin
  if p_kind not in ('claim', 'ticket') or public.case_party(p_kind, p_id) is null then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_ext is null then
    raise exception 'photo_type' using errcode = '22023';
  end if;
  if (p_kind = 'claim' and not exists (select 1 from public.claims where id = p_id and status in ('open', 'under_review')))
     or (p_kind = 'ticket' and not exists (select 1 from public.support_tickets where id = p_id and status <> 'closed')) then
    raise exception 'case_closed' using errcode = '22023';
  end if;
  if (select count(*) from public.case_attachments a
       where a.uploader_user_id = v_uid and a.status <> 'pending'
         and ((p_kind = 'claim' and a.claim_id = p_id) or (p_kind = 'ticket' and a.ticket_id = p_id))) >= 5 then
    raise exception 'photo_limit' using errcode = '22023';
  end if;
  v_path := p_kind || '/' || p_id::text || '/' || v_id::text || '.' || v_ext;
  insert into public.case_attachments (id, claim_id, ticket_id, uploader_user_id, storage_path)
  values (v_id, case when p_kind = 'claim' then p_id end, case when p_kind = 'ticket' then p_id end, v_uid, v_path);
  return jsonb_build_object('ok', true, 'photo_id', v_id, 'path', v_path);
end;
$function$;

CREATE OR REPLACE FUNCTION public.process_booking_timers()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.process_booking_timers_pre42();
  perform public.process_visit_photo_timers();
end;
$function$;

CREATE OR REPLACE FUNCTION public.requests_lifecycle_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_target public.request_lifecycle;
begin
  if tg_op = 'INSERT' then
    if new.lifecycle is null then
      new.lifecycle := 'SUBMITTED';
    end if;
    return new;
  end if;

  if new.lifecycle is distinct from old.lifecycle then
    if not exists (
      select 1 from public.request_lifecycle_transitions t
       where t.from_state = old.lifecycle and t.to_state = new.lifecycle
    ) then
      raise exception 'invalid_transition: % to %', old.lifecycle, new.lifecycle using errcode = '22023';
    end if;
  elsif new.status is distinct from old.status and new.status in ('cancelled', 'closed') then
    -- A cancel or close moves the lifecycle too, when the rules allow that move from here.
    v_target := case when new.status = 'cancelled' then 'CANCELLED' else 'CLOSED' end;
    if exists (
      select 1 from public.request_lifecycle_transitions t
       where t.from_state = old.lifecycle and t.to_state = v_target
    ) then
      new.lifecycle := v_target;
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.buyer_list_requests()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(e || jsonb_build_object('under_review', public.request_has_open_dispute((e->>'id')::uuid))
                            order by o), '[]'::jsonb)
    from jsonb_array_elements(public.buyer_list_requests_base()) with ordinality as t(e, o);
$function$;

CREATE OR REPLACE FUNCTION public.buyer_get_request(p_request_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when v is null then null
              else v || jsonb_build_object('under_review', public.request_has_open_dispute(p_request_id)) end
    from (select public.buyer_get_request_base(p_request_id) as v) x;
$function$;

CREATE OR REPLACE FUNCTION public.admin_resolve_booking_dispute(p_claim_id uuid, p_decision text, p_amount_minor integer DEFAULT NULL::integer, p_reason text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.admin_resolve_claim(p_claim_id uuid, p_outcome text, p_note text DEFAULT ''::text, p_amount_minor integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c public.claims;
  v jsonb;
begin
  select * into c from public.claims where id = p_claim_id;
  if c.stage_before is not null and c.status in ('open', 'under_review')
     and exists (select 1 from public.bookings b where b.id = c.booking_id and b.current_stage = 'disputed') then
    raise exception 'use_booking_issues' using errcode = '22023';
  end if;
  v := public.admin_resolve_claim_pre48(p_claim_id, p_outcome, p_note, p_amount_minor); -- checks the role
  -- The buyer never saw a vendor's case that has no booking, so is not told about it.
  if c.booking_id is null and c.opened_by_role = 'vendor' then
    delete from public.notifications
     where user_id = c.buyer_user_id::text and data->>'claim_id' = c.id::text;
  end if;
  return v;
end;
$function$;

CREATE OR REPLACE FUNCTION public.booking_request_appeal(p_booking_id uuid, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid    uuid := auth.uid();
  b        public.bookings;
  v_role   text;
  v_decided timestamptz;
  v_start  timestamptz;
  v_id     uuid;
begin
  select * into b from public.bookings where id = p_booking_id;
  v_role := case when found and b.buyer_user_id = v_uid then 'buyer'
                 when found and b.vendor_user_id = v_uid then 'vendor' end;
  if v_role is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_note, ''))) < 10 then
    raise exception 'note_required' using errcode = '22023';
  end if;
  v_decided := public.booking_decided_at(p_booking_id);
  v_start := coalesce(v_decided, (public.booking_close_info(p_booking_id)->>'closed_at')::timestamptz);
  if v_start is null or v_start + interval '7 days' <= timezone('utc', now()) then
    raise exception 'appeal_closed' using errcode = '22023';
  end if;
  if exists (select 1 from public.visit_cases vc where vc.booking_id = p_booking_id and vc.status = 'open')
     or exists (select 1 from public.claims c where c.booking_id = p_booking_id and c.kind = 'dispute' and c.status in ('open', 'under_review')) then
    raise exception 'appeal_closed' using errcode = '22023';
  end if;
  if exists (select 1 from public.booking_appeals a where a.booking_id = p_booking_id) then
    raise exception 'already_appealed' using errcode = '22023';
  end if;
  insert into public.booking_appeals (booking_id, appealed_by, by_role, note)
  values (p_booking_id, v_uid, v_role, left(btrim(p_note), 1000))
  returning id into v_id;
  perform public.notify_admins(
    'system', 'An appeal or review request was sent on a closed booking',
    'A ' || v_role || case when v_decided is null then ' asked for a review of a closed booking.' else ' appealed an admin decision.' end || ' Review it in Disputes.',
    'booking', b.id::text, '/admin/disputes/', 'appeal_open:' || v_id::text, 'all', null, 'admin_operations');
  return jsonb_build_object('ok', true, 'appeal_id', v_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.booking_closure_summary_4a(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid    uuid := auth.uid();
  b        public.bookings;
  v_role   text;
  v_info   jsonb;
  v_paid   integer;
  v_ref    integer;
  v_inflight boolean;
  v_review boolean;
  v_money  text;
  v_decided timestamptz;
  v_start  timestamptz;
  v_appeal public.booking_appeals;
  v_rule   text;
  v_state  public.booking_closure_state;
  v_out    jsonb;
  v_receipts jsonb;
  v_net    integer;
  v_owed   integer;
  v_frozen boolean;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking_id;
  if not found then raise exception 'not_authorised' using errcode = '42501'; end if;
  v_role := case when b.buyer_user_id = v_uid then 'buyer'
                 when b.vendor_user_id = v_uid then 'vendor' end;
  if v_role is null then raise exception 'not_authorised' using errcode = '42501'; end if;

  v_info := public.booking_close_info(p_booking_id);
  if not coalesce((v_info->>'closed')::boolean, false) then
    return jsonb_build_object('closed', false, 'role', v_role);
  end if;

  v_review := exists (select 1 from public.visit_cases vc where vc.booking_id = b.id and vc.status = 'open')
           or exists (select 1 from public.claims c
                       where c.booking_id = b.id and c.kind = 'dispute' and c.status in ('open', 'under_review'));
  v_decided := public.booking_decided_at(p_booking_id);
  v_start := coalesce(v_decided, (v_info->>'closed_at')::timestamptz);
  select * into v_appeal from public.booking_appeals where booking_id = b.id;
  v_rule := public.booking_chat_rule(p_booking_id, v_role);
  select * into v_state from public.booking_closure_state where booking_id = b.id;

  v_out := jsonb_build_object(
    'closed', true, 'role', v_role,
    'stage', b.current_stage,
    'closed_at', v_info->'closed_at',
    'cancelled_by', v_info->>'side',
    'reason', v_info->>'reason',
    'under_review', v_review,
    'decided_at', v_decided,
    'appeal', jsonb_build_object(
      'sent', v_appeal.id is not null,
      'open', coalesce(v_appeal.status = 'open', false),
      'kind', case when v_decided is null then 'review' else 'appeal' end,
      'available', v_appeal.id is null and not v_review
                   and v_start + interval '7 days' > timezone('utc', now()),
      'until', v_start + interval '7 days'),
    'chat', jsonb_build_object(
      'rule', v_rule,
      'can_propose', v_role = 'vendor' and v_rule = 'templated' and (v_info->>'side') = 'buyer'
                     and v_state.proposal_sent_at is null,
      'proposal_sent', v_state.proposal_sent_at is not null,
      'can_opt_in', v_role = 'buyer' and (v_info->>'side') = 'vendor' and v_rule = 'open',
      'opted_in', coalesce(v_state.chat_free, false)));

  if v_role = 'buyer' then
    select coalesce(sum(p.amount_minor), 0)::integer into v_paid
      from public.payments p
     where p.status in ('paid', 'partially_refunded', 'refunded')
       and (p.booking_id = b.id or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id));
    select coalesce(sum(r.amount_minor) filter (where r.status = 'succeeded'), 0)::integer,
           coalesce(bool_or(r.status in ('pending', 'processing')), false)
      into v_ref, v_inflight
      from public.refunds r join public.payments p on p.id = r.payment_id
     where (p.booking_id = b.id or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id));
    v_money := case
      when v_paid = 0 then 'no_payment'
      when v_review then 'under_review'
      when v_inflight then 'refund_on_its_way'
      when v_ref >= v_paid then 'refunded_full'
      when v_ref > 0 then 'refunded_part'
      else 'no_refund_due' end;
    select coalesce(jsonb_agg(jsonb_build_object(
             'payment_id', p.id,
             'receipt_number', p.receipt_number,
             'label', case p.purpose when 'inspection_fee' then 'Inspection fee'
                                     when 'inspection_balance' then 'Job balance'
                                     when 'job_balance' then 'Job balance'
                                     when 'change_order' then 'Extra work'
                                     else 'Payment' end,
             'amount_minor', p.amount_minor,
             'credit_notes', coalesce((select jsonb_agg(jsonb_build_object(
                                 'number', r.credit_note_number, 'amount_minor', r.amount_minor))
                                from public.refunds r
                               where r.payment_id = p.id and r.status = 'succeeded'
                                 and r.credit_note_number is not null), '[]'::jsonb))
             order by p.created_at), '[]'::jsonb)
      into v_receipts
      from public.payments p
     where p.status in ('paid', 'partially_refunded', 'refunded')
       and (p.booking_id = b.id or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id));
    return v_out || jsonb_build_object('money', jsonb_build_object(
      'state', v_money, 'paid_minor', v_paid, 'refunded_minor', v_ref), 'receipts', v_receipts);
  end if;

  -- The vendor sees only their own figure.
  select coalesce(sum(po.amount_minor) filter (where po.status = 'paid'), 0)::integer,
         coalesce(sum(po.amount_minor) filter (where po.status in ('pending', 'processing')), 0)::integer,
         coalesce(bool_or(po.frozen) filter (where po.status in ('pending', 'processing')), false)
    into v_net, v_owed, v_frozen
    from public.payouts po where po.booking_id = b.id;
  v_money := case
    when v_net > 0 then 'paid'
    when v_review or v_frozen then 'frozen'
    when v_owed > 0 then 'waiting'
    else 'nothing_owed' end;
  return v_out || jsonb_build_object('money', jsonb_build_object(
    'state', v_money, 'net_minor', case when v_net > 0 then v_net else v_owed end));
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_close_booking_appeal(p_appeal_id uuid, p_outcome text, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  a     public.booking_appeals;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_outcome not in ('changed', 'unchanged') then
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_note, ''))) < 10 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into a from public.booking_appeals where id = p_appeal_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if a.status = 'closed' then return jsonb_build_object('ok', true, 'idempotent', true); end if;
  update public.booking_appeals
     set status = 'closed', outcome = p_outcome, decision_note = left(btrim(p_note), 500),
         decided_by = v_uid, decided_at = timezone('utc', now())
   where id = a.id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (v_uid::text, 'booking_appeal_closed', 'booking_appeals', a.id,
          jsonb_build_object('booking_id', a.booking_id, 'outcome', p_outcome, 'note', left(btrim(p_note), 500)));
  perform public.notify(a.appealed_by::text, a.by_role, 'booking_appeal_decided',
    jsonb_build_object('booking_id', a.booking_id), null, 'appeal_decided:' || a.id::text, a.booking_id::text, null);
  return jsonb_build_object('ok', true, 'outcome', p_outcome);
end;
$function$;

CREATE OR REPLACE FUNCTION public.case_json_base(p_kind text, p_id uuid, p_viewer text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with x as (
    select 'claim'::text as kind, c.id, c.status, c.subject, c.summary as message, c.request_id, c.booking_id,
           c.opened_by_role as opened_by, c.resolution_note, c.decision, c.created_at, null::text as category,
           c.stage_before is not null as booking_issue, c.buyer_user_id as owner_id, c.vendor_profile_id
      from public.claims c where p_kind = 'claim' and c.id = p_id
    union all
    select 'ticket', t.id, t.status, t.subject, t.message, t.request_id, null, t.mode, null, null, t.created_at,
           t.category, false, t.user_id, null
      from public.support_tickets t where p_kind = 'ticket' and t.id = p_id
  )
  select jsonb_build_object(
    'kind', x.kind, 'id', x.id, 'status', x.status, 'subject', x.subject, 'message', x.message,
    'category', x.category, 'request_id', coalesce(x.request_id, m.request_id), 'booking_id', x.booking_id,
    'opened_by', coalesce(x.opened_by, 'buyer'), 'booking_issue', x.booking_issue,
    'resolution_note', x.resolution_note, 'decision', x.decision, 'created_at', x.created_at,
    'job_title', coalesce(nullif(btrim(r.need_payload->>'summary'), ''), nullif(btrim(r.need_payload->>'title'), ''), cat.name, r.category_slug),
    'job_ref', case when p_viewer = 'vendor' then coalesce(
                 (select l.public_ref from public.vendor_leads l join public.vendor_profiles vp on vp.id = l.vendor_profile_id
                   where l.request_id = r.id and vp.user_id = auth.uid() limit 1), r.request_ref)
               else r.request_ref end,
    'messages', coalesce((select jsonb_agg(jsonb_build_object(
                     'id', msg.id, 'role', msg.author_role, 'mine', msg.author_user_id = auth.uid(),
                     'body', msg.body, 'created_at', msg.created_at) order by msg.created_at, msg.id)
                   from public.case_messages msg
                  where (x.kind = 'claim' and msg.claim_id = x.id) or (x.kind = 'ticket' and msg.ticket_id = x.id)), '[]'::jsonb),
    'photos', coalesce((select jsonb_agg(jsonb_build_object(
                     'id', a.id, 'path', a.storage_path, 'status', a.status,
                     'mine', a.uploader_user_id = auth.uid()) order by a.created_at, a.id)
                   from public.case_attachments a
                  where ((x.kind = 'claim' and a.claim_id = x.id) or (x.kind = 'ticket' and a.ticket_id = x.id))
                    and a.status <> 'pending'
                    and (p_viewer = 'admin' or a.uploader_user_id = auth.uid())), '[]'::jsonb))
  from x
  left join public.bookings b on b.id = x.booking_id
  left join public.missions m on m.id = b.mission_id
  left join public.requests r on r.id = coalesce(x.request_id, m.request_id)
  left join public.categories cat on cat.slug = r.category_slug;
$function$;

CREATE OR REPLACE FUNCTION public.case_json(p_kind text, p_id uuid, p_viewer text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select v || jsonb_build_object(
    'payout_frozen', coalesce((v->>'booking_id') is not null and exists (
      select 1 from public.payouts po
       where po.booking_id = (v->>'booking_id')::uuid and po.status = 'pending' and po.frozen)
      and (v->>'status') in ('open', 'under_review'), false),
    'messages', coalesce((
      select jsonb_agg(m.e || jsonb_build_object('avatar_url', av.url) order by m.ord)
        from jsonb_array_elements(v->'messages') with ordinality as m(e, ord)
        left join lateral (
          select case cm.author_role
                   when 'admin' then (select p.staff_avatar_url from public.profiles p where p.id = cm.author_user_id)
                   else (select a.approved_url from public.profile_avatars a
                          where a.user_id = cm.author_user_id and a.mode = cm.author_role
                            and a.status = 'approved' and a.approved_url is not null
                          order by a.created_at desc limit 1)
                 end as url
            from public.case_messages cm where cm.id = (m.e->>'id')::uuid
        ) av on true), '[]'::jsonb))
  from (select public.case_json_base(p_kind, p_id, p_viewer) as v) x;
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_booking_disputes_unrecorded(p_status text DEFAULT 'open'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

drop function if exists public.dispute_case_extra(text, uuid, text);
drop function if exists public.request_dispute_result(uuid);
drop function if exists public.dispute_move(uuid, text, text, jsonb, text);
drop function if exists public.dispute_words(uuid, text);
drop function if exists public.dispute_money(uuid);
drop function if exists public.dispute_run_timers(timestamptz);
drop function if exists public.case_messages_clock();
drop function if exists public.claims_set_deadlines();
drop function if exists public.payouts_wait_for_refund();
drop function if exists public.payout_refund_open(uuid);

update public.notification_templates set body_tmpl = 'We reviewed the issue reported on this booking and made a decision. Open the booking to see it.' where event_key = 'booking_dispute_resolved';
delete from public.push_event_allowlist where key = 'vendor_dispute_update' or (event_type = 'booking_dispute_reopened' and mode = 'buyer');
delete from public.notification_templates where event_key = 'booking_dispute_reopened';

drop table if exists public.dispute_proposals;
drop index if exists public.claims_open_deadlines_idx;
alter table public.claims
  drop column if exists respond_by, drop column if exists responded_at, drop column if exists respond_late_at,
  drop column if exists first_reply_by, drop column if exists first_reply_at, drop column if exists first_reply_late_at,
  drop column if exists evidence_until, drop column if exists escalate_by, drop column if exists escalated_at,
  drop column if exists redo_at, drop column if exists reopened_count, drop column if exists not_by;
alter table public.claims drop constraint if exists claims_decision_check;
-- Not checked against old rows: a split, a redo or a close made meanwhile keeps its name.
alter table public.claims add constraint claims_decision_check
  check (decision is null or decision in ('refund_full', 'refund_partial', 'release_to_vendor')) not valid;

drop index if exists public.booking_appeals_side_uidx;
do $$
begin
  -- If both sides of a booking appealed, both appeals are kept and the older rule cannot come back.
  if not exists (select 1 from public.booking_appeals group by booking_id having count(*) > 1) then
    alter table public.booking_appeals add constraint booking_appeals_booking_id_key unique (booking_id);
  end if;
end $$;

delete from public.price_settings where grp = 'disputes';
