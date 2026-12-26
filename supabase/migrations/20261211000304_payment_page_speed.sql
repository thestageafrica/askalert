-- =============================================================================
-- 304: the admin payment page no longer times out.
--
-- Causes found (query, table, how matched, index):
--   margin flag   payment_margin_rows over ALL payments, then one kept; per row refunds(payment_id), payments(parent_payment_id),
--                 payment_fee_events(payment_id): no index                                        -> one payment, indexed
--   audit         audit_log by record_id OR three sub-selects: no index                           -> exact id list, indexed
--   names         profiles.id::text = audit_log.actor (audit list and "settled by"): text match   -> uuid match on the key
--   flags         claims(booking_id), moderation_reviews(conversation_id): no index               -> indexed
--   chat          conversations(booking_id): no index                                             -> indexed
--   timeline      refund_requests(payment_id), refunds(payment_id): no index                      -> indexed, newest 10 each
--   ledger, events, attempts, payout, invoices, chat reports, leads, people: already indexed; long lists now newest first.
-- The page is also split into five functions so one slow section cannot stop the rest.
-- =============================================================================

create index if not exists audit_log_record_idx on public.audit_log (record_id, created_at desc) where record_id is not null;
create index if not exists refunds_payment_idx on public.refunds (payment_id, created_at desc);
create index if not exists refund_requests_payment_idx on public.refund_requests (payment_id, requested_at desc);
create index if not exists refund_requests_refund_idx on public.refund_requests (refund_id) where refund_id is not null;
create index if not exists payment_fee_events_payment_idx on public.payment_fee_events (payment_id, created_at desc);
create index if not exists payments_parent_idx on public.payments (parent_payment_id) where parent_payment_id is not null;
create index if not exists payments_inspection_booking_idx on public.payments (inspection_booking_id);
create index if not exists claims_booking_idx on public.claims (booking_id);
create index if not exists claims_inspection_booking_idx on public.claims (inspection_booking_id);
create index if not exists conversations_booking_idx on public.conversations (booking_id) where booking_id is not null;
create index if not exists moderation_reviews_conversation_idx on public.moderation_reviews (conversation_id);

-- The same margin figures, for a chosen set of payments. The report over a period uses it too.
CREATE OR REPLACE FUNCTION public.payment_margin_for_ids(p_ids uuid[])
 RETURNS TABLE(payment_id uuid, purpose text, paid_at timestamp with time zone, variance_minor integer, uncovered boolean, margin_minor bigint)
 LANGUAGE sql
 STABLE SET search_path TO 'public'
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
revoke all on function public.payment_margin_for_ids(uuid[]) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.payment_margin_rows(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(payment_id uuid, purpose text, paid_at timestamp with time zone, variance_minor integer, uncovered boolean, margin_minor bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select m.* from public.payment_margin_for_ids(array(
    select p.id from public.payments p
     where p.purpose <> 'fee_topup'
       and ((p.paid_at >= p_from and p.paid_at < p_to)
            or exists (select 1 from public.payment_fee_events e where e.payment_id = p.id and e.created_at >= p_from and e.created_at < p_to)
            or exists (select 1 from public.payouts o where o.payment_id = p.id and (o.method = 'transfer' or o.manual_reference is not null or o.fee_snapshot is not null) and not public.payout_is_split(o.id)
                        and o.paid_at >= p_from and o.paid_at < p_to))
  )) m;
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
          join public.profiles pr on pr.id = case when a.actor ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then a.actor::uuid end
         where a.action = 'payment_marked_settled' and a.record_id = p.id
         order by a.created_at limit 1), 'Staff')
      else 'Flutterwave' end,
    'waiting', public.payout_awaits_settlement(p.id))
    from public.payments p where p.id = p_payment_id and (public.is_admin() or public.is_service_role());
$function$;

create or replace function public.payment_page_summary(p_payment_id uuid)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  p public.payments;
  parent public.payments;
  b public.bookings;
  ib public.inspection_bookings;
  r public.requests;
  qt public.quotes;
  v_vendor public.vendor_profiles;
  v_conversation uuid;
  v_margin record;
