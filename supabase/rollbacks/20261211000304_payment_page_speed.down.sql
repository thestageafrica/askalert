-- Down for 20261211000304_payment_page_speed.sql: the earlier function bodies, without the new functions and indexes.

CREATE OR REPLACE FUNCTION public.payment_margin_rows(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(payment_id uuid, purpose text, paid_at timestamp with time zone, variance_minor integer, uncovered boolean, margin_minor bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with base as (
    select p.* from public.payments p
     where p.purpose <> 'fee_topup'
       and ((p.paid_at >= p_from and p.paid_at < p_to)
            or exists (select 1 from public.payment_fee_events e where e.payment_id = p.id and e.created_at >= p_from and e.created_at < p_to)
            or exists (select 1 from public.payouts o where o.payment_id = p.id and (o.method = 'transfer' or o.manual_reference is not null or o.fee_snapshot is not null) and not public.payout_is_split(o.id)
                        and o.paid_at >= p_from and o.paid_at < p_to))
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

CREATE OR REPLACE FUNCTION public.payment_settlement_info(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'settled_at', p.settled_at,
    'settled_by', case
      when p.settled_at is null then null
      when p.settlement_source = 'admin' then coalesce((
        select nullif(btrim(pr.display_name), '') from public.audit_log a
          join public.profiles pr on pr.id::text = a.actor
         where a.action = 'payment_marked_settled' and a.record_id = p.id
         order by a.created_at limit 1), 'Staff')
      else 'Flutterwave' end,
    'waiting', public.payout_awaits_settlement(p.id))
    from public.payments p where p.id = p_payment_id and (public.is_admin() or public.is_service_role());
$function$;

CREATE OR REPLACE FUNCTION public.admin_payment_page_unrecorded(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p public.payments;
  parent public.payments;
  b public.bookings;
  ib public.inspection_bookings;
  r public.requests;
  qt public.quotes;
  v_booking_id uuid;
  v_vendor public.vendor_profiles;
  v_conversation uuid;
  v_fee_fixed integer := 0;
  v_fee_round integer := 0;
  v_unrounded bigint;
  v_margin record;
  v_settle jsonb;
  v_timeline jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into p from public.payments where id = p_payment_id;
  if not found then
    return null;
  end if;
  select * into parent from public.payments where id = p.parent_payment_id;
  v_booking_id := coalesce(p.booking_id, parent.booking_id);
  select * into ib from public.inspection_bookings where id = coalesce(p.inspection_booking_id, parent.inspection_booking_id);
  v_booking_id := coalesce(v_booking_id, ib.booking_id);
  select * into b from public.bookings where id = v_booking_id;
  select * into r from public.requests where id = public.admin_payment_request_id(p.id);
  select * into qt from public.quotes where id = coalesce(b.quote_id, ib.quote_id);
  select * into v_vendor from public.vendor_profiles where id = p.vendor_profile_id;
  select c.id into v_conversation from public.conversations c
   where c.booking_id = b.id or (b.id is null and c.request_id = r.id)
   order by c.updated_at desc limit 1;

  -- The fee line is the percentage fee, the fixed fee and the kobo added to reach a whole naira.
  if p.processing_fee_minor > 0 and p.processing_snapshot is not null then
    v_fee_fixed := least(coalesce((p.processing_snapshot->>'fixed_fee_minor')::integer, 0), p.processing_fee_minor);
    if coalesce((p.processing_snapshot->>'round_to_naira')::boolean, false) then
      v_unrounded := public.processing_gross_minor(p.amount_minor::bigint + v_fee_fixed,
        case when p.processing_method_group = 'international' then (p.processing_snapshot->>'intl_bps')::integer
             else (p.processing_snapshot->>'local_bps')::integer end,
        coalesce((p.processing_snapshot->>'fee_vat_bps')::integer, 0), coalesce((p.processing_snapshot->>'line_vat_bps')::integer, 0));
      v_fee_round := greatest(0, least(99, p.amount_minor + p.processing_fee_minor - v_unrounded))::integer;
    end if;
  end if;

  select * into v_margin from public.payment_margin_rows('-infinity', 'infinity') m where m.payment_id = p.id;
  v_settle := public.payment_settlement_info(p.id);

  select coalesce(jsonb_agg(jsonb_build_object('step', t.step, 'at', t.at, 'by', t.by) order by t.at, t.n), '[]'::jsonb)
    into v_timeline from (
      select 1 as n, 'Created' as step, p.created_at as at, public.admin_person_name(p.buyer_user_id) as by
      union all select 2, 'Paid', p.paid_at, 'Buyer, through ' || case when p.provider = 'sandbox' then 'Sandbox' else initcap(p.provider) end
      union all select 3, 'Verified', p.verified_at, 'AskAlert server check'
      union all select 4, 'Ledger posted', (select min(created_at) from public.ledger_entries where payment_id = p.id), 'AskAlert system'
      union all select 5, 'Settled', p.settled_at, v_settle->>'settled_by'
      union all select 6, 'Payout released', o.released_at,
                       case when o.handled_by_schedule then 'Scheduled run' else public.admin_person_name(o.released_by) end
                  from public.payouts o where o.payment_id = p.id
      union all select 7, 'Payout paid', o.paid_at,
                       case when o.handled_by_schedule then 'Scheduled run'
                            else coalesce(public.admin_person_name(coalesce(o.manual_paid_by, o.handled_by)), 'Not recorded') end
                  from public.payouts o where o.payment_id = p.id
      union all select 8, 'Refund asked for', q.requested_at, 'AskAlert system' from public.refund_requests q where q.payment_id = p.id
      union all select 9, 'Refund request decided: ' || q.status, q.decided_at, public.admin_person_name(q.decided_by)
                  from public.refund_requests q where q.payment_id = p.id
      union all select 10, 'Refund approved', f.created_at, public.admin_person_name(f.created_by) from public.refunds f where f.payment_id = p.id
      union all select 11, 'Refund send started', a.created_at, public.admin_person_name(a.requested_by)
                  from public.refund_attempts a where a.payment_id = p.id
      union all select 12, 'Refund ' || a.state, a.finished_at, 'Payment provider or staff' from public.refund_attempts a where a.payment_id = p.id
      union all select 13, initcap(replace(e.kind, '_', ' ')) || ' recorded', e.created_at, public.admin_person_name(e.created_by)
                  from public.payment_fee_events e where e.payment_id = p.id
    ) t where t.at is not null;

  return jsonb_build_object(
    'header', public.admin_payment_row(p) || jsonb_build_object('verified_at', p.verified_at),
    'money', jsonb_build_object(
      'price_minor', p.amount_minor, 'vat_minor', p.vat_minor,
      'processing_fee_minor', greatest(0, p.processing_fee_minor - v_fee_fixed - v_fee_round),
      'fixed_fee_minor', v_fee_fixed, 'rounding_minor', v_fee_round, 'total_minor', p.amount_minor + p.processing_fee_minor,
      'provider_cost_minor', coalesce(p.provider_cost_minor, (select fee_minor from public.processor_fee_actuals a where a.payment_id = p.id)),
      'cost_source', public.payment_cost_source(p.id),
      'observed_rate_pct', (select round(p.provider_cost_minor::numeric * 100 / nullif(p.amount_minor + p.processing_fee_minor, 0), 3)),
      'expected_settlement_minor', case when p.paid_at is not null and p.provider_cost_minor is not null
                                        then p.amount_minor + p.processing_fee_minor - p.provider_cost_minor end,
      'settled_minor', p.provider_settled_minor, 'settled_at', p.settled_at, 'settled_by', v_settle->>'settled_by',
      'difference_minor', case when p.provider_settled_minor is not null
                               then p.provider_settled_minor - (p.amount_minor + p.processing_fee_minor - coalesce(p.provider_cost_minor, 0)) end,
      'commission_minor', p.commission_minor, 'vendor_share_minor', p.vendor_amount_minor,
      'payout_fee_minor', (select sum(o.payout_fee_minor + o.stamp_duty_minor)::integer from public.payouts o
                            where o.payment_id = p.id and o.status <> 'cancelled'),
      'net_to_vendor_minor', (select sum(o.amount_minor + o.carried_in_minor - o.payout_fee_minor - o.stamp_duty_minor)::integer
                                from public.payouts o where o.payment_id = p.id and o.status <> 'cancelled'),
      'ledger', coalesce((select jsonb_agg(jsonb_build_object('account', l.account, 'debit_minor', l.debit_minor,
                            'credit_minor', l.credit_minor, 'memo', l.memo_code, 'at', l.created_at) order by l.created_at, l.account)
                            from public.ledger_entries l where l.payment_id = p.id), '[]'::jsonb),
      'documents', coalesce((select jsonb_agg(jsonb_build_object('kind', d.kind, 'number', d.number) order by d.kind, d.number) from (
                    select 'invoice' as kind, p.invoice_number as number where p.invoice_number is not null
                    union select 'receipt', p.receipt_number where p.receipt_number is not null
                    union select 'credit note', p.credit_note_number where p.credit_note_number is not null
                    union select i.kind, i.invoice_number from public.invoices i where i.payment_id = p.id) d), '[]'::jsonb)),
    'people', jsonb_build_object(
      'buyer', case when p.buyer_user_id is not null then jsonb_build_object('user_id', p.buyer_user_id,
                 'name', public.admin_person_name(p.buyer_user_id), 'code', public.admin_short_code(p.buyer_user_id)) end,
      'vendor', case when v_vendor.id is not null then jsonb_build_object('id', v_vendor.id,
                 'name', coalesce(nullif(v_vendor.business_name, ''), v_vendor.display_name),
                 'code', public.admin_short_code(v_vendor.id), 'user_id', v_vendor.user_id) end,
      'request', case when r.id is not null then jsonb_build_object('id', r.id, 'ref', public.request_reference(r.id, r.request_ref)) end,
      'booking', case when b.id is not null then jsonb_build_object('id', b.id, 'code', public.admin_short_code(b.id), 'status', b.status) end,
      'visit', case when ib.id is not null then jsonb_build_object('id', ib.id, 'code', public.admin_short_code(ib.id), 'state', ib.state) end,
      'lead', case when qt.lead_id is not null then (select jsonb_build_object('ref', l.public_ref)
                 from public.vendor_leads l where l.id = qt.lead_id) end,
      'quote', case when qt.id is not null then jsonb_build_object('version', qt.revision, 'status', qt.status,
                 'amount_minor', qt.amount_minor) end,
      'conversation_id', v_conversation),
    'payouts', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'status', o.status, 'stage', o.stage,
                  'method', o.handled_method,
                  'handled_by', case when o.handled_by_schedule then 'Scheduled run'
                                     when o.handled_by is null then null else public.admin_person_name(o.handled_by) end,
                  'reference', coalesce(o.manual_reference, o.reference), 'amount_minor', o.amount_minor,
                  'paid_at', o.paid_at, 'released_at', o.released_at) order by o.created_at)
                  from public.payouts o where o.payment_id = p.id), '[]'::jsonb),
    'refunds', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'covers', f.covers, 'status', f.status,
                  'amount_minor', f.amount_minor, 'reason_code', f.reason_code, 'approved_at', f.created_at,
                  'approved_by', coalesce(public.admin_person_name(coalesce(f.created_by,
                     (select q.decided_by from public.refund_requests q where q.refund_id = f.id limit 1))), 'AskAlert system'))
                  order by f.created_at)
                  from public.refunds f where f.payment_id = p.id), '[]'::jsonb),
    'provider', jsonb_build_object(
      'reference', p.provider_ref, 'tx_ref', p.tx_ref,
      'status', (select a.status from public.payment_attempts a where a.payment_id = p.id order by a.created_at desc limit 1),
      'events', coalesce((select jsonb_agg(jsonb_build_object('type', e.event_type, 'at', e.created_at,
                    'failed', e.error is not null) order by e.created_at)
                    from public.payment_events e where e.payment_id = p.id), '[]'::jsonb),
      'attempts', coalesce((select jsonb_agg(jsonb_build_object('status', a.status, 'at', a.created_at) order by a.created_at)
                    from public.payment_attempts a where a.payment_id = p.id), '[]'::jsonb),
      'failure', p.failed_reason),
    'timeline', v_timeline,
    'flags', jsonb_build_object(
      'fee_shortfall_minor', coalesce(p.fee_shortfall_minor, 0),
      'excess_minor', greatest(0, coalesce(p.processing_variance_minor, 0)),
      'variance_minor', coalesce(v_margin.variance_minor, p.processing_variance_minor, 0),
      'negative_margin', coalesce(v_margin.margin_minor < 0, false),
      'open_dispute', exists (select 1 from public.claims c where c.resolved_at is null and c.kind = 'dispute'
                                and (c.booking_id = b.id or c.inspection_booking_id = ib.id)),
      'report', exists (select 1 from public.conversation_abuse_reports x where x.conversation_id = v_conversation)
                or exists (select 1 from public.chat_mistake_reports x where x.conversation_id = v_conversation),
      'chat_held', exists (select 1 from public.moderation_reviews m where m.conversation_id = v_conversation
                             and m.mode_at_send = 'enforce' and m.state in ('pending_model', 'needs_person', 'blocked'))),
    'audit', coalesce((select jsonb_agg(jsonb_build_object('action', x.action, 'at', x.created_at,
                  'by', coalesce((select public.admin_person_name(pr.id) from public.profiles pr where pr.id::text = x.actor), 'System')))
                  from (select * from public.audit_log a
                         where a.record_id = p.id
                            or a.record_id in (select id from public.payouts where payment_id = p.id)
                            or a.record_id in (select id from public.refunds where payment_id = p.id)
                            or a.record_id in (select id from public.refund_attempts where payment_id = p.id)
                         order by a.created_at desc limit 50) x), '[]'::jsonb));
end;
$function$;

drop function if exists public.admin_payment_summary(uuid);
drop function if exists public.payment_page_summary(uuid);
drop function if exists public.admin_payment_money(uuid);
drop function if exists public.payment_page_money(uuid);
drop function if exists public.admin_payment_payouts(uuid);
drop function if exists public.payment_page_payouts(uuid);
drop function if exists public.admin_payment_refunds(uuid);
drop function if exists public.payment_page_refunds(uuid);
drop function if exists public.admin_payment_history(uuid);
drop function if exists public.payment_page_history(uuid);
drop function if exists public.payment_margin_for_ids(uuid[]);

drop index if exists public.audit_log_record_idx;
drop index if exists public.refunds_payment_idx;
drop index if exists public.refund_requests_payment_idx;
drop index if exists public.refund_requests_refund_idx;
drop index if exists public.payment_fee_events_payment_idx;
drop index if exists public.payments_parent_idx;
drop index if exists public.payments_inspection_booking_idx;
drop index if exists public.claims_booking_idx;
drop index if exists public.claims_inspection_booking_idx;
drop index if exists public.conversations_booking_idx;
drop index if exists public.moderation_reviews_conversation_idx;
