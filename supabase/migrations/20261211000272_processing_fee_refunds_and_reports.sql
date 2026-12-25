-- =============================================================================
-- Migration 272: processing fee refunds, chargebacks, the margin report and the rule shown before paying.
--
--   * Refunds of the price never include the fee line. A fee refund is its own refunds row (covers = 'processing_fee'),
--     made by the admin setting for the reason: never (default), always, or when the provider returns its fee.
--   * Shortfall cancellations and excess adjustments are decided in the existing refund queue.
--   * Chargebacks are recorded against the payment and count against its margin.
-- Down: supabase/rollbacks/20261211000272_processing_fee_refunds_and_reports.down.sql
-- =============================================================================

alter table public.refunds add column if not exists covers text not null default 'price' check (covers in ('price', 'processing_fee'));

-- Only price refunds count against the price, both when a refund is sized and when a payment's status is set.
do $do$
declare
  v_def text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.booking_refund_amount(public.payments, text, integer)'::regprocedure);
  v_new := replace(v_def, 'where r.payment_id = p_pay.id and', 'where r.payment_id = p_pay.id and r.covers = ''price'' and');
  if v_new = v_def then raise exception 'booking_refund_amount did not match'; end if;
  execute v_new;
  v_def := pg_get_functiondef('public.service_complete_refund(uuid, text)'::regprocedure);
  v_new := replace(v_def, 'where payment_id = v_pay.id and status = ''succeeded'';',
    'where payment_id = v_pay.id and status = ''succeeded'' and covers = ''price'';');
  if v_new = v_def then raise exception 'service_complete_refund did not match'; end if;
  execute v_new;
end $do$;

alter function public.service_complete_refund(uuid, text) rename to service_complete_refund_pre272;