begin
  select * into p from public.payments where id = p_payment_id;
  if not found then
    return null;
  end if;
  select * into parent from public.payments where id = p.parent_payment_id;
  select * into ib from public.inspection_bookings where id = coalesce(p.inspection_booking_id, parent.inspection_booking_id);
  select * into b from public.bookings where id = coalesce(p.booking_id, parent.booking_id, ib.booking_id);
  select * into r from public.requests where id = public.admin_payment_request_id(p.id);
  select * into qt from public.quotes where id = coalesce(b.quote_id, ib.quote_id);
  select * into v_vendor from public.vendor_profiles where id = p.vendor_profile_id;
  if b.id is not null then
    select c.id into v_conversation from public.conversations c where c.booking_id = b.id order by c.updated_at desc limit 1;
  else
    select c.id into v_conversation from public.conversations c where c.request_id = r.id order by c.updated_at desc limit 1;
  end if;
  select * into v_margin from public.payment_margin_for_ids(array[p.id]) m;

  return jsonb_build_object(
    'header', public.admin_payment_row(p) || jsonb_build_object('verified_at', p.verified_at),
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
    'flags', jsonb_build_object(
      'fee_shortfall_minor', coalesce(p.fee_shortfall_minor, 0),
      'excess_minor', greatest(0, coalesce(p.processing_variance_minor, 0)),
      'variance_minor', coalesce(v_margin.variance_minor, p.processing_variance_minor, 0),
      'negative_margin', coalesce(v_margin.margin_minor < 0, false),
      'open_dispute', exists (select 1 from public.claims c where c.booking_id = b.id and c.kind = 'dispute' and c.resolved_at is null)
                      or exists (select 1 from public.claims c where c.inspection_booking_id = ib.id and c.kind = 'dispute' and c.resolved_at is null),
      'report', exists (select 1 from public.conversation_abuse_reports x where x.conversation_id = v_conversation)
                or exists (select 1 from public.chat_mistake_reports x where x.conversation_id = v_conversation),
      'chat_held', exists (select 1 from public.moderation_reviews m where m.conversation_id = v_conversation
                             and m.mode_at_send = 'enforce' and m.state in ('pending_model', 'needs_person', 'blocked'))));
end;
$$;
revoke all on function public.payment_page_summary(uuid) from public, anon, authenticated;

create or replace function public.payment_page_money(p_payment_id uuid)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  p public.payments;
  v_fee_fixed integer := 0;
  v_fee_round integer := 0;
  v_unrounded bigint;
  v_settle jsonb;
begin
  select * into p from public.payments where id = p_payment_id;
  if not found then
    return null;
  end if;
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

  v_settle := public.payment_settlement_info(p.id);
  return jsonb_build_object(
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
                            from (select * from public.ledger_entries e where e.payment_id = p.id order by e.created_at desc limit 100) l), '[]'::jsonb),
      'documents', coalesce((select jsonb_agg(jsonb_build_object('kind', d.kind, 'number', d.number) order by d.kind, d.number) from (
                    select 'invoice' as kind, p.invoice_number as number where p.invoice_number is not null
                    union select 'receipt', p.receipt_number where p.receipt_number is not null
                    union select 'credit note', p.credit_note_number where p.credit_note_number is not null
                    union select i.kind, i.invoice_number from public.invoices i where i.payment_id = p.id) d), '[]'::jsonb)));
end;
$$;
revoke all on function public.payment_page_money(uuid) from public, anon, authenticated;

create or replace function public.payment_page_payouts(p_payment_id uuid)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  p public.payments;
begin
  select * into p from public.payments where id = p_payment_id;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'payouts', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'status', o.status, 'stage', o.stage,
                  'method', o.handled_method,
                  'handled_by', case when o.handled_by_schedule then 'Scheduled run'
                                     when o.handled_by is null then null else public.admin_person_name(o.handled_by) end,
                  'reference', coalesce(o.manual_reference, o.reference), 'amount_minor', o.amount_minor,
                  'paid_at', o.paid_at, 'released_at', o.released_at) order by o.created_at)
                  from public.payouts o where o.payment_id = p.id), '[]'::jsonb));
