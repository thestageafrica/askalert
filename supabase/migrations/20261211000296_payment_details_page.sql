-- =============================================================================
-- One admin page per payment: the page itself, the list search, and the links back to it.
-- Never returns card data, bank account numbers, raw webhook payloads, budgets or message text.
-- Settle, chargeback and fee-returned become super admin only.
-- Down: supabase/rollbacks/20261211000296_payment_details_page.down.sql
-- =============================================================================

-- A code a person can read out, for records that have no ID of their own.
create or replace function public.admin_short_code(p_id uuid)
returns text
language sql immutable set search_path = public
as $$ select upper(left(replace(p_id::text, '-', ''), 8)); $$;
revoke all on function public.admin_short_code(uuid) from public, anon, authenticated;

create or replace function public.admin_person_name(p_id uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select case when p_id is null then null
              else coalesce((select nullif(btrim(display_name), '') from public.profiles where id = p_id), 'No name') end;
$$;
revoke all on function public.admin_person_name(uuid) from public, anon, authenticated;

-- The request a payment belongs to, if any. A top-up follows the payment it tops up.
create or replace function public.admin_payment_request_id(p_payment_id uuid)
returns uuid
language sql stable security definer set search_path = public
as $$
  select coalesce(
           (select m.request_id from public.bookings b join public.missions m on m.id = b.mission_id
             where b.id = coalesce(p.booking_id, parent.booking_id)),
           (select i.request_id from public.inspection_bookings i
             where i.id = coalesce(p.inspection_booking_id, parent.inspection_booking_id)))
    from public.payments p
    left join public.payments parent on parent.id = p.parent_payment_id
   where p.id = p_payment_id;
$$;
revoke all on function public.admin_payment_request_id(uuid) from public, anon, authenticated;

create or replace function public.admin_payment_row(p public.payments)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'id', p.id, 'reference', coalesce(p.pay_number, public.admin_short_code(p.id)), 'purpose', p.purpose, 'status', p.status,
    'amount_minor', p.amount_minor, 'total_minor', p.amount_minor + p.processing_fee_minor, 'currency', p.currency,
    'provider', case when p.mode = 'sandbox' or p.provider = 'sandbox' then 'Sandbox' else initcap(p.provider) end,
    'tx_ref', p.tx_ref, 'failed_reason', p.failed_reason, 'created_at', p.created_at, 'paid_at', p.paid_at,
    'invoice_number', p.invoice_number, 'buyer_name', public.admin_person_name(p.buyer_user_id),
    'vendor_name', (select coalesce(nullif(v.business_name, ''), v.display_name) from public.vendor_profiles v where v.id = p.vendor_profile_id),
    'request_ref', (select public.request_reference(r.id, r.request_ref) from public.requests r
                     where r.id = public.admin_payment_request_id(p.id)));
$$;
revoke all on function public.admin_payment_row(public.payments) from public, anon, authenticated;