create or replace function public.service_complete_refund(p_refund_id uuid, p_provider_ref text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  r public.refunds;
  p public.payments;
  v_group uuid := gen_random_uuid();
begin
  select * into r from public.refunds where id = p_refund_id for update;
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
  if p.buyer_user_id is not null then
    perform public.notify(p_user_id := p.buyer_user_id::text, p_mode := 'buyer', p_event_key := 'payment.refund',
      p_params := jsonb_build_object('amount', public.format_naira_minor(r.amount_minor), 'reference', coalesce(p.receipt_number, p.pay_number, '')),
      p_deep_link := '/app/invoices/', p_dedupe_key := 'payment.refund:' || r.id::text);
  end if;
  return jsonb_build_object('ok', true, 'idempotent', false, 'refund_id', r.id, 'amount_minor', r.amount_minor);
end;
$$;
revoke all on function public.service_complete_refund(uuid, text) from public, anon, authenticated;
grant execute on function public.service_complete_refund(uuid, text) to service_role;

create or replace function public.processing_refund_reason(p_reason_code text)
returns text
language sql immutable set search_path = public
as $$
  select case
    when p_reason_code in ('buyer_cancel_early', 'buyer_cancel_late') then 'buyer_cancels'
    when p_reason_code in ('vendor_no_show', 'vendor_cancelled', 'no_job_price', 'wrong_person', 'visit_unresolved') then 'vendor_fails'
    when p_reason_code = 'admin_goodwill' then 'askalert_error'
    when p_reason_code = 'dispute_resolution' then 'dispute'
  end;
$$;
revoke all on function public.processing_refund_reason(text) from public, anon, authenticated;
grant execute on function public.processing_refund_reason(text) to service_role;

-- The fee refund that goes with a price refund: the same share of the fee line as of the price, once.
create or replace function public.add_processing_fee_refund(p_payment_id uuid, p_price_refund_minor integer, p_reason_code text, p_by uuid)
returns uuid
language plpgsql security definer set search_path = public
as $$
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
$$;
revoke all on function public.add_processing_fee_refund(uuid, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.add_processing_fee_refund(uuid, integer, text, uuid) to service_role;

create or replace function public.refunds_apply_processing_policy()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_policy text;
begin
  if new.covers = 'price' and new.status <> 'failed' then
    select p.processing_snapshot->'refund_policy'->>public.processing_refund_reason(new.reason_code)
      into v_policy from public.payments p where p.id = new.payment_id;
    if v_policy = 'always' then
      perform public.add_processing_fee_refund(new.payment_id, new.amount_minor, new.reason_code, new.created_by);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.refunds_apply_processing_policy() from public, anon, authenticated;
drop trigger if exists refunds_processing_policy on public.refunds;
create trigger refunds_processing_policy after insert on public.refunds
  for each row execute function public.refunds_apply_processing_policy();

-- "Only when the provider returns its fee": an admin says it did.
create or replace function public.admin_record_provider_fee_returned(p_payment_id uuid, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  r record;
  v_n integer := 0;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  for r in select f.amount_minor, f.reason_code from public.refunds f
            join public.payments p on p.id = f.payment_id
           where f.payment_id = p_payment_id and f.covers = 'price' and f.status <> 'failed'
             and p.processing_snapshot->'refund_policy'->>public.processing_refund_reason(f.reason_code) = 'provider_returns'
  loop
    if public.add_processing_fee_refund(p_payment_id, r.amount_minor, r.reason_code, auth.uid()) is not null then
      v_n := v_n + 1;
    end if;
  end loop;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'provider_fee_returned', 'payments', p_payment_id, jsonb_build_object('reason', left(btrim(p_reason), 500), 'refunds', v_n));
  return jsonb_build_object('ok', true, 'refunds', v_n);
end;
$$;
revoke all on function public.admin_record_provider_fee_returned(uuid, text) from public, anon;
grant execute on function public.admin_record_provider_fee_returned(uuid, text) to authenticated, service_role;

-- Shortfall and excess requests are approved in the same queue; they are not price refunds.
alter function public.admin_decide_refund_request(uuid, text, text) rename to admin_decide_refund_request_pre272;
revoke all on function public.admin_decide_refund_request_pre272(uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_decide_refund_request_pre272(uuid, text, text) to service_role;

create or replace function public.admin_decide_refund_request(p_request_id uuid, p_outcome text, p_note text default '')
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  q public.refund_requests;
  v_note text := btrim(coalesce(p_note, ''));
  v_id uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into q from public.refund_requests where id = p_request_id for update;
  if q.id is null or q.reason_code not in ('fee_shortfall_cancel', 'processing_fee_adjustment') then
    return public.admin_decide_refund_request_pre272(p_request_id, p_outcome, p_note);
  end if;
  if p_outcome not in ('approve', 'reject') then
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;
  if char_length(v_note) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if q.status <> 'pending' then
    raise exception 'request_not_pending' using errcode = '22023';
  end if;
  if p_outcome = 'approve' then
    insert into public.refunds (payment_id, amount_minor, kind, status, reason, reason_code, created_by, covers)
    values (q.payment_id, q.amount_minor, 'partial', 'processing', left(v_note, 500), q.reason_code, auth.uid(), 'processing_fee')
    returning id into v_id;
  end if;
  update public.refund_requests
     set status = case when p_outcome = 'approve' then 'approved' else 'rejected' end, refund_id = v_id,
         decided_by = auth.uid(), decided_at = timezone('utc', now()), decision_note = left(v_note, 500)
   where id = q.id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'refund_request_' || p_outcome, 'refund_requests', q.id,
          jsonb_build_object('amount_minor', q.amount_minor, 'reason_code', q.reason_code));
  return jsonb_build_object('ok', true, 'refund', case when v_id is null then null else jsonb_build_object('refund_id', v_id) end);
end;
$$;
revoke all on function public.admin_decide_refund_request(uuid, text, text) from public, anon;
grant execute on function public.admin_decide_refund_request(uuid, text, text) to authenticated, service_role;

create or replace function public.admin_record_chargeback(
  p_payment_id uuid, p_amount_minor integer, p_fee_minor integer, p_provider_ref text, p_note text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_amount_minor is null or p_amount_minor < 0 or coalesce(p_fee_minor, 0) < 0 or p_amount_minor > 1000000000
     or coalesce(p_fee_minor, 0) > 100000000 then
    raise exception 'out_of_bounds: amount' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_note, ''))) < 5 or char_length(btrim(coalesce(p_provider_ref, ''))) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  insert into public.payment_fee_events (payment_id, kind, amount_minor, fee_minor, ref, note, created_by)
  values (p_payment_id, 'chargeback', p_amount_minor, coalesce(p_fee_minor, 0), left(btrim(p_provider_ref), 100), left(btrim(p_note), 500), auth.uid())
  on conflict (payment_id, kind, ref) where ref is not null do nothing
  returning id into v_id;
  if v_id is not null then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, 'chargeback_recorded', 'payments', p_payment_id,
            jsonb_build_object('amount_minor', p_amount_minor, 'fee_minor', coalesce(p_fee_minor, 0)));
  end if;
  return jsonb_build_object('ok', true, 'recorded', v_id is not null);
end;
$$;
revoke all on function public.admin_record_chargeback(uuid, integer, integer, text, text) from public, anon;
grant execute on function public.admin_record_chargeback(uuid, integer, integer, text, text) to authenticated, service_role;

