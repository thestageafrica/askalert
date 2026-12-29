-- Takes back 20261211000500_two_part_fee_return.sql
-- Fee lines already written stay in the books; they cannot keep their own kind once this is gone, so they become processing fee lines.

CREATE OR REPLACE FUNCTION public.refunds_apply_processing_policy()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_policy text;
begin
  if new.covers = 'price' and new.status <> 'failed' then
    select case when new.reason_code = 'plan_refund' then case public.plan_setting('refund_return_fee') when 1 then 'always' else 'never' end
                when (select s.include_processing_fee from public.refund_send_settings s where s.id = 'default') then 'always'
                else p.processing_snapshot->'refund_policy'->>public.processing_refund_reason(new.reason_code) end
      into v_policy from public.payments p where p.id = new.payment_id;
    if v_policy = 'always' then
      perform public.add_processing_fee_refund(new.payment_id, new.amount_minor, new.reason_code, new.created_by);
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.booking_refund_amount(p_pay payments, p_reason_code text, p_requested integer)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_done integer;
  v_left integer;
  v_amt  integer;
begin
  select coalesce(sum(r.amount_minor), 0)::integer into v_done
    from public.refunds r
   where r.payment_id = p_pay.id and r.covers = 'price' and r.status in ('pending', 'processing', 'succeeded');
  v_left := p_pay.amount_minor - v_done;
  if v_left <= 0 then
    raise exception 'already_refunded' using errcode = '22023';
  end if;

  -- Parts already sent to the vendor are not part of an automatic full refund. Staff can still choose an amount.
  if p_requested is null then
    v_left := least(v_left, coalesce(public.staged_refund_cap(p_pay.id), v_left));
    if v_left <= 0 then raise exception 'parts_already_paid' using errcode = '22023'; end if;
  end if;

  v_amt := case p_reason_code
    when 'vendor_no_show'     then v_left
    when 'visit_unresolved'   then v_left
    when 'vendor_cancelled'   then v_left
    when 'no_job_price'       then v_left
    when 'wrong_person'       then v_left
    -- The buyer cancelled early: everything but the processing fee.
    when 'buyer_cancel_early' then v_left
    -- Late cancel: the vendor keeps their share; only an admin can choose a goodwill amount.
    when 'buyer_cancel_late'  then 0
    else coalesce(p_requested, v_left)
  end;
  if p_requested is not null and p_reason_code in ('admin_goodwill', 'dispute_resolution', 'buyer_cancel_late') then
    v_amt := p_requested;
  end if;
  if v_amt <= 0 then
    raise exception 'not_refundable' using errcode = '22023';
  end if;
  if v_amt > v_left then
    raise exception 'refund_exceeds_payment' using errcode = '22023';
  end if;
  return v_amt;
end;
$function$;