end;
$$;
revoke all on function public.payment_page_payouts(uuid) from public, anon, authenticated;

create or replace function public.payment_page_refunds(p_payment_id uuid)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  p public.payments;
begin
  select * into p from public.payments where id = p_payment_id;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'refunds', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'covers', f.covers, 'status', f.status,
                  'amount_minor', f.amount_minor, 'reason_code', f.reason_code, 'approved_at', f.created_at,
                  'approved_by', coalesce(public.admin_person_name(coalesce(f.created_by,
                     (select q.decided_by from public.refund_requests q where q.refund_id = f.id limit 1))), 'AskAlert system'))
                  order by f.created_at)
                  from (select * from public.refunds x where x.payment_id = p.id order by x.created_at desc limit 20) f), '[]'::jsonb));
end;
$$;
revoke all on function public.payment_page_refunds(uuid) from public, anon, authenticated;

create or replace function public.payment_page_history(p_payment_id uuid)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  p public.payments;
  v_settle jsonb;
  v_timeline jsonb;
  v_ids uuid[];
begin
  select * into p from public.payments where id = p_payment_id;
  if not found then
    return null;
  end if;
  v_settle := public.payment_settlement_info(p.id);
  select coalesce(jsonb_agg(jsonb_build_object('step', t.step, 'at', t.at, 'by', t.by) order by t.at, t.n), '[]'::jsonb)
    into v_timeline from (
      select 1 as n, 'Created' as step, p.created_at as at, public.admin_person_name(p.buyer_user_id) as by
      union all select 2, 'Paid', p.paid_at, 'Buyer, through ' || case when p.provider = 'sandbox' then 'Sandbox' else initcap(p.provider) end
      union all select 3, 'Verified', p.verified_at, 'AskAlert server check'
      union all select 4, 'Ledger posted', (select e.created_at from public.ledger_entries e where e.payment_id = p.id order by e.created_at limit 1), 'AskAlert system'
      union all select 5, 'Settled', p.settled_at, v_settle->>'settled_by'
      union all select 6, 'Payout released', o.released_at,
                       case when o.handled_by_schedule then 'Scheduled run' else public.admin_person_name(o.released_by) end
                  from public.payouts o where o.payment_id = p.id
      union all select 7, 'Payout paid', o.paid_at,
                       case when o.handled_by_schedule then 'Scheduled run'
                            else coalesce(public.admin_person_name(coalesce(o.manual_paid_by, o.handled_by)), 'Not recorded') end
                  from public.payouts o where o.payment_id = p.id
      union all select 8, 'Refund asked for', q.requested_at, 'AskAlert system' from (select * from public.refund_requests x where x.payment_id = p.id order by x.requested_at desc limit 10) q
      union all select 9, 'Refund request decided: ' || q.status, q.decided_at, public.admin_person_name(q.decided_by)
                  from (select * from public.refund_requests x where x.payment_id = p.id order by x.requested_at desc limit 10) q
      union all select 10, 'Refund approved', f.created_at, public.admin_person_name(f.created_by) from (select * from public.refunds x where x.payment_id = p.id order by x.created_at desc limit 10) f
      union all select 11, 'Refund send started', a.created_at, public.admin_person_name(a.requested_by)
                  from (select * from public.refund_attempts x where x.payment_id = p.id order by x.created_at desc limit 10) a
      union all select 12, 'Refund ' || a.state, a.finished_at, 'Payment provider or staff' from (select * from public.refund_attempts x where x.payment_id = p.id order by x.created_at desc limit 10) a
      union all select 13, initcap(replace(e.kind, '_', ' ')) || ' recorded', e.created_at, public.admin_person_name(e.created_by)
                  from (select * from public.payment_fee_events x where x.payment_id = p.id order by x.created_at desc limit 10) e
    ) t where t.at is not null;

  v_ids := array[p.id]
    || array(select o.id from public.payouts o where o.payment_id = p.id)
    || array(select f.id from public.refunds f where f.payment_id = p.id order by f.created_at desc limit 20)
    || array(select a.id from public.refund_attempts a where a.payment_id = p.id order by a.created_at desc limit 20);

  return jsonb_build_object(
    'provider', jsonb_build_object(
      'reference', p.provider_ref, 'tx_ref', p.tx_ref,
      'status', (select a.status from public.payment_attempts a where a.payment_id = p.id order by a.created_at desc limit 1),
      'events', coalesce((select jsonb_agg(jsonb_build_object('type', e.event_type, 'at', e.created_at,
                    'failed', e.error is not null) order by e.created_at) from (select * from public.payment_events x where x.payment_id = p.id order by x.created_at desc limit 20) e), '[]'::jsonb),
      'attempts', coalesce((select jsonb_agg(jsonb_build_object('status', a.status, 'at', a.created_at) order by a.created_at)
                    from (select * from public.payment_attempts x where x.payment_id = p.id order by x.created_at desc limit 20) a), '[]'::jsonb),
      'failure', p.failed_reason),
    'timeline', v_timeline,
    'audit', coalesce((select jsonb_agg(jsonb_build_object('action', x.action, 'at', x.created_at,
                  'by', coalesce(case when x.actor ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
                          (select public.admin_person_name(pr.id) from public.profiles pr where pr.id = x.actor::uuid) end, 'System'))
                  order by x.created_at desc)
                  from (select h.action, h.actor, h.created_at
                          from unnest(v_ids) as i(id)
                         cross join lateral (select a.action, a.actor, a.created_at from public.audit_log a
                                              where a.record_id = i.id order by a.created_at desc limit 20) h
                         order by h.created_at desc limit 20) x), '[]'::jsonb));