-- margin = commission kept + staged fee + fee line collected - provider cost - stamp duty - fee refunds - chargebacks
create or replace function public.payment_margin_rows(p_from timestamptz, p_to timestamptz)
returns table (payment_id uuid, purpose text, paid_at timestamptz, variance_minor integer, uncovered boolean, margin_minor bigint)
language sql stable security definer set search_path = public
as $$
  with base as (
    select p.* from public.payments p
     where p.purpose <> 'fee_topup'
       and ((p.paid_at >= p_from and p.paid_at < p_to)
            or exists (select 1 from public.payment_fee_events e where e.payment_id = p.id and e.created_at >= p_from and e.created_at < p_to))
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
      coalesce((b.processing_snapshot->>'tolerance_minor')::integer, 100) as tolerance,
      exists (select 1 from public.payment_fee_events e where e.payment_id = b.id and e.kind = 'shortfall_cancelled') as cancelled
    from base b
  )
  select id, purpose, paid_at, processing_variance_minor,
         coalesce(processing_variance_minor < -tolerance, false) and not cancelled,
         case when cancelled then 0 else kept + line + topup - cost - stamp - fee_refunds - lost end
    from figures;
$$;
revoke all on function public.payment_margin_rows(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.payment_margin_rows(timestamptz, timestamptz) to service_role;

create or replace function public.admin_payment_margin_report(p_from timestamptz default null, p_to timestamptz default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_to timestamptz := coalesce(p_to, timezone('utc', now()) + interval '1 minute');
  v_from timestamptz := coalesce(p_from, coalesce(p_to, timezone('utc', now())) - interval '30 days');
begin
  if not public.is_admin() then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'variance_total_minor', coalesce(sum(variance_minor), 0),
      'variance', coalesce(jsonb_agg(to_jsonb(m) order by paid_at desc) filter (where variance_minor <> 0), '[]'::jsonb),
      'uncovered', coalesce(jsonb_agg(to_jsonb(m) order by paid_at desc) filter (where uncovered), '[]'::jsonb),
      'negative_margin', coalesce(jsonb_agg(to_jsonb(m) order by margin_minor) filter (where margin_minor < 0), '[]'::jsonb))
    from public.payment_margin_rows(v_from, v_to) m);
end;
$$;
revoke all on function public.admin_payment_margin_report(timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_payment_margin_report(timestamptz, timestamptz) to authenticated, service_role;

create or replace function public.payment_margin_daily_notice()
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_uncovered integer;
  v_negative integer;
begin
  select count(*) filter (where uncovered), count(*) filter (where margin_minor < 0) into v_uncovered, v_negative
    from public.payment_margin_rows(timezone('utc', now()) - interval '24 hours', timezone('utc', now()) + interval '1 minute');
  if v_uncovered = 0 and v_negative = 0 then
    return false;
  end if;
  perform public.notify_admins('system', 'Payments to check in the Fees report',
    format('Last 24 hours: %s where the fee line did not cover the fee, %s with a negative margin.', v_uncovered, v_negative),
    'payment', null, '/reports/fees/', 'payment_margin:' || to_char(timezone('utc', now()), 'YYYY-MM-DD'), 'all', null, 'admin_operations');
  return true;
end;
$$;
revoke all on function public.payment_margin_daily_notice() from public, anon, authenticated;
grant execute on function public.payment_margin_daily_notice() to service_role;
do $do$ begin
  perform cron.schedule('askalert-payment-margin-notice', '5 6 * * *', $job$select public.payment_margin_daily_notice();$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end $do$;

-- The rule about the fee, in the list the buyer reads before paying.
alter function public.get_refund_rules(uuid, uuid) rename to get_refund_rules_pre272;
revoke all on function public.get_refund_rules_pre272(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_refund_rules_pre272(uuid, uuid) to service_role;

create or replace function public.processing_refund_sentence(p_policy jsonb)
returns text
language sql immutable set search_path = public
as $$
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
$$;
revoke all on function public.processing_refund_sentence(jsonb) from public, anon, authenticated;
grant execute on function public.processing_refund_sentence(jsonb) to service_role;

create or replace function public.get_refund_rules(p_payment_id uuid default null, p_quote_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  -- The older function checks who is asking.
  v jsonb := public.get_refund_rules_pre272(p_payment_id, p_quote_id);
  v_snapshot jsonb;
  v_rates public.rate_settings;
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
    v := jsonb_set(v, '{rules}', (v->'rules') || to_jsonb(public.processing_refund_sentence(v_snapshot->'refund_policy')));
  end if;
  return v;
end;
$$;
revoke all on function public.get_refund_rules(uuid, uuid) from public, anon;
grant execute on function public.get_refund_rules(uuid, uuid) to authenticated, service_role;