create or replace function public.admin_search_payments(p_search text default null, p_status text default null, p_limit integer default 100)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_like text;
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  v_like := nullif(btrim(coalesce(p_search, '')), '');
  if v_like is not null then
    v_like := '%' || replace(replace(replace(v_like, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  with found as (
    select p.id, p.created_at, public.admin_payment_row(p) as r
      from public.payments p
     where (p_status is null or p.status = p_status)
       and (v_like is null
            or p.id::text ilike v_like or p.pay_number ilike v_like or p.tx_ref ilike v_like
            or p.invoice_number ilike v_like or p.receipt_number ilike v_like
            or exists (select 1 from public.invoices i where i.payment_id = p.id and i.invoice_number ilike v_like)
            or exists (select 1 from public.profiles pr where pr.id = p.buyer_user_id and pr.display_name ilike v_like)
            or exists (select 1 from public.vendor_profiles vp where vp.id = p.vendor_profile_id
                        and (vp.business_name ilike v_like or vp.display_name ilike v_like))
            or exists (select 1 from public.requests q where q.id = public.admin_payment_request_id(p.id)
                        and public.request_reference(q.id, q.request_ref) ilike v_like))
  )
  select jsonb_build_object('total', (select count(*) from found), 'rows', coalesce((
           select jsonb_agg(x.r order by x.created_at desc)
             from (select r, created_at from found order by created_at desc limit greatest(1, least(coalesce(p_limit, 100), 200))) x), '[]'::jsonb))
    into v;
  return v;
end;
$$;
revoke all on function public.admin_search_payments(text, text, integer) from public, anon;
grant execute on function public.admin_search_payments(text, text, integer) to authenticated, service_role;

-- The payments behind other admin screens: {id: [payment, ...]}.
create or replace function public.admin_payment_links(p_kind text, p_ids uuid[])
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_kind = 'recent_visit_fees' then
    return jsonb_build_object('recent', coalesce((
      select jsonb_agg(public.admin_payment_row(p) order by p.created_at desc)
        from public.payments p
       where p.id in (select id from public.payments where purpose = 'inspection_fee' order by created_at desc limit 20)), '[]'::jsonb));
  end if;
  if p_kind not in ('request', 'booking', 'user', 'vendor', 'payout') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  select coalesce(jsonb_object_agg(k.key, k.rows), '{}'::jsonb) into v from (
    select i.key, (select jsonb_agg(public.admin_payment_row(p) order by p.created_at desc)
                     from public.payments p
                    where p.id in (
                      select q.id from public.payments q
                       where case p_kind
                               when 'booking' then q.booking_id = i.key or q.inspection_booking_id = i.key
                               when 'user' then q.buyer_user_id = i.key
                               when 'vendor' then q.vendor_profile_id = i.key
                               when 'payout' then q.id = (select o.payment_id from public.payouts o where o.id = i.key)
                               else public.admin_payment_request_id(q.id) = i.key end
                       order by q.created_at desc limit 50)) as rows
      from unnest(p_ids[1:200]) as i(key)
  ) k where k.rows is not null;
  return v;
end;
$$;
revoke all on function public.admin_payment_links(text, uuid[]) from public, anon;
grant execute on function public.admin_payment_links(text, uuid[]) to authenticated, service_role;

create or replace function public.admin_payment_page(p_payment_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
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
$$;
revoke all on function public.admin_payment_page(uuid) from public, anon;
grant execute on function public.admin_payment_page(uuid) to authenticated, service_role;

-- "Check with the provider": records who asked and why. reconcile-payment calls this before it looks.
create or replace function public.admin_request_provider_check(p_payment_id uuid, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if not exists (select 1 from public.payments where id = p_payment_id) then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'payment_provider_check', 'payments', p_payment_id, jsonb_build_object('reason', left(btrim(p_reason), 500)));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_request_provider_check(uuid, text) from public, anon;
grant execute on function public.admin_request_provider_check(uuid, text) to authenticated, service_role;

-- The three money records are for a super admin. The existing functions still do the work.
alter function public.admin_mark_payment_settled(uuid, text) rename to admin_mark_payment_settled_pre296;
alter function public.admin_record_chargeback(uuid, integer, integer, text, text) rename to admin_record_chargeback_pre296;
alter function public.admin_record_provider_fee_returned(uuid, text) rename to admin_record_provider_fee_returned_pre296;
revoke all on function public.admin_mark_payment_settled_pre296(uuid, text) from public, anon, authenticated;
revoke all on function public.admin_record_chargeback_pre296(uuid, integer, integer, text, text) from public, anon, authenticated;
revoke all on function public.admin_record_provider_fee_returned_pre296(uuid, text) from public, anon, authenticated;

create or replace function public.admin_mark_payment_settled(p_payment_id uuid, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return public.admin_mark_payment_settled_pre296(p_payment_id, p_reason);
end;
$$;

create or replace function public.admin_record_chargeback(
  p_payment_id uuid, p_amount_minor integer, p_fee_minor integer, p_provider_ref text, p_note text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return public.admin_record_chargeback_pre296(p_payment_id, p_amount_minor, p_fee_minor, p_provider_ref, p_note);
end;
$$;

create or replace function public.admin_record_provider_fee_returned(p_payment_id uuid, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return public.admin_record_provider_fee_returned_pre296(p_payment_id, p_reason);
end;
$$;

revoke all on function public.admin_mark_payment_settled(uuid, text) from public, anon;
revoke all on function public.admin_record_chargeback(uuid, integer, integer, text, text) from public, anon;
revoke all on function public.admin_record_provider_fee_returned(uuid, text) from public, anon;
grant execute on function public.admin_mark_payment_settled(uuid, text) to authenticated, service_role;
grant execute on function public.admin_record_chargeback(uuid, integer, integer, text, text) to authenticated, service_role;
grant execute on function public.admin_record_provider_fee_returned(uuid, text) to authenticated, service_role;