end;
$$;
revoke all on function public.payment_page_history(uuid) from public, anon, authenticated;

create or replace function public.admin_payment_summary(p_payment_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  v := public.payment_page_summary(p_payment_id);
  if v is not null then
    perform public.staff_read_record('payment_record', p_payment_id);
  end if;
  return v;
end;
$$;
revoke all on function public.admin_payment_summary(uuid) from public, anon;
grant execute on function public.admin_payment_summary(uuid) to authenticated, service_role;

create or replace function public.admin_payment_money(p_payment_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return public.payment_page_money(p_payment_id);
end;
$$;
revoke all on function public.admin_payment_money(uuid) from public, anon;
grant execute on function public.admin_payment_money(uuid) to authenticated, service_role;

create or replace function public.admin_payment_payouts(p_payment_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return public.payment_page_payouts(p_payment_id);
end;
$$;
revoke all on function public.admin_payment_payouts(uuid) from public, anon;
grant execute on function public.admin_payment_payouts(uuid) to authenticated, service_role;

create or replace function public.admin_payment_refunds(p_payment_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return public.payment_page_refunds(p_payment_id);
end;
$$;
revoke all on function public.admin_payment_refunds(uuid) from public, anon;
grant execute on function public.admin_payment_refunds(uuid) to authenticated, service_role;

create or replace function public.admin_payment_history(p_payment_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  v := public.payment_page_history(p_payment_id);
  if v is not null then
    perform public.staff_read_record('payment_record', p_payment_id);
  end if;
  return v;
end;
$$;
revoke all on function public.admin_payment_history(uuid) from public, anon;
grant execute on function public.admin_payment_history(uuid) to authenticated, service_role;

-- The one-call page (older screens) is now the five sections put together.
create or replace function public.admin_payment_page_unrecorded(p_payment_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return public.payment_page_summary(p_payment_id) || public.payment_page_money(p_payment_id)
    || public.payment_page_payouts(p_payment_id) || public.payment_page_refunds(p_payment_id) || public.payment_page_history(p_payment_id);
end;
$$;
