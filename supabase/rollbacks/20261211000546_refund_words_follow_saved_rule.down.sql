-- Undoes 20261211000546_refund_words_follow_saved_rule.sql.
-- The saved rule stays on the payments (processing_snapshot.fee_back). Nothing older reads it, and running 546 again keeps it.

CREATE OR REPLACE FUNCTION public.add_processing_fee_refund(p_payment_id uuid, p_price_refund_minor integer, p_reason_code text, p_by uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p public.payments;
  v_done integer;
  v_amount integer;
  v_id uuid;
begin
  select * into p from public.payments where id = p_payment_id;
  if p.id is null or p.processing_fee_minor <= 0 then
    return null;
  end if;
  select coalesce(sum(amount_minor), 0)::integer into v_done from public.refunds
   where payment_id = p.id and covers = 'processing_fee' and status in ('pending', 'processing', 'succeeded');
  v_amount := least(p.processing_fee_minor - v_done,
    floor(p.processing_fee_minor::numeric * p_price_refund_minor / greatest(p.amount_minor, 1) + 0.5)::integer);
  if v_amount <= 0 then
    return null;
  end if;
  insert into public.refunds (payment_id, amount_minor, kind, status, reason, reason_code, created_by, covers)
  values (p.id, v_amount, 'partial', 'processing', 'Payment processing fee', p_reason_code, p_by, 'processing_fee')
  returning id into v_id;
  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.add_two_part_fee_refund(p_refund_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r public.refunds; p public.payments; v_plan jsonb; v_fee integer; v_vat integer; v_price integer; v_kept integer; v_back integer;
  v_fee_done integer; v_vat_done integer; v_vat_now integer; v_now integer;
begin
  select * into r from public.refunds where id = p_refund_id;
  select * into p from public.payments where id = r.payment_id;
  if p.id is null or public.two_part_fee_total(p) <= 0 or r.covers <> 'price' or r.status = 'failed' then return 0; end if;
  if exists (select 1 from public.payouts where payment_id = p.id and stage_trigger = 'done' and status in ('processing', 'paid')) then return 0; end if;
  v_plan := p.breakdown_snapshot->'payout_plan';
  v_fee := p.staged_payment_fee_minor;
  v_vat := p.staged_fee_vat_minor;
  v_price := p.amount_minor - v_fee - v_vat;
  v_kept := round(v_price::numeric * (v_plan->>'later_minor')::integer / (v_plan->>'job_minor')::integer)::integer;
  if coalesce(v_kept, 0) <= 0 then return 0; end if;
  select least(coalesce(sum(amount_minor), 0), v_kept)::integer into v_back from public.refunds
   where payment_id = p.id and covers = 'price' and status in ('pending', 'processing', 'succeeded');
  -- The kept-back part is refunded to within a kobo or two of rounding: that is all of it.
  if v_back >= v_kept - 2 then v_back := v_kept; end if;
  select coalesce(sum(amount_minor), 0)::integer, coalesce(sum(vat_refund_minor), 0)::integer into v_fee_done, v_vat_done from public.refunds
   where payment_id = p.id and covers = 'two_part_fee' and status in ('pending', 'processing', 'succeeded');
  v_vat_now := greatest(round(v_vat::numeric * v_back / v_kept)::integer - v_vat_done, 0);
  v_now := greatest(round(v_fee::numeric * v_back / v_kept)::integer - (v_fee_done - v_vat_done), 0) + v_vat_now;
  if v_now <= 0 then return 0; end if;
  insert into public.refunds (payment_id, claim_id, amount_minor, kind, status, reason, reason_code, created_by, covers, vat_refund_minor, net_refund_minor)
  values (p.id, r.claim_id, v_now, 'partial', 'processing', 'Two-part payment fee', r.reason_code, r.created_by, 'two_part_fee', v_vat_now, v_now - v_vat_now);
  return v_now;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_inspection_reviews_pre39()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
        'id', q.id, 'payment_id', q.payment_id, 'booking_id', q.booking_id, 'amount_minor', q.amount_minor, 'reason_code', q.reason_code,
        'requested_at', q.requested_at, 'due_at', q.due_at,
        'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
        'checked_in_at', b.arrived_at, 'code_confirmed', coalesce(b.arrival_proof = 'code', false),
        'flags', to_jsonb(public.inspection_flags(q.booking_id))) order by q.due_at)
      from public.refund_requests q
      left join public.bookings b on b.id = q.booking_id
      left join public.vendor_profiles vp on vp.id = b.vendor_profile_id
     where q.status = 'pending'), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_refund_queue()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s public.refund_send_settings;
  v_open jsonb;
  v_sent jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into s from public.refund_send_settings where id = 'default';
  select coalesce(jsonb_agg(row_to_json(q)::jsonb order by q.approved_at), '[]'::jsonb) into v_open from (
    select p.id as payment_id, coalesce(p.receipt_number, p.pay_number) as payment_ref, p.provider,
           sum(r.amount_minor)::integer as amount_minor,
           coalesce(sum(r.amount_minor) filter (where r.covers = 'processing_fee'), 0)::integer as fee_minor,
           coalesce(sum(r.amount_minor) filter (where r.covers = 'two_part_fee'), 0)::integer as two_part_minor,
           min(r.created_at) as approved_at,
           case when a.id is null then 'approved' else 'sending' end as state,
           a.id as attempt_id, a.created_at as sending_since, a.provider_status, a.checked_at, a.last_error,
           min(r.created_at) < timezone('utc', now()) - make_interval(hours => public.usage_setting('refund_stale_hours', 24)) as stale,
           (a.not_found_at is not null and a.provider_refund_id is null
             and a.created_at <= timezone('utc', now()) - make_interval(mins => s.check_after_minutes)) as can_release,
           (select f.reason from public.refund_attempts f where f.payment_id = p.id and f.state = 'failed'
             order by f.created_at desc limit 1) as last_failure
      from public.refunds r
      join public.payments p on p.id = r.payment_id
      left join public.refund_attempts a on a.payment_id = p.id and a.state = 'sending'
     where r.status = 'processing'
     group by p.id, a.id
  ) q;
  select coalesce(jsonb_agg(row_to_json(q)::jsonb order by q.finished_at desc), '[]'::jsonb) into v_sent from (
    select t.id as attempt_id, coalesce(p.receipt_number, p.pay_number) as payment_ref, t.method, t.amount_minor,
           t.processing_fee_minor as fee_minor, t.provider_fee_kept_minor, t.manual_reference, t.finished_at
      from public.refund_attempts t join public.payments p on p.id = t.payment_id
     where t.state = 'sent' order by t.finished_at desc limit 20
  ) q;
  return jsonb_build_object(
    'include_processing_fee', s.include_processing_fee, 'check_after_minutes', s.check_after_minutes, 'stale_hours', public.usage_setting('refund_stale_hours', 24),
    'count', jsonb_array_length(v_open), 'oldest_approved_at', v_open->0->>'approved_at', 'open', v_open, 'sent', v_sent);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_resolve_visit_case_pre37(p_case_id uuid, p_outcome text, p_amount_minor integer DEFAULT NULL::integer, p_reason text DEFAULT ''::text, p_add_strike boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    perform public.ops_alert('admin_resolve_visit_case_pre37', sqlstate); -- A notification problem never undoes the decision.
  end;

  return jsonb_build_object('ok', true, 'case_id', c.id, 'outcome', p_outcome, 'refunded_minor', v_refunded);
end;
$function$;

CREATE OR REPLACE FUNCTION public.booking_closure_summary(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v jsonb := public.booking_closure_summary_pre283(p_booking_id);
  v_receipts jsonb;
  v_fees bigint;
begin
  if v->>'role' is distinct from 'buyer' or jsonb_typeof(v->'receipts') is distinct from 'array' then
    return v;
  end if;
  select coalesce(jsonb_agg(x.v || case when f.j is null then '{}'::jsonb else
           jsonb_build_object('amount_minor', f.j->'total_minor', 'processing_fee_minor', f.j->'fee_minor') end order by x.n), '[]'::jsonb),
         coalesce(sum((f.j->>'fee_minor')::bigint), 0)
    into v_receipts, v_fees
    from jsonb_array_elements(v->'receipts') with ordinality as x(v, n)
    cross join lateral (select public.payment_paid_figures((x.v->>'payment_id')::uuid) as j) f;
  v := jsonb_set(v, '{receipts}', v_receipts);
  if coalesce((v->'money'->>'paid_minor')::bigint, 0) > 0 then
    v := jsonb_set(v, '{money,paid_minor}', to_jsonb((v->'money'->>'paid_minor')::bigint + v_fees));
  end if;
  return v;
end;
$function$;

CREATE OR REPLACE FUNCTION public.booking_refund_fee(p_booking_id uuid, p_reason text, p_note text, p_late_share boolean DEFAULT false)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b public.bookings;
  s public.booking_policy_settings;
  v_pay record;
  v_total integer := 0;
  v_amt   integer;
begin
  select * into b from public.bookings where id = p_booking_id;
  select * into s from public.booking_policy_settings where id = 'default';
  -- These refunds follow the booking rules, so they run as the system, not as an admin.
  perform set_config('askalert.system_refund', '1', true);
  for v_pay in
    select p.* from public.payments p
     where p.purpose = 'inspection_fee' and p.status in ('paid', 'partially_refunded')
       and (p.booking_id = p_booking_id
            or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id))
  loop
    if p_late_share then
      -- A late cancellation: the fee less AskAlert's commission, at the share the admin set.
      v_amt := floor(greatest(v_pay.amount_minor - coalesce(v_pay.commission_minor, 0), 0)::numeric
                     * s.late_cancel_refund_pct / 100 + 0.5)::integer;
      if v_amt <= 0 then continue; end if;
      perform public.refund_booking_payment(v_pay.id, p_reason, p_note, v_amt);
      v_total := v_total + v_amt;
    else
      perform public.refund_booking_payment(v_pay.id, p_reason, p_note, null);
      v_total := v_total + v_pay.amount_minor;
    end if;
  end loop;
  perform set_config('askalert.system_refund', '0', true);
  return v_total;
end;
$function$;

CREATE OR REPLACE FUNCTION public.buyer_payment_check(p_quote_id uuid DEFAULT NULL::uuid, p_booking_id uuid DEFAULT NULL::uuid, p_start_pct integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid(); q public.quotes; b public.bookings; v_price integer; v_purpose text; v_quote jsonb;
  r public.rate_settings; v_split jsonb; v_total integer; v_snap jsonb; v_two boolean; v_plan jsonb; v_fee integer := 0;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_booking_id is not null then
    select * into b from public.bookings where id = p_booking_id and buyer_user_id = v_uid;
    if b.id is null then raise exception 'not_authorised' using errcode = '42501'; end if;
    v_purpose := case when b.current_stage = 'inspection_fee' then 'inspection_fee' when coalesce(b.credited_fee_minor, 0) > 0 then 'inspection_balance' else 'service_payment' end;
    v_quote := public.booking_payment_quote(b, v_purpose);
    if not coalesce((v_quote->>'ok')::boolean, false) then raise exception 'payment_not_allowed_now' using errcode = '22023'; end if;
    v_price := (v_quote->>'amount_minor')::integer;
  else
    select x.* into q from public.quotes x join public.requests rq on rq.id = x.request_id where x.id = p_quote_id and rq.buyer_user_id = v_uid;
    if q.id is null then raise exception 'not_authorised' using errcode = '42501'; end if;
    v_price := q.amount_minor;
    v_purpose := case when q.kind = 'inspection_offer' then 'inspection_fee' else 'service_payment' end;
  end if;
  select * into r from public.get_active_rate_settings();
  v_two := public.feature_on('staged_payout') and v_purpose <> 'inspection_fee' and public.usage_setting('two_part_max_start', 100) > 0;
  if v_two and coalesce(p_start_pct, 0) > 0 then
    v_plan := public.two_part_plan(v_price, p_start_pct, r);
    v_fee := (v_plan->>'fee_minor')::integer + (v_plan->>'fee_vat_minor')::integer;
  end if;
  v_split := public.split_payment(v_price, v_purpose, public.booking_split_settings(row_to_json(r)::jsonb, b.id), 0, case when v_purpose = 'inspection_balance' then b.job_price_minor end);
  v_total := v_price + case when coalesce((v_split->>'vat_on_top')::boolean, false) then (v_split->>'vat_minor')::integer else 0 end;
  v_snap := public.processing_line(public.processing_snapshot_for(r, v_purpose), v_total + v_fee, 'local');
  return jsonb_build_object('price_minor', v_price, 'vat_minor', v_total - v_price, 'processing_fee_minor', v_snap->'fee_minor', 'total_minor', v_snap->'total_minor',
    'plan', null,
    'split', case when v_two then jsonb_build_object('max_pct', public.usage_setting('two_part_max_start', 100), 'start_pct', coalesce((v_plan->>'start_pct')::integer, 0),
      'fee_minor', coalesce((v_plan->>'fee_minor')::integer, 0), 'fee_vat_minor', coalesce((v_plan->>'fee_vat_minor')::integer, 0)) end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_item_json(p club_products, b club_batches, p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return jsonb_build_object('product_id', p.id, 'batch_id', b.id, 'side', p.side, 'name', p.name, 'description', p.description, 'category', p.category, 'demo', p.demo,
    'unit_label', p.unit_label, 'units_per_carton', p.units_per_carton, 'min_units', p.min_units, 'max_units', public.club_unit_limit(p_user, p.id),
    'details', (p.details || coalesce(b.details, '{}'::jsonb)) - 'expected', 'images', public.club_pictures(p.id, b.id),
    'variants', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'size', v.size, 'colour', v.colour, 'max_per_member', v.max_per_member) order by v.position, v.size, v.colour)
                            from public.club_variants v where v.product_id = p.id and v.active), '[]'::jsonb),
    'wished', exists (select 1 from public.club_wishes where user_id = p_user and product_id = p.id),
    'pickup_info', (select pickup_info from public.club_settings where side = p.side))
    || case when b.id is null then '{}'::jsonb else jsonb_build_object('state', b.state, 'stage', public.club_stage(b.state), 'price', public.club_price_lines(b), 'saving', public.club_saving(b),
      'progress', public.club_progress(b), 'deadline', public.club_deadline(b), 'timeline', public.club_timeline(b), 'delivery_from', b.delivery_from, 'delivery_to', b.delivery_to,
      'mine', (select jsonb_build_object('units', i.units, 'ceiling_minor', i.ceiling_minor) from public.club_interest i where i.batch_id = b.id and i.user_id = p_user and i.status = 'active')) end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_my_orders()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := public.club_caller('import');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'batch_id', o.batch_id, 'product_id', p.id, 'name', p.name, 'units', o.units,
      'option', nullif(concat_ws(', ', nullif(v.size, ''), nullif(v.colour, '')), ''), 'cover', public.club_pictures(p.id, b.id) -> 0,
      'total_minor', o.total_minor, 'status', case when o.status = 'reserved' and o.reserved_until <= timezone('utc', now()) then 'released' else o.status end,
      'payment_id', o.payment_id, 'batch_state', b.state, 'terms_version', o.terms_version, 'timeline', public.club_timeline(b), 'ordered_at', o.created_at) order by o.created_at desc)
    from public.club_orders o join public.club_batches b on b.id = o.batch_id join public.club_products p on p.id = b.product_id left join public.club_variants v on v.id = o.variant_id
   where o.user_id = v_uid), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_queue_refund(p_order uuid, p_reason text, p_amount_minor integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.club_orders;
begin
  select * into o from public.club_orders where id = p_order for update;
  if o.id is null or o.status not in ('paid', 'collected') then
    return;
  end if;
  insert into public.refunds (payment_id, amount_minor, kind, status, reason)
  values (o.payment_id, coalesce(p_amount_minor, o.total_minor), case when coalesce(p_amount_minor, o.total_minor) < o.total_minor then 'partial' else 'full' end, 'processing', left(p_reason, 200));
  if coalesce(p_amount_minor, o.total_minor) >= o.total_minor then
    update public.club_orders set status = 'refund_due' where id = o.id;
  end if;
  perform public.club_tell(o.user_id, 'import', 'Refund started', 'We are returning your payment the way you paid.', 'club.refund:' || o.id::text);
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_refund_settled()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.club_orders;
begin
  if new.status = 'succeeded' and old.status is distinct from 'succeeded' then
    select * into o from public.club_orders where payment_id = new.payment_id;
    if o.id is not null then
      insert into public.club_ledger (batch_id, order_id, refund_id, kind, amount_minor)
      values (o.batch_id, o.id, new.id, 'refund_out', -new.amount_minor) on conflict (refund_id) do nothing;
      update public.club_orders set status = 'refunded' where id = o.id and status = 'refund_due';
      if not exists (select 1 from public.club_orders where batch_id = o.batch_id and status in ('paid', 'refund_due')) then
        if exists (select 1 from public.club_batches where id = o.batch_id and state = 'REFUNDING') then
          perform public.club_set_state(o.batch_id, 'REFUNDED', 'all returned');
        end if;
      end if;
      perform public.club_tell(o.user_id, 'import', 'Refund completed', 'Your payment has been returned.', 'club.refunded:' || new.id::text);
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_status_notice()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; v_name text := (select name from public.club_products where id = new.product_id); v_body text;
begin
  if new.state = old.state then return new; end if;
  if new.state = 'INTEREST' and old.state = 'DRAFT' and not new.hidden then
    for r in select user_id from public.club_watchers union select user_id from public.club_wishes where product_id = new.product_id loop
      perform public.club_tell_batch(r.user_id, new.id, 'A new shipment is open', v_name || ' is open for interest.', 'club.state:' || new.id::text || ':open:' || r.user_id::text);
    end loop;
    return new;
  end if;
  v_body := case new.state when 'LOCKED' then v_name || ' is full. We order it next.' when 'ORDERED' then v_name || ' was ordered from the supplier.' when 'IN_TRANSIT' then v_name || ' is on its way.'
    when 'ARRIVED_HUB' then v_name || ' arrived at the Lagos hub.' when 'READY' then v_name || ' is ready for pickup. Your code is on your order.' when 'COMPLETED' then 'Everyone has collected ' || v_name || '.'
    when 'CANCELLED' then v_name || ' was cancelled. If you paid, your payment is being returned.' end;
  if v_body is null then return new; end if;
  for r in select user_id from public.club_orders where batch_id = new.id and status in ('paid', 'collected', 'refund_due', 'refunded')
           union select user_id from public.club_interest where batch_id = new.id and status = 'active' and new.state = 'CANCELLED' loop
    perform public.club_tell_batch(r.user_id, new.id, case new.state when 'CANCELLED' then 'Shipment cancelled' when 'COMPLETED' then 'Shipment closed' when 'READY' then 'Ready for pickup' else 'Shipment update' end,
      v_body, 'club.state:' || new.id::text || ':' || new.state || ':' || r.user_id::text);
  end loop;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.dispute_money(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with pay as (
    select py.id, py.amount_minor, py.amount_minor - public.two_part_fee_total(py) as price_minor from public.payments py join public.bookings b on b.id = p_booking_id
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
    'left_minor', (select coalesce(sum(price_minor), 0)::integer from pay) - (select coalesce(sum(amount_minor), 0)::integer from ref where status in ('pending', 'processing', 'succeeded')),
    'full_refund_minor', (select coalesce(sum(least(pay.price_minor - coalesce((select sum(r.amount_minor) from public.refunds r
        where r.payment_id = pay.id and r.covers = 'price' and r.status in ('pending', 'processing', 'succeeded')), 0), coalesce(public.staged_refund_cap(pay.id), pay.price_minor))), 0)::integer from pay),
    'payout_waiting_minor', (select coalesce(sum(amount_minor), 0)::integer from po where status = 'pending'),
    'payout_sent_minor', (select coalesce(sum(amount_minor), 0)::integer from po where status in ('processing', 'paid')));
$function$;

CREATE OR REPLACE FUNCTION public.dispute_words(p_claim_id uuid, p_side text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c public.claims; b public.bookings; v_amount text; v_day text; v_buyer boolean := p_side = 'buyer'; v_what text; v_next text;
begin
  select * into c from public.claims where id = p_claim_id;
  if c.id is null or c.decision is null then return null; end if;
  select * into b from public.bookings where id = c.booking_id;
  v_amount := public.format_naira_minor(coalesce(c.decision_amount_minor, 0) + case when v_buyer then coalesce((select sum(f.amount_minor) from public.refunds f join public.payments p on p.id = f.payment_id
    where p.booking_id = c.booking_id and f.covers = 'two_part_fee' and f.reason_code = 'dispute_resolution' and f.status <> 'failed'), 0)::integer else 0 end);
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
$function$;

CREATE OR REPLACE FUNCTION public.fee_shortfall_close(p_payment_id uuid, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p public.payments;
  v_amount integer;
begin
  select * into p from public.payments where id = p_payment_id for update;
  if p.id is null or p.status <> 'fee_shortfall' then
    return jsonb_build_object('ok', false, 'error', 'not_held');
  end if;
  if exists (select 1 from public.payment_fee_events where payment_id = p.id and kind = 'shortfall_cancelled') then
    return jsonb_build_object('ok', true, 'idempotent', true);
  end if;
  v_amount := p.amount_minor + p.processing_fee_minor - coalesce(p.provider_cost_minor, p.processing_fee_minor);
  insert into public.payment_fee_events (payment_id, kind, amount_minor, ref, note)
  values (p.id, 'shortfall_cancelled', greatest(v_amount, 0), p.id::text, left(p_note, 200));
  update public.payments set status = 'cancelled', cancelled_at = timezone('utc', now())
   where parent_payment_id = p.id and purpose = 'fee_topup' and status in ('pending', 'pending_payment', 'processing', 'failed');
  perform public.queue_fee_refund(p.id, v_amount, 'fee_shortfall_cancel', left(p_note, 200));
  return jsonb_build_object('ok', true, 'refund_minor', v_amount);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_booking_plan(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  -- Raises for anyone who is not a party to the booking.
  v_plan jsonb := public.get_booking_plan_pre283(p_booking_id);
  b public.bookings;
  v_out jsonb := '[]'::jsonb;
  e record;
  v_pay uuid;
  f jsonb;
  v_key text;
begin
  -- Only the buyer's own answer carries the fee.
  if v_plan->>'caller_role' is distinct from 'buyer' or jsonb_typeof(v_plan->'timeline') is distinct from 'array' then
    return v_plan;
  end if;
  select * into b from public.bookings where id = p_booking_id;
  for e in select x.v, x.n from jsonb_array_elements(v_plan->'timeline') with ordinality as x(v, n) order by x.n loop
    if e.v->>'event_key' in ('inspection_fee_paid', 'balance_payment_applied', 'service_payment_applied', 'change_paid') then
      select idempotency_key into v_key from public.booking_events where id = (e.v->>'id')::uuid;
      select p.id into v_pay from public.payments p
       where p.id::text = substring(v_key from '([0-9a-f-]{36})$') and p.buyer_user_id = b.buyer_user_id;
      if v_pay is null then
        select p.id into v_pay from public.payments p
         where (p.booking_id = b.id or p.inspection_booking_id = b.inspection_booking_id)
           and p.purpose <> 'fee_topup' and p.amount_minor = (e.v->>'amount_minor')::integer
           and p.status in ('paid', 'partially_refunded', 'refunded')
         order by p.paid_at desc nulls last limit 1;
      end if;
      f := case when v_pay is not null then public.payment_paid_figures(v_pay) end;
      if coalesce((f->>'fee_minor')::integer, 0) > 0 then
        e.v := jsonb_set(e.v, '{meta}', coalesce(e.v->'meta', '{}'::jsonb) || jsonb_build_object(
          'paid_total_minor', f->'total_minor', 'processing_fee_minor', f->'fee_minor'));
      end if;
    end if;
    v_out := v_out || jsonb_build_array(e.v);
  end loop;
  return jsonb_set(v_plan, '{timeline}', v_out);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_payment_fee_hold(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p public.payments;
begin
  select * into p from public.payments where id = p_payment_id;
  if p.id is null or auth.uid() is null or not (p.buyer_user_id is not distinct from auth.uid() or public.is_admin()) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return jsonb_build_object('ok', true, 'difference_payment_id', (
    select t.id from public.payments t where t.parent_payment_id = p.id and t.purpose = 'fee_topup'
       and t.status in ('pending', 'pending_payment', 'processing', 'failed') limit 1));
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_payment_invoice(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  -- Raises for anyone who may not see this invoice.
  v jsonb := public.get_payment_invoice_pre283(p_payment_id);
  p public.payments;
  f jsonb;
begin
  select * into p from public.payments where id = p_payment_id;
  v := v || jsonb_build_object('side', public.payment_side(p.id)) || public.plan_refund_note(p.id) || public.club_dollar_note(p.id) || public.late_payment_note(p.id);
  if p.status in ('paid', 'partially_refunded', 'refunded')
     and (p.buyer_user_id = auth.uid() or public.is_admin() or public.is_service_role()) then
    f := public.payment_paid_figures(p.id);
    v := v || jsonb_build_object('processing_fee_minor', f->'fee_minor', 'paid_total_minor', f->'total_minor');
  end if;
  return v;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_payment_processing(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  p public.payments;
  v_open boolean;
begin
  select * into p from public.payments where id = p_payment_id;
  -- A missing id and somebody else's id get the same answer.
  if p.id is null or not (coalesce(auth.role(), '') = 'service_role'
       or (v_uid is not null and (p.buyer_user_id is not distinct from v_uid or public.is_admin()))) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_open := p.status in ('pending', 'pending_payment', 'processing', 'failed');
  return jsonb_build_object(
    'ok', true,
    'status', p.status,
    'enabled', coalesce((p.processing_snapshot->>'enabled')::boolean, false),
    'price_minor', p.amount_minor,
    'fee_minor', case when v_open then null else p.processing_fee_minor end,
    'fee_vat_minor', case when v_open then null else p.processing_fee_vat_minor end,
    'total_minor', case when v_open then null else p.amount_minor + p.processing_fee_minor end,
    'method_group', p.processing_method_group,
    'options', case
      when not v_open or not coalesce((p.processing_snapshot->>'enabled')::boolean, false) then '[]'::jsonb
      when p.processing_snapshot->>'forced_group' is not null then
        jsonb_build_array(public.processing_line(p.processing_snapshot, p.amount_minor, p.processing_snapshot->>'forced_group'))
      else jsonb_build_array(
        public.processing_line(p.processing_snapshot, p.amount_minor, 'local'),
        public.processing_line(p.processing_snapshot, p.amount_minor, 'international'))
    end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_refund_rules(p_payment_id uuid DEFAULT NULL::uuid, p_quote_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  -- The older function checks who is asking.
  v jsonb := public.get_refund_rules_pre272(p_payment_id, p_quote_id);
  v_snapshot jsonb;
  v_rates public.rate_settings;
  v_policy jsonb;
begin
  if jsonb_array_length(v->'rules') = 0 then
    return v;
  end if;
  if p_payment_id is not null then
    select processing_snapshot into v_snapshot from public.payments where id = p_payment_id;
  else
    select * into v_rates from public.get_active_rate_settings();
    v_snapshot := public.processing_snapshot_for(v_rates, case when v->>'kind' = 'job' then 'service_payment' else 'inspection_fee' end);
  end if;
  if coalesce((v_snapshot->>'enabled')::boolean, false) then
    v_policy := v_snapshot->'refund_policy';
    if (select s.include_processing_fee from public.refund_send_settings s where s.id = 'default') then
      v_policy := '{"buyer_cancels":"always","vendor_fails":"always","askalert_error":"always","dispute":"always"}'::jsonb;
    end if;
    v := jsonb_set(v, '{rules}', (v->'rules') || to_jsonb(public.processing_refund_sentence(v_policy)));
  end if;
  return v;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_refund_rules_pre272(p_payment_id uuid DEFAULT NULL::uuid, p_quote_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid        uuid := auth.uid();
  v_service    boolean := coalesce(auth.role(), '') = 'service_role';
  s            public.booking_policy_settings;
  v_pay        public.payments;
  v_quote      public.quotes;
  v_kind       text;
  v_commission integer;
  v_bd         jsonb;
  v_vat        text;
  v_pct        text;
  v_early      text;
  v_late       text;
  v_approval   constant text := 'Our team checks each refund before it is sent. It goes back the way you paid.';
  v_rules      jsonb;
begin
  if v_uid is null and not v_service then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if (p_payment_id is null) = (p_quote_id is null) then
    raise exception 'one_id_required' using errcode = '22023';
  end if;

  -- A missing id and somebody else's id get the same answer.
  if p_payment_id is not null then
    select * into v_pay from public.payments where id = p_payment_id;
    if v_pay.id is null or not (v_service or v_pay.buyer_user_id is not distinct from v_uid or public.is_admin()) then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
    v_commission := v_pay.commission_minor;
    if v_pay.purpose = 'inspection_fee' then
      v_kind := case when exists (
        select 1 from public.bookings b
         where b.visit_only
           and (b.id = v_pay.booking_id
                or (v_pay.inspection_booking_id is not null and b.inspection_booking_id = v_pay.inspection_booking_id))
      ) then 'viewing' else 'inspection' end;
    elsif v_pay.purpose in ('inspection_balance', 'service_payment', 'change_order', 'booking', 'job_balance') then
      v_kind := 'job';
    end if;
    v_bd := v_pay.breakdown_snapshot;
    if coalesce((v_bd->>'vat_enabled')::boolean, false) and coalesce((v_bd->>'vat_minor')::integer, 0) > 0 then
      v_vat := format('%s (%s%%, %s). A full refund includes it.',
        coalesce(nullif(v_bd->>'vat_label', ''), 'VAT'), v_bd->>'vat_pct',
        case when coalesce((v_bd->>'vat_inclusive')::boolean, false) then 'included in the total' else 'added' end);
    end if;
  else
    select * into v_quote from public.quotes where id = p_quote_id;
    if v_quote.id is null or not (v_service or public.buyer_owns_request(v_quote.request_id, v_uid) or public.is_admin()) then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
    v_kind := case
      when v_quote.kind is distinct from 'inspection_offer' then 'job'
      when (public.viewing_rules_for_request(v_quote.request_id)).visit_only then 'viewing'
      else 'inspection' end;
    v_vat := 'The invoice shows any VAT before you pay.';
  end if;

  if v_kind is null then
    return jsonb_build_object('ok', true, 'kind', null, 'rules', '[]'::jsonb, 'vat_note', null);
  end if;

  select * into s from public.booking_policy_settings where id = 'default';
  v_pct := rtrim(rtrim(s.late_cancel_refund_pct::text, '0'), '.');
  v_early := case when s.cancel_free_hours = 0
    then 'Cancel before the visit time and you get the whole fee back.'
    else format('Cancel at least %s hours before the visit and you get the whole fee back.', s.cancel_free_hours) end;
  v_late := case
    when s.late_cancel_refund_pct = 0 then 'Cancel later than that and the fee is not returned.'
    when coalesce(v_commission, 1) = 0 and s.late_cancel_refund_pct = 100 then 'Cancel later than that and you still get the whole fee back.'
    when coalesce(v_commission, 1) = 0 then format('Cancel later than that and you get %s%% of the fee back.', v_pct)
    when s.late_cancel_refund_pct = 100 then 'Cancel later than that and you get the fee back less a late cancellation charge.'
    else format('Cancel later than that and you get back %s%% of what is left after a late cancellation charge.', v_pct) end;

  v_rules := case v_kind
    when 'inspection' then jsonb_build_array(
      format('You get the whole fee back if the vendor does not show up, cancels, or sends no job price within %s days of the visit.', s.no_job_price_days),
      v_early, v_late,
      'If you decline the job after the visit, the fee is not returned. It pays for the visit.',
      'If you hire this vendor, the whole fee counts toward the job price.',
      v_approval)
    when 'viewing' then jsonb_build_array(
      'This fee pays for the viewing only. It does not count toward rent or a price.',
      'You get the whole fee back if the vendor does not show up or cancels.',
      v_early, v_late,
      'If you view and decide not to go ahead, the fee is not returned.',
      v_approval)
    else jsonb_build_array(
      'If the job is not done, or something is wrong, report it on your booking. Our team checks and decides any refund.',
      format('When the vendor marks the job done, you have %s hours to confirm it or report a problem. After that it counts as done.', s.job_auto_confirm_hours),
      'Changing your mind after you pay does not return the money by itself.',
      v_approval)
  end;

  return jsonb_build_object('ok', true, 'kind', v_kind, 'rules', v_rules, 'vat_note', v_vat);
end;
$function$;

CREATE OR REPLACE FUNCTION public.my_plan_quote(p_plan_id text, p_months integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  return public.plan_quote(auth.uid(), p_plan_id, p_months) - 'rates_id';
end;
$function$;

CREATE OR REPLACE FUNCTION public.payment_receipt_fee_line()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p public.payments;
  f jsonb;
  v_fee integer;
  v_total integer;
  v_price text;
  v_title text := new.title;
  v_body text := new.body;
begin
  if new.dedupe_key ~ '^payment\.(receipt|confirmed):[0-9a-f-]{36}$' then
    select * into p from public.payments where id = split_part(new.dedupe_key, ':', 2)::uuid;
    f := public.payment_paid_figures(p.id);
    v_fee := (f->>'fee_minor')::integer;
    v_total := (f->>'total_minor')::integer;
    if v_fee > 0 and new.user_id = p.buyer_user_id::text then
      -- The price as the writer may have printed it: with or without thousands separators and ".00".
      v_price := '₦' || replace(to_char(p.amount_minor / 100, 'FM999,999,999,990'), ',', ',?')
        || case when p.amount_minor % 100 = 0 then '(\.00)?' else '\.' || lpad((p.amount_minor % 100)::text, 2, '0') end
        || '(?![0-9]|[,.][0-9])';
      new.title := regexp_replace(v_title, v_price, public.format_naira_minor(v_total), 'g');
      new.body := regexp_replace(v_body, v_price, public.format_naira_minor(v_total), 'g');
      if new.body = v_body then
        new.body := new.body || ' Total paid: ' || public.format_naira_minor(v_total) || '.';
      end if;
      new.body := new.body || ' Includes a ' || public.format_naira_minor(v_fee) || ' payment processing fee.';
      new.data := coalesce(new.data, '{}'::jsonb) || jsonb_build_object(
        'amount', public.format_naira_minor(v_total), 'amount_minor', v_total, 'processing_fee_minor', v_fee);
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.payments_take_processing_snapshot()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_rates public.rate_settings;
begin
  if new.processing_snapshot is null then
    select * into v_rates from public.get_active_rate_settings();
    if v_rates.id is not null then
      new.processing_snapshot := public.processing_snapshot_for(v_rates, new.purpose);
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.plan_queue_receipt()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into public.plan_notices (user_id, mode, kind, dedupe_key, title, body, path, email_status)
  values (new.buyer_user_id, coalesce(new.meta ->> 'mode', case new.purpose when 'vendor_pro' then 'vendor' else 'buyer' end), 'receipt',
    'plan-receipt:' || new.id::text, 'Your AskAlert receipt',
    'We received your payment for ' || coalesce(new.description, 'your purchase') || '. Receipt ' || new.receipt_number || '. Open it to see the full breakdown.',
    '/checkout/?id=' || new.id::text, 'queued')
  on conflict (dedupe_key) do nothing;
  return null;
exception when others then
  -- A receipt email must never undo a payment.
  perform public.ops_alert('plan_queue_receipt', sqlstate);
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.plan_refund_approve(p_request_id uuid, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  q public.refund_requests; f jsonb; s public.subscriptions; v_id uuid; v_amount text; v_body text;
begin
  select * into q from public.refund_requests where id = p_request_id for update;
  perform 1 from public.payments where id = q.payment_id for update;
  select * into s from public.subscriptions where payment_id = q.payment_id;
  perform pg_advisory_xact_lock(hashtext('plan:' || s.user_id::text || ':' || s.mode));
  -- Looked at again: the plan may have been used, or the amount changed, since it was asked for.
  f := public.plan_refund_facts(q.payment_id);
  if f ->> 'blocked' is not null then raise exception 'refund_blocked: %', f ->> 'blocked' using errcode = '22023'; end if;
  if not q.goodwill and not (f ->> 'eligible')::boolean then raise exception 'goodwill_needed' using errcode = '22023'; end if;
  if (f ->> 'refund_minor')::integer <> q.amount_minor then raise exception 'refund_changed' using errcode = '22023'; end if;

  insert into public.refunds (payment_id, amount_minor, kind, status, reason, reason_code, created_by, covers)
  values (q.payment_id, (f ->> 'price_refund_minor')::integer,
    case when (f ->> 'cost_kept_minor')::integer = 0 then 'full' else 'partial' end, 'processing', q.note, 'plan_refund', auth.uid(), 'price')
  returning id into v_id;
  update public.refund_requests set status = 'approved', refund_id = v_id, decided_by = auth.uid(), decided_at = timezone('utc', now()),
    decision_note = nullif(left(btrim(coalesce(p_note, '')), 500), '') where id = q.id;
  update public.subscriptions set status = 'refunded', ended_reason = 'refunded', ended_by = auth.uid(),
    ends_at = case when status = 'active' then least(ends_at, now()) else ends_at end where id = s.id;
  perform public.ensure_plan_assignment(s.user_id, s.mode);
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'plan_refund_approved', 'refund_requests', q.id, jsonb_build_object('payment_id', q.payment_id, 'subscription_id', s.id,
    'amount_minor', q.amount_minor, 'goodwill', q.goodwill, 'reason', q.note));

  v_amount := public.format_naira_minor(q.amount_minor);
  v_body := 'We are sending ' || v_amount || ' back to the way you paid. ' || case when s.status = 'scheduled'
    then 'This plan will not start. Your current plan carries on.' else 'The plan has ended. ' || public.plan_fallback_words(s.mode) end
    || ' Credit you bought is not changed.';
  perform public.plan_tell(s.user_id, s.mode, 'reminder', 'plan-refund:' || q.id::text, 'Your ' || (f ->> 'plan') || ' plan is being refunded', v_body, true);
  return jsonb_build_object('ok', true, 'status', 'approved', 'refund_id', v_id, 'amount_minor', q.amount_minor);
end;
$function$;

CREATE OR REPLACE FUNCTION public.plan_refund_facts(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p public.payments; s public.subscriptions; a public.payout_approval_settings; v_plan text;
  v_blocked text; v_reasons text[] := '{}'; v_until timestamptz; v_used boolean := false;
  v_return boolean := coalesce(public.plan_setting('refund_return_fee'), 0) = 1;
  v_cost integer; v_kept integer := 0; v_fee integer := 0; v_price integer;
begin
  select * into p from public.payments where id = p_payment_id;
  if p.id is null or not public.payment_is_plan(p.id) then
    raise exception 'not_a_plan_payment' using errcode = 'P0002';
  end if;
  select * into s from public.subscriptions where payment_id = p.id;
  select name into v_plan from public.plans where id = s.plan_id;
  v_cost := coalesce(p.provider_cost_minor, (select x.fee_minor from public.processor_fee_actuals x where x.payment_id = p.id));

  if exists (select 1 from public.refunds r where r.payment_id = p.id and r.covers = 'price' and r.status <> 'failed') then
    v_blocked := 'already_refunded';
  elsif p.status <> 'paid' then v_blocked := 'not_paid';
  elsif s.id is null then v_blocked := 'no_plan_found';
  elsif s.status not in ('active', 'scheduled') or s.ends_at <= now() then v_blocked := 'plan_over';
  elsif exists (select 1 from public.subscriptions n where n.user_id = s.user_id and n.mode = s.mode and n.status = 'scheduled'
                  and n.id <> s.id and n.starts_at >= s.ends_at) then v_blocked := 'later_plan_first';
  end if;

  v_until := coalesce(p.paid_at, p.created_at) + make_interval(hours => public.plan_setting('refund_window_hours'));
  if now() > v_until then v_reasons := v_reasons || 'window_over'::text; end if;
  if s.id is not null then
    v_used := exists (select 1 from public.usage_events u where u.user_id = s.user_id and coalesce(u.mode, s.mode) = s.mode
                         and u.type in ('request', 'lead_alert', 'relay_message', 'chat_message') and u.created_at >= greatest(s.starts_at, s.created_at));
    if v_used and public.plan_setting('refund_only_unused') = 1 then v_reasons := v_reasons || 'used'::text; end if;
    if (s.allowance_from is not null or s.upgrade_credit_minor > 0) and public.plan_setting('refund_not_upgrades') = 1 then
      v_reasons := v_reasons || 'upgrade'::text;
    end if;
  end if;

  -- The provider keeps its charge. What the buyer did not pay for as a processing fee is not given back out of our pocket.
  if v_return then v_fee := p.processing_fee_minor;
  else v_kept := greatest(coalesce(v_cost, 0) - p.processing_fee_minor, 0); end if;
  v_price := greatest(p.amount_minor - v_kept, 0);
  if v_blocked is null and v_price = 0 then v_blocked := 'nothing_to_return'; end if;
  select * into a from public.payout_approval_settings where id = 'default';
  return jsonb_build_object('payment_id', p.id, 'subscription_id', s.id, 'plan', v_plan, 'mode', s.mode, 'user_id', p.buyer_user_id,
    'paid_minor', p.amount_minor, 'vat_minor', coalesce(p.vat_minor, 0), 'processing_fee_minor', p.processing_fee_minor,
    'provider_cost_minor', v_cost, 'cost_kept_minor', v_kept, 'price_refund_minor', v_price, 'fee_refund_minor', v_fee,
    'refund_minor', v_price + v_fee, 'askalert_cost_minor', greatest(coalesce(v_cost, 0) - v_kept - (p.processing_fee_minor - v_fee), 0),
    'paid_at', coalesce(p.paid_at, p.created_at), 'window_ends_at', v_until, 'used', v_used, 'waiting', coalesce(s.status = 'scheduled', false),
    'blocked', v_blocked, 'reasons', to_jsonb(v_reasons), 'eligible', v_blocked is null and cardinality(v_reasons) = 0,
    'second_approval', coalesce(a.enabled and v_price + v_fee >= a.threshold_minor, false));
end;
$function$;

CREATE OR REPLACE FUNCTION public.plan_refund_note(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce((select jsonb_build_object('plan_refund', jsonb_build_object('amount_minor', sum(r.amount_minor), 'sent', bool_and(r.status = 'succeeded'),
             'at', max(case when r.status = 'succeeded' then r.updated_at else r.created_at end)))
      from public.refunds r where r.payment_id = p_payment_id and r.status <> 'failed' and r.reason_code = 'plan_refund' having count(*) > 0), '{}'::jsonb);
$function$;

CREATE OR REPLACE FUNCTION public.processing_refund_sentence(p_policy jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  with v as (
    select k.key, k.label, case coalesce(p_policy->>k.key, 'never')
             when 'always' then 'refunded' when 'provider_returns' then 'refunded only if the payment provider returns it'
             else 'not refunded' end as outcome, k.ord
      from (values ('buyer_cancels', 'if you cancel', 1), ('vendor_fails', 'if the vendor lets you down', 2),
                   ('askalert_error', 'if AskAlert made a mistake', 3), ('dispute', 'after a dispute', 4)) as k(key, label, ord)
  )
  select case when count(distinct outcome) = 1 then 'The payment processing fee is ' || min(outcome) || '.'
    else 'Payment processing fee: ' || string_agg(label || ', ' || outcome, '; ' order by ord) || '.' end
  from v;
$function$;

CREATE OR REPLACE FUNCTION public.refund_attempt_confirm(p_attempt_id uuid, p_provider_refund_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  a public.refund_attempts;
  p public.payments;
  r public.refunds;
  v_price integer := 0;
  v_fee integer := 0;
  v_cost integer;
begin
  select * into a from public.refund_attempts where id = p_attempt_id for update;
  if a.id is null then
    raise exception 'attempt_not_found' using errcode = 'P0002';
  end if;
  if a.state = 'sent' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'state', 'sent');
  end if;
  select * into p from public.payments where id = a.payment_id for update;
  perform set_config('askalert.refund_one_notice', '1', true);
  for r in select * from public.refunds where id = any (a.refund_ids) and status = 'processing' order by covers desc for update loop
    perform public.service_complete_refund(r.id, coalesce(p_provider_refund_id, a.provider_refund_id, 'manual_' || a.id::text));
    if r.covers <> 'processing_fee' then v_price := v_price + r.amount_minor; else v_fee := v_fee + r.amount_minor; end if;
  end loop;
  perform set_config('askalert.refund_one_notice', '0', true);

  v_cost := coalesce(p.provider_cost_minor, (select x.fee_minor from public.processor_fee_actuals x where x.payment_id = p.id), 0);
  update public.refund_attempts
     set state = 'sent', reason = null, finished_at = timezone('utc', now()),
         provider_refund_id = coalesce(p_provider_refund_id, provider_refund_id),
         price_minor = v_price, processing_fee_minor = v_fee,
         provider_fee_kept_minor = floor(v_cost::numeric * (v_price + v_fee) / greatest(p.amount_minor + p.processing_fee_minor, 1) + 0.5)::integer
   where id = a.id;

  if v_price + v_fee = 0 then
    -- Every row had already been completed: money may have gone twice.
    perform public.notify_admins('system', 'Check a refund: it may have been paid twice',
      'A second confirmation arrived for a refund already marked sent. Check the provider dashboard.',
      'refund', a.id::text, '/admin/payments/', 'refund_double:' || a.id::text, 'all', null, 'admin_operations');
  elsif p.buyer_user_id is not null then
    perform public.notify(p_user_id := p.buyer_user_id::text, p_mode := public.payment_side(p.id), p_event_key := 'payment.refund',
      p_params := jsonb_build_object('amount', public.format_naira_minor(v_price + v_fee),
                                     'reference', coalesce(p.receipt_number, p.pay_number, '')),
      p_deep_link := case public.payment_side(p.id) when 'vendor' then '/vendor/invoices/' else '/app/invoices/' end, p_dedupe_key := 'payment.refund:attempt:' || a.id::text);
  end if;
  return jsonb_build_object('ok', true, 'idempotent', false, 'state', 'sent', 'amount_minor', v_price + v_fee);
end;
$function$;

CREATE OR REPLACE FUNCTION public.refunds_apply_processing_policy()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_policy text;
  v_two integer;
begin
  if new.covers = 'price' and new.status <> 'failed' then
    v_two := public.add_two_part_fee_refund(new.id);
    select case when new.reason_code = 'plan_refund' then case public.plan_setting('refund_return_fee') when 1 then 'always' else 'never' end
                when (select s.include_processing_fee from public.refund_send_settings s where s.id = 'default') then 'always'
                else p.processing_snapshot->'refund_policy'->>public.processing_refund_reason(new.reason_code) end
      into v_policy from public.payments p where p.id = new.payment_id;
    if v_policy = 'always' then
      perform public.add_processing_fee_refund(new.payment_id, new.amount_minor + v_two, new.reason_code, new.created_by);
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.visit_case_recommendation_pre39(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

drop function public.booking_cancel_preview(uuid);
drop function public.booking_refund_words(uuid,timestamp with time zone,text,timestamp with time zone);
drop function public.fee_back_now(text);
drop function public.fee_refund_line(jsonb,text,integer,boolean);
drop function public.fee_shortfall_refund_minor(payments);
drop function public.late_cancel_refund_minor(payments);
drop function public.payment_fee_rule(jsonb,text,text);
drop function public.plan_refund_rules(boolean);
drop function public.processing_fee_refund_part(payments,integer);
drop function public.refund_figures(payments,integer,text);
drop function public.refund_request_figures(refund_requests);
drop function public.refund_words(integer,integer,integer);
drop function public.two_part_fee_refund_part(payments,integer);

update public.notification_templates
   set body_tmpl = 'Your card cost more to process than the fee shown. Pay the difference of {{amount}} to continue, or cancel for a refund.'
 where event_key = 'payment.fee_shortfall';

notify pgrst, 'reload schema';