CREATE OR REPLACE FUNCTION public.dispute_apply(p_claim_id uuid, p_outcome text, p_amount_minor integer, p_redo_at timestamp with time zone, p_reason text, p_by uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      if p_outcome = 'refund_full' then v_left := least(v_left, coalesce(public.staged_refund_cap(p.id), v_left)); end if;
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
$function$;

CREATE OR REPLACE FUNCTION public.dispute_money(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    'full_refund_minor', (select coalesce(sum(least(pay.amount_minor - coalesce((select sum(r.amount_minor) from public.refunds r
        where r.payment_id = pay.id and r.covers = 'price' and r.status in ('pending', 'processing', 'succeeded')), 0), coalesce(public.staged_refund_cap(pay.id), pay.amount_minor))), 0)::integer from pay),
    'payout_waiting_minor', (select coalesce(sum(amount_minor), 0)::integer from po where status = 'pending'),
    'payout_sent_minor', (select coalesce(sum(amount_minor), 0)::integer from po where status in ('processing', 'paid')));
$function$;

CREATE OR REPLACE FUNCTION public.refund_booking_payment_now(p_payment_id uuid, p_reason_code text, p_note text DEFAULT ''::text, p_amount_minor integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid     uuid := auth.uid();
  v_is_admin boolean := false;
  v_pay     public.payments;
  v_b       public.bookings;
  v_amount  integer;
  v_refund  uuid;
  v_kind    text;
  v_done    jsonb;
begin
  if p_reason_code not in (
    'vendor_no_show', 'vendor_cancelled', 'no_job_price', 'wrong_person',
    'buyer_cancel_early', 'buyer_cancel_late', 'admin_goodwill', 'dispute_resolution',
    'visit_unresolved'
  ) then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;

  -- Signed-in callers must be admins; the system (service role, no user) runs the timers.
  if v_uid is not null and coalesce(current_setting('askalert.system_refund', true), '') <> '1' then
    v_is_admin := public.has_admin_role(array['admin_super', 'admin_operations']);
    if not v_is_admin then
      raise exception 'permission_denied' using errcode = '42501';
    end if;
    if p_note is null or char_length(btrim(p_note)) < 5 then
      raise exception 'reason_required' using errcode = '22023';
    end if;
  end if;

  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;
  if v_pay.status not in ('paid', 'partially_refunded') then
    raise exception 'payment_not_refundable' using errcode = '22023';
  end if;
  if v_pay.purpose not in ('inspection_fee', 'inspection_balance', 'service_payment',
                           'change_order', 'booking', 'job_balance') then
    raise exception 'payment_not_refundable' using errcode = '22023';
  end if;

  -- An early cancellation is only early if the visit is still far enough away.
  if p_reason_code = 'buyer_cancel_early' and not v_is_admin then
    select * into v_b from public.bookings
     where id = coalesce(v_pay.booking_id,
                         (select ib.booking_id from public.inspection_bookings ib where ib.id = v_pay.inspection_booking_id));
    if v_b.visit_scheduled_at is null
       or v_b.visit_scheduled_at - make_interval(hours => (public.get_booking_policy_settings()).cancel_free_hours)
          < timezone('utc', now()) then
      raise exception 'not_early_enough' using errcode = '22023';
    end if;
  end if;

  v_amount := public.booking_refund_amount(v_pay, p_reason_code, p_amount_minor);
  v_kind := case when v_amount >= v_pay.amount_minor then 'full' else 'partial' end;

  insert into public.refunds (payment_id, amount_minor, kind, status, reason, reason_code, created_by)
  values (p_payment_id, v_amount, v_kind, 'processing',
          left(coalesce(nullif(btrim(p_note), ''), p_reason_code), 500), p_reason_code, v_uid)
  returning id into v_refund;

  if v_uid is not null then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (v_uid::text, 'booking_refund_requested', 'refunds', v_refund,
            jsonb_build_object('payment_id', p_payment_id, 'amount_minor', v_amount,
                               'reason_code', p_reason_code));
  end if;

  -- The sandbox has no provider to wait for.
  if v_pay.provider = 'sandbox' then
    v_done := public.service_complete_refund(v_refund, 'sandbox_refund_' || v_refund::text);
    return jsonb_build_object('ok', true, 'refund_id', v_refund, 'amount_minor', v_amount,
                              'status', 'succeeded', 'completed', v_done);
  end if;

  return jsonb_build_object('ok', true, 'refund_id', v_refund, 'amount_minor', v_amount,
                            'status', 'processing', 'provider_ref', v_pay.provider_ref);
end;
$function$;

CREATE OR REPLACE FUNCTION public.service_complete_refund_pre272(p_refund_id uuid, p_provider_ref text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ref      public.refunds;
  v_pay      public.payments;
  v_b        public.bookings;
  v_ledger   jsonb;
  v_total    integer;
  v_payout   public.payouts;
  v_vendor_r integer;
  v_left     integer;
  v_booking_id uuid;
  v_ib       public.inspection_bookings;
  v_cancels  boolean;
begin
  select * into v_ref from public.refunds where id = p_refund_id for update;
  if not found then
    raise exception 'refund_not_found' using errcode = 'P0002';
  end if;
  if v_ref.status = 'succeeded' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'refund_id', p_refund_id);
  end if;
  if v_ref.status not in ('pending', 'processing') then
    raise exception 'refund_not_open' using errcode = '22023';
  end if;

  select * into v_pay from public.payments where id = v_ref.payment_id for update;

  update public.refunds
     set status = 'succeeded', provider_ref = coalesce(p_provider_ref, provider_ref)
   where id = p_refund_id;

  v_ledger := public.write_booking_refund_ledger_group(p_refund_id);
  v_vendor_r := coalesce((v_ledger->>'vendor_reversed_minor')::integer, 0);

  select coalesce(sum(amount_minor), 0)::integer into v_total
    from public.refunds where payment_id = v_pay.id and status = 'succeeded' and covers = 'price';
  update public.payments
     set status = case when v_total >= amount_minor then 'refunded' else 'partially_refunded' end,
         refunded_at = timezone('utc', now()),
         updated_at = timezone('utc', now())
   where id = v_pay.id;

  -- The vendor's payout shrinks (or is cancelled) if it has not gone out; if it
  -- has, someone has to recover the money and an admin is told.
  if v_vendor_r > 0 then
    v_left := v_vendor_r;
    for v_payout in select * from public.payouts where payment_id = v_pay.id and status = 'pending' order by stage_no desc for update loop
      exit when v_left <= 0;
      if v_payout.amount_minor <= v_left then
        update public.payouts set status = 'cancelled', release_note = 'refunded' where id = v_payout.id;
        v_left := v_left - v_payout.amount_minor;
      else
        update public.payouts set amount_minor = amount_minor - v_left where id = v_payout.id;
        v_left := 0;
      end if;
    end loop;
    if v_left > 0 and exists (select 1 from public.payouts where payment_id = v_pay.id and status in ('processing', 'paid')) then
      update public.refunds set vendor_recovery_minor = v_left where id = p_refund_id;
      perform public.notify_admins(
        'system', 'A refund needs money recovered from a vendor',
        'A refund was issued after the vendor payout went out. Recover the vendor share from the vendor.',
        'refund', p_refund_id::text, '/admin/payments/',
        'refund_recovery:' || p_refund_id::text, 'all', null, 'admin_operations');
    end if;
  end if;

  v_booking_id := coalesce(v_pay.booking_id,
    (select ib.booking_id from public.inspection_bookings ib where ib.id = v_pay.inspection_booking_id));

  if v_booking_id is not null then
    perform public.booking_write_event(v_booking_id, 'payment_refunded',
      case when v_ref.created_by is null then 'system' else 'admin' end,
      v_ref.amount_minor,
      jsonb_build_object('refund_id', p_refund_id, 'reason_code', v_ref.reason_code),
      'refunded:' || p_refund_id::text);

    v_cancels := v_ref.reason_code in
      ('vendor_no_show', 'vendor_cancelled', 'no_job_price', 'wrong_person', 'buyer_cancel_early');
    select * into v_b from public.bookings where id = v_booking_id for update;
    if v_cancels and found and v_b.current_stage not in ('done', 'cancelled', 'expired') then
      perform public.booking_advance_stage(
        v_b.id, 'cancelled',
        case when v_ref.created_by is null then 'system' else 'admin' end,
        v_b.state_version, 'booking_cancelled', null,
        jsonb_build_object('reason', v_ref.reason_code, 'refund_id', p_refund_id),
        'refund_cancel:' || p_refund_id::text);
      if v_b.inspection_booking_id is not null then
        perform set_config('askalert.skip_ib_sync', 'on', true);
        update public.inspection_bookings
           set state = case when v_ref.reason_code = 'vendor_no_show' then 'VENDOR_NO_SHOW' else 'CANCELLED' end,
               updated_at = timezone('utc', now())
         where id = v_b.inspection_booking_id
           and state not in ('COMPLETED', 'WARRANTY', 'CLOSED', 'CANCELLED', 'DECLINED', 'EXPIRED', 'VENDOR_NO_SHOW');
        perform set_config('askalert.skip_ib_sync', 'off', true);
      end if;
    end if;
  end if;

  -- Event 13: the buyer is told, with the amount and the credit note reference.
  if v_pay.buyer_user_id is not null and coalesce(current_setting('askalert.refund_one_notice', true), '') <> '1' then
    perform public.notify(
      p_user_id    := v_pay.buyer_user_id::text,
      p_mode       := 'buyer',
      p_event_key  := 'payment.refund',
      p_params     := jsonb_build_object(
                        'amount', public.format_naira_minor(v_ref.amount_minor),
                        'reference', coalesce(v_ledger->>'credit_note_number', v_pay.receipt_number, '')),
      p_deep_link  := '/app/invoices/',
      p_dedupe_key := 'payment.refund:' || p_refund_id::text
    );
  end if;

  return jsonb_build_object('ok', true, 'idempotent', false, 'refund_id', p_refund_id,
    'amount_minor', v_ref.amount_minor, 'ledger', v_ledger);
end;
$function$;

CREATE OR REPLACE FUNCTION public.service_complete_refund(p_refund_id uuid, p_provider_ref text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r public.refunds;
  p public.payments;
  v_group uuid := gen_random_uuid();
begin
  select * into r from public.refunds where id = p_refund_id for update;
  if r.id is not null and r.covers = 'price' and public.payment_is_plan(r.payment_id) then
    return public.service_complete_plan_refund(r.id, p_provider_ref);
  end if;
  if r.id is null or r.covers = 'price' then
    return public.service_complete_refund_pre272(p_refund_id, p_provider_ref);
  end if;
  if r.status = 'succeeded' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'refund_id', p_refund_id);
  end if;
  if r.status not in ('pending', 'processing') then
    raise exception 'refund_not_open' using errcode = '22023';
  end if;
  update public.refunds set status = 'succeeded', provider_ref = coalesce(p_provider_ref, provider_ref) where id = r.id;
  select * into p from public.payments where id = r.payment_id for update;
  insert into public.ledger_entries (entry_group_id, payment_id, refund_id, account, direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo)
  values (v_group, p.id, r.id, 'processing_fee_income', 'debit', r.amount_minor, r.amount_minor, 0, 'NGN', 'proc_refund', 'Processing fee or shortfall refund');
  insert into public.ledger_entries (entry_group_id, payment_id, refund_id, account, direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo)
  values (v_group, p.id, r.id, 'booking_funds', 'credit', r.amount_minor, 0, r.amount_minor, 'NGN', 'proc_refund_out', 'Returned to the buyer');
  perform public.assert_ledger_group_balanced(v_group);
  -- A held payment that was cancelled never became paid; this closes it.
  if p.status = 'fee_shortfall' then
    update public.payments set status = 'refunded', refunded_at = timezone('utc', now()) where id = p.id;
  end if;
  if p.buyer_user_id is not null and coalesce(current_setting('askalert.refund_one_notice', true), '') <> '1' then
    perform public.notify(p_user_id := p.buyer_user_id::text, p_mode := public.payment_side(p.id), p_event_key := 'payment.refund',
      p_params := jsonb_build_object('amount', public.format_naira_minor(r.amount_minor), 'reference', coalesce(p.receipt_number, p.pay_number, '')),
      p_deep_link := case public.payment_side(p.id) when 'vendor' then '/vendor/invoices/' else '/app/invoices/' end, p_dedupe_key := 'payment.refund:' || r.id::text);
  end if;
  return jsonb_build_object('ok', true, 'idempotent', false, 'refund_id', r.id, 'amount_minor', r.amount_minor);
end;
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
    if r.covers = 'price' then v_price := v_price + r.amount_minor; else v_fee := v_fee + r.amount_minor; end if;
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
           min(r.created_at) as approved_at,
           case when a.id is null then 'approved' else 'sending' end as state,
           a.id as attempt_id, a.created_at as sending_since, a.provider_status, a.checked_at,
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
    'include_processing_fee', s.include_processing_fee, 'check_after_minutes', s.check_after_minutes,
    'count', jsonb_array_length(v_open), 'oldest_approved_at', v_open->0->>'approved_at', 'open', v_open, 'sent', v_sent);
end;
$function$;

CREATE OR REPLACE FUNCTION public.payment_margin_for_ids(p_ids uuid[])
 RETURNS TABLE(payment_id uuid, purpose text, paid_at timestamp with time zone, variance_minor integer, uncovered boolean, margin_minor bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with base as (
    select p.* from public.payments p
     where p.id = any(p_ids) and p.purpose <> 'fee_topup'
  ), figures as (
    select b.id, b.purpose, b.paid_at, b.processing_variance_minor,
      coalesce((select sum(t.amount_minor + t.processing_fee_minor - t.processing_fee_vat_minor - coalesce(t.provider_cost_minor, 0))
                  from public.payments t where t.parent_payment_id = b.id and t.status in ('paid', 'partially_refunded')), 0) as topup,
      case when b.status in ('paid', 'partially_refunded', 'refunded') and b.paid_at is not null then
        floor(coalesce(b.commission_minor, 0)::numeric * greatest(b.amount_minor - coalesce((select sum(r.amount_minor) from public.refunds r
          where r.payment_id = b.id and r.covers = 'price' and r.status <> 'failed'), 0), 0) / greatest(b.amount_minor, 1))::bigint
        + coalesce(b.staged_payment_fee_minor, 0) else 0 end as kept,
      b.processing_fee_minor - b.processing_fee_vat_minor as line,
      coalesce(b.provider_cost_minor, (select a.fee_minor from public.processor_fee_actuals a where a.payment_id = b.id), 0) as cost,
      coalesce(b.stampduty_minor, 0) as stamp,
      coalesce((select sum(r.amount_minor) from public.refunds r
                 where r.payment_id = b.id and r.covers = 'processing_fee' and r.status <> 'failed' and r.reason_code <> 'fee_shortfall_cancel'), 0) as fee_refunds,
      coalesce((select sum(e.amount_minor + e.fee_minor) from public.payment_fee_events e where e.payment_id = b.id and e.kind = 'chargeback'), 0)
        + coalesce((select sum(e.fee_minor) from public.payment_fee_events e where e.payment_id = b.id and e.kind = 'double_charge'), 0) as lost,
      -- A transfer payout from before the fee table had no snapshot: today's table says what it cost.
      coalesce((select sum(
          o.payout_fee_minor + o.stamp_duty_minor
          - coalesce(o.provider_fee_minor, case when o.fee_snapshot is null
              then (public.payout_fee_for(public.payout_fee_current_snapshot(), o.amount_minor)->>'fee_minor')::integer
              else o.payout_fee_cost_minor end)
          - case when o.fee_snapshot is null
              then (public.payout_fee_for(public.payout_fee_current_snapshot(), o.amount_minor)->>'stamp_duty_minor')::integer
              else o.stamp_duty_cost_minor end)
        from public.payouts o
       where o.payment_id = b.id and (o.method = 'transfer' or o.manual_reference is not null or o.fee_snapshot is not null) and not public.payout_is_split(o.id) and o.status = 'paid' and o.carried_by is null), 0) as payout_adj,
      coalesce((b.processing_snapshot->>'tolerance_minor')::integer, 100) as tolerance,
      exists (select 1 from public.payment_fee_events e where e.payment_id = b.id and e.kind = 'shortfall_cancelled') as cancelled
    from base b
  )
  select id, purpose, paid_at, processing_variance_minor,
         coalesce(processing_variance_minor < -tolerance, false) and not cancelled,
         case when cancelled then 0 else kept + line + topup - cost - stamp - fee_refunds - lost + payout_adj end
    from figures;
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
$function$;


drop function public.add_two_part_fee_refund(uuid);
drop function public.two_part_fee_total(public.payments);
update public.refunds set covers = 'processing_fee' where covers = 'two_part_fee';
alter table public.refunds drop constraint refunds_covers_check;
alter table public.refunds add constraint refunds_covers_check check (covers in ('price', 'processing_fee'));
notify pgrst, 'reload schema';
