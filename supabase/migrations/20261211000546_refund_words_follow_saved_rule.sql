-- Every text about refunds and the payment processing fee follows one rule: the one saved on the payment when it was made.
--   * the rule in force is saved on each new payment (processing_snapshot.fee_back) and a later change does not touch it
--   * the amount in a text comes from the same functions that make the refund lines
-- No amount, rate, default or switch changes. Until now the live setting was read when the refund was made.
-- Down: supabase/rollbacks/20261211000546_refund_words_follow_saved_rule.down.sql

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('546', p_sig, p_pairs);
$$;

-- ---------------------------------------------------------------------------
-- The rule
-- ---------------------------------------------------------------------------
-- What a payment made now would save. Plans have their own setting; everything else follows "Refund includes the processing fee".
create function public.fee_back_now(p_purpose text) returns boolean
language sql stable security definer set search_path = public as $$
  select case when p_purpose in ('plan', 'buyer_starter', 'vendor_pro') then coalesce(public.plan_setting('refund_return_fee'), 0) = 1
    else coalesce((select s.include_processing_fee from public.refund_send_settings s where s.id = 'default'), false) end;
$$;
revoke all on function public.fee_back_now(text) from public, anon, authenticated;

-- 'always', 'never' or 'provider_returns', for one payment and one reason.
create function public.payment_fee_rule(p_snapshot jsonb, p_purpose text, p_reason_code text) returns text
language sql stable security definer set search_path = public as $$
  select case when coalesce((p_snapshot->>'fee_back')::boolean, public.fee_back_now(p_purpose)) then 'always'
    when p_purpose in ('plan', 'buyer_starter', 'vendor_pro') then 'never'
    else coalesce(p_snapshot->'refund_policy'->>public.processing_refund_reason(p_reason_code), 'never') end;
$$;
revoke all on function public.payment_fee_rule(jsonb, text, text) from public, anon, authenticated;

select pg_temp.patch('public.payments_take_processing_snapshot()', array[
  $a$  return new;$a$, $a$  if new.processing_snapshot is not null and not new.processing_snapshot ? 'fee_back' then
    new.processing_snapshot := new.processing_snapshot || jsonb_build_object('fee_back', public.fee_back_now(new.purpose));
  end if;
  return new;$a$]);

-- Payments that exist get the rule that was in force when they were made. The setting started as on; each change is in the audit log.
alter table public.payments disable trigger payments_set_updated_at;
update public.payments p
   set processing_snapshot = p.processing_snapshot || jsonb_build_object('fee_back', case
     when p.purpose in ('plan', 'buyer_starter', 'vendor_pro') then public.fee_back_now(p.purpose)
     else coalesce((select (a.payload->>'include_processing_fee')::boolean from public.audit_log a
                     where a.action = 'refund_send_settings_changed' and a.created_at <= p.created_at order by a.created_at desc limit 1),
                   case when exists (select 1 from public.audit_log a where a.action = 'refund_send_settings_changed') then true
                        else public.fee_back_now(p.purpose) end) end)
 where p.processing_snapshot is not null and not p.processing_snapshot ? 'fee_back';
alter table public.payments enable trigger payments_set_updated_at;

create or replace function public.refunds_apply_processing_policy() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_policy text;
  v_two integer;
begin
  if new.covers = 'price' and new.status <> 'failed' then
    v_two := public.add_two_part_fee_refund(new.id);
    select public.payment_fee_rule(p.processing_snapshot, p.purpose, new.reason_code) into v_policy from public.payments p where p.id = new.payment_id;
    if v_policy = 'always' then
      perform public.add_processing_fee_refund(new.payment_id, new.amount_minor + v_two, new.reason_code, new.created_by);
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- The amounts: one place for each sum, used by the refund and by the text
-- ---------------------------------------------------------------------------
create function public.processing_fee_refund_part(p public.payments, p_price_minor integer) returns integer
language sql stable security definer set search_path = public as $$
  select greatest(least(p.processing_fee_minor - coalesce((select sum(r.amount_minor) from public.refunds r
        where r.payment_id = p.id and r.covers = 'processing_fee' and r.status in ('pending', 'processing', 'succeeded')), 0),
    floor(p.processing_fee_minor::numeric * p_price_minor / greatest(p.amount_minor, 1) + 0.5)), 0)::integer;
$$;
revoke all on function public.processing_fee_refund_part(public.payments, integer) from public, anon, authenticated;

create or replace function public.add_processing_fee_refund(p_payment_id uuid, p_price_refund_minor integer, p_reason_code text, p_by uuid)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  p public.payments;
  v_amount integer;
  v_id uuid;
begin
  select * into p from public.payments where id = p_payment_id;
  if p.id is null or p.processing_fee_minor <= 0 then
    return null;
  end if;
  v_amount := public.processing_fee_refund_part(p, p_price_refund_minor);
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

-- The two-part payment fee that goes back with a refund. p_extra_minor: a price refund that has no line yet.
create function public.two_part_fee_refund_part(p public.payments, p_extra_minor integer) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_none constant jsonb := '{"total": 0, "vat": 0}';
  v_plan jsonb := p.breakdown_snapshot->'payout_plan'; v_fee integer := p.staged_payment_fee_minor; v_vat integer := p.staged_fee_vat_minor;
  v_price integer; v_kept integer; v_back integer; v_fee_done integer; v_vat_done integer; v_vat_now integer;
begin
  if p.id is null or public.two_part_fee_total(p) <= 0 then return v_none; end if;
  if exists (select 1 from public.payouts where payment_id = p.id and stage_trigger = 'done' and status in ('processing', 'paid')) then return v_none; end if;
  v_price := p.amount_minor - v_fee - v_vat;
  v_kept := round(v_price::numeric * (v_plan->>'later_minor')::integer / (v_plan->>'job_minor')::integer)::integer;
  if coalesce(v_kept, 0) <= 0 then return v_none; end if;
  select least(coalesce(sum(amount_minor), 0) + p_extra_minor, v_kept)::integer into v_back from public.refunds
   where payment_id = p.id and covers = 'price' and status in ('pending', 'processing', 'succeeded');
  -- The kept-back part is refunded to within a kobo or two of rounding: that is all of it.
  if v_back >= v_kept - 2 then v_back := v_kept; end if;
  select coalesce(sum(amount_minor), 0)::integer, coalesce(sum(vat_refund_minor), 0)::integer into v_fee_done, v_vat_done from public.refunds
   where payment_id = p.id and covers = 'two_part_fee' and status in ('pending', 'processing', 'succeeded');
  v_vat_now := greatest(round(v_vat::numeric * v_back / v_kept)::integer - v_vat_done, 0);
  return jsonb_build_object('vat', v_vat_now,
    'total', greatest(round(v_fee::numeric * v_back / v_kept)::integer - (v_fee_done - v_vat_done), 0) + v_vat_now);
end;
$$;
revoke all on function public.two_part_fee_refund_part(public.payments, integer) from public, anon, authenticated;

create or replace function public.add_two_part_fee_refund(p_refund_id uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  r public.refunds; p public.payments; v_part jsonb; v_now integer; v_vat_now integer;
begin
  select * into r from public.refunds where id = p_refund_id;
  select * into p from public.payments where id = r.payment_id;
  if p.id is null or r.covers <> 'price' or r.status = 'failed' then return 0; end if;
  v_part := public.two_part_fee_refund_part(p, 0);
  v_now := (v_part->>'total')::integer;
  v_vat_now := (v_part->>'vat')::integer;
  if v_now <= 0 then return 0; end if;
  insert into public.refunds (payment_id, claim_id, amount_minor, kind, status, reason, reason_code, created_by, covers, vat_refund_minor, net_refund_minor)
  values (p.id, r.claim_id, v_now, 'partial', 'processing', 'Two-part payment fee', r.reason_code, r.created_by, 'two_part_fee', v_vat_now, v_now - v_vat_now);
  return v_now;
end;
$$;
revoke all on function public.add_two_part_fee_refund(uuid) from public, anon, authenticated, service_role;

-- What a late cancellation returns of the inspection fee.
create function public.late_cancel_refund_minor(p public.payments) returns integer
language sql stable security definer set search_path = public as $$
  select floor(greatest(p.amount_minor - coalesce(p.commission_minor, 0), 0)::numeric * s.late_cancel_refund_pct / 100 + 0.5)::integer
    from public.booking_policy_settings s where s.id = 'default';
$$;
revoke all on function public.late_cancel_refund_minor(public.payments) from public, anon, authenticated;
select pg_temp.patch('public.booking_refund_fee(uuid,text,text,boolean)', array[
  $a$      v_amt := floor(greatest(v_pay.amount_minor - coalesce(v_pay.commission_minor, 0), 0)::numeric
                     * s.late_cancel_refund_pct / 100 + 0.5)::integer;$a$,
  $a$      v_amt := (select public.late_cancel_refund_minor(x) from public.payments x where x.id = v_pay.id);$a$]);

-- What a buyer gets back when their card cost more than the fee shown and they cancel.
create function public.fee_shortfall_refund_minor(p public.payments) returns integer
language sql immutable set search_path = public as $$
  select p.amount_minor + p.processing_fee_minor - coalesce(p.provider_cost_minor, p.processing_fee_minor);
$$;
revoke all on function public.fee_shortfall_refund_minor(public.payments) from public, anon, authenticated;
select pg_temp.patch('public.fee_shortfall_close(uuid,text)', array[
  $a$  v_amount := p.amount_minor + p.processing_fee_minor - coalesce(p.provider_cost_minor, p.processing_fee_minor);$a$,
  $a$  v_amount := public.fee_shortfall_refund_minor(p);$a$]);

-- ---------------------------------------------------------------------------
-- The words
-- ---------------------------------------------------------------------------
-- "₦X (including the ₦F processing fee)" or "₦X (the ₦F processing fee is not included)". ₦X is the whole amount that is sent.
create function public.refund_words(p_total_minor integer, p_fee_back_minor integer, p_fee_paid_minor integer) returns text
language sql immutable set search_path = public as $$
  select public.format_naira_minor(p_total_minor) || case
    when coalesce(p_fee_back_minor, 0) > 0 then ' (including the ' || public.format_naira_minor(p_fee_back_minor) || ' processing fee)'
    when coalesce(p_fee_paid_minor, 0) > 0 then ' (the ' || public.format_naira_minor(p_fee_paid_minor) || ' processing fee is not included)'
    else '' end;
$$;
revoke all on function public.refund_words(integer, integer, integer) from public, anon, authenticated;

-- The sentence next to the fee. Credit has no refund in the app, so it gets none. p_paid: on a receipt, where "is refunded" alone would read as if it had happened.
create function public.fee_refund_line(p_snapshot jsonb, p_purpose text, p_fee_minor integer, p_paid boolean default false) returns text
language sql stable security definer set search_path = public as $$
  with w as (
    select k.label, k.ord, public.payment_fee_rule(p_snapshot, p_purpose, k.code) = 'always' as back
      from (values ('buyer_cancel_early', 'if you cancel', 1), ('vendor_cancelled', 'if the vendor lets you down', 2),
                   ('admin_goodwill', 'if AskAlert made a mistake', 3), ('dispute_resolution', 'after a dispute', 4)) k(code, label, ord)
  )
  select case when coalesce(p_fee_minor, 0) <= 0 or p_purpose in ('credit_topup', 'fee_topup') then null
    when bool_and(back) and p_paid then 'If you are refunded, the ' || public.format_naira_minor(p_fee_minor) || ' payment processing fee is refunded too.'
    when bool_and(back) then 'The ' || public.format_naira_minor(p_fee_minor) || ' payment processing fee is refunded.'
    when not bool_or(back) then 'If you are refunded, the ' || public.format_naira_minor(p_fee_minor) || ' payment processing fee is not returned.'
    else 'The ' || public.format_naira_minor(p_fee_minor) || ' payment processing fee: '
      || string_agg(label || ', ' || case when back then 'refunded' else 'not returned' end, '; ' order by ord) || '.' end
  from w;
$$;
revoke all on function public.fee_refund_line(jsonb, text, integer, boolean) from public, anon, authenticated;

-- The same rule without an amount, in the list of refund rules.
create or replace function public.processing_refund_sentence(p_policy jsonb)
returns text
language sql immutable set search_path = public
as $$
  with v as (
    select k.key, k.label, case coalesce(p_policy->>k.key, 'never') when 'always' then 'refunded' else 'not returned' end as outcome, k.ord
      from (values ('buyer_cancels', 'if you cancel', 1), ('vendor_fails', 'if the vendor lets you down', 2),
                   ('askalert_error', 'if AskAlert made a mistake', 3), ('dispute', 'after a dispute', 4)) as k(key, label, ord)
  )
  select case when count(distinct outcome) = 1 then 'The payment processing fee is ' || min(outcome) || '.'
    else 'Payment processing fee: ' || string_agg(label || ', ' || outcome, '; ' order by ord) || '.' end
    || case when bool_or(outcome = 'refunded') then ' A part refund returns the same share of it.' else '' end
  from v;
$$;

-- What one price refund will send in all, before its lines exist.
create function public.refund_figures(p public.payments, p_price_minor integer, p_reason_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_two integer := (public.two_part_fee_refund_part(p, p_price_minor)->>'total')::integer; v_fee integer := 0;
begin
  if public.payment_fee_rule(p.processing_snapshot, p.purpose, p_reason_code) = 'always' then
    v_fee := public.processing_fee_refund_part(p, p_price_minor + v_two);
  end if;
  return jsonb_build_object('price_minor', p_price_minor, 'two_part_minor', v_two, 'fee_minor', v_fee, 'fee_paid_minor', p.processing_fee_minor,
    'total_minor', p_price_minor + v_two + v_fee);
end;
$$;
revoke all on function public.refund_figures(public.payments, integer, text) from public, anon, authenticated;

-- A refund that waits for approval, as it will be sent.
create function public.refund_request_figures(q public.refund_requests) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  p public.payments; f jsonb; v_back integer;
begin
  select * into p from public.payments where id = q.payment_id;
  if q.reason_code in ('fee_shortfall_cancel', 'processing_fee_adjustment') then
    return jsonb_build_object('total_minor', q.amount_minor, 'fee_minor', 0, 'words', public.format_naira_minor(q.amount_minor));
  end if;
  if q.reason_code = 'plan_refund' then
    -- The request already holds the whole amount.
    v_back := case when public.payment_fee_rule(p.processing_snapshot, p.purpose, 'plan_refund') = 'always' then p.processing_fee_minor else 0 end;
    return jsonb_build_object('total_minor', q.amount_minor, 'fee_minor', v_back, 'words', public.refund_words(q.amount_minor, v_back, p.processing_fee_minor));
  end if;
  f := public.refund_figures(p, q.amount_minor, q.reason_code);
  return jsonb_build_object('total_minor', f->'total_minor', 'fee_minor', f->'fee_minor',
    'words', public.refund_words((f->>'total_minor')::integer, (f->>'fee_minor')::integer, p.processing_fee_minor));
end;
$$;
revoke all on function public.refund_request_figures(public.refund_requests) from public, anon, authenticated;

-- What was approved or sent for a booking, from the refund lines themselves. Null when there are none.
create function public.booking_refund_words(p_booking_id uuid, p_from timestamptz default null, p_reason text default null, p_to timestamptz default null) returns text
language sql stable security definer set search_path = public as $$
  with r as (
    select x.payment_id, x.amount_minor, x.covers, p.processing_fee_minor as paid
      from public.refunds x join public.payments p on p.id = x.payment_id join public.bookings b on b.id = p_booking_id
     where (p.booking_id = b.id or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id))
       and x.status <> 'failed' and (p_from is null or x.created_at >= p_from) and (p_to is null or x.created_at <= p_to)
       and (p_reason is null or x.reason_code = p_reason)
  )
  select public.refund_words(sum(amount_minor)::integer, coalesce(sum(amount_minor) filter (where covers = 'processing_fee'), 0)::integer,
    (select sum(y.paid)::integer from (select distinct payment_id, paid from r) y)) from r having count(*) > 0;
$$;
revoke all on function public.booking_refund_words(uuid, timestamptz, text, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Before paying
-- ---------------------------------------------------------------------------
select pg_temp.patch('public.get_refund_rules_pre272(uuid,uuid)', array[
  'Cancel before the visit time and you get the whole fee back.', 'Cancel before the visit time and you get the whole inspection fee back.',
  'hours before the visit and you get the whole fee back.', 'hours before the visit and you get the whole inspection fee back.',
  'Cancel later than that and the fee is not returned.', 'Cancel later than that and the inspection fee is not returned.',
  'Cancel later than that and you still get the whole fee back.', 'Cancel later than that and you still get the whole inspection fee back.',
  'Cancel later than that and you get %s%% of the fee back.', 'Cancel later than that and you get %s%% of the inspection fee back.',
  'Cancel later than that and you get the fee back less a late cancellation charge.', 'Cancel later than that and you get the inspection fee back less a late cancellation charge. We show you the charge before you cancel.',
  'Cancel later than that and you get back %s%% of what is left after a late cancellation charge.', 'Cancel later than that and you get back %s%% of what is left of the inspection fee after a late cancellation charge. We show you the charge before you cancel.',
  'You get the whole fee back if the vendor does not show up, cancels, or sends', 'You get the whole inspection fee back if the vendor does not show up, cancels, or sends',
  'If you decline the job after the visit, the fee is not returned.', 'If you decline the job after the visit, the inspection fee is not returned.',
  'If you hire this vendor, the whole fee counts toward the job price.', 'If you hire this vendor, the whole inspection fee counts toward the job price. The payment processing fee does not.',
  'You get the whole fee back if the vendor does not show up or cancels.', 'You get the whole viewing fee back if the vendor does not show up or cancels.',
  'If you view and decide not to go ahead, the fee is not returned.', 'If you view and decide not to go ahead, the viewing fee is not returned.']);

-- The plan refund rule in words, from the same settings the refund check reads.
create function public.plan_refund_rules(p_back boolean) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.plan_setting('refund_window_hours') = 0 then jsonb_build_array('A plan is not refunded after you pay.')
    else jsonb_build_array(format('You can ask for a refund within %s %s of paying%s.', public.plan_setting('refund_window_hours'),
        case when public.plan_setting('refund_window_hours') = 1 then 'hour' else 'hours' end,
        case when public.plan_setting('refund_only_unused') = 1 then ', if you have not used the plan' else '' end))
      || case when public.plan_setting('refund_not_upgrades') = 1 then jsonb_build_array('An upgrade to a bigger plan is not refunded.') else '[]'::jsonb end end
    || case when p_back then jsonb_build_array('The payment processing fee is refunded.')
       else jsonb_build_array('The payment processing fee is not returned. If the payment provider charged more than that fee, the difference is taken off too.') end;
$$;
revoke all on function public.plan_refund_rules(boolean) from public, anon, authenticated;

create or replace function public.get_refund_rules(p_payment_id uuid default null, p_quote_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  -- The older function checks who is asking.
  v jsonb := public.get_refund_rules_pre272(p_payment_id, p_quote_id);
  v_approval constant text := 'Our team checks each refund before it is sent. It goes back the way you paid.';
  v_snapshot jsonb;
  v_rates public.rate_settings;
  v_purpose text;
begin
  if p_payment_id is not null then
    select processing_snapshot, purpose into v_snapshot, v_purpose from public.payments where id = p_payment_id;
    if v_purpose in ('plan', 'buyer_starter', 'vendor_pro') then
      return v || jsonb_build_object('kind', 'plan', 'rules',
        public.plan_refund_rules(public.payment_fee_rule(v_snapshot, v_purpose, 'plan_refund') = 'always') || to_jsonb(v_approval));
    elsif v_purpose = 'club_order' then
      v := v || jsonb_build_object('kind', 'club', 'rules', jsonb_build_array(
        'You can cancel while the payment window is open. We then return the price of your order.',
        'If the shipment is cancelled, we return the price of your order.', v_approval));
    end if;
  end if;
  if jsonb_array_length(v->'rules') = 0 then
    return v;
  end if;
  if p_payment_id is null then
    select * into v_rates from public.get_active_rate_settings();
    v_purpose := case when v->>'kind' = 'job' then 'service_payment' else 'inspection_fee' end;
    v_snapshot := public.processing_snapshot_for(v_rates, v_purpose);
  end if;
  if coalesce((v_snapshot->>'enabled')::boolean, false) then
    v := jsonb_set(v, '{rules}', (v->'rules') || to_jsonb(public.processing_refund_sentence(
      case when coalesce((v_snapshot->>'fee_back')::boolean, public.fee_back_now(v_purpose))
        then '{"buyer_cancels":"always","vendor_fails":"always","askalert_error":"always","dispute":"always"}'::jsonb
        else v_snapshot->'refund_policy' end)));
  end if;
  return v;
end;
$$;

-- Each way of paying carries the sentence with its own fee.
select pg_temp.patch('public.get_payment_processing(uuid)', array[
  $a$  p public.payments;
  v_open boolean;
begin$a$, $a$  p public.payments;
  v_open boolean;
  v_out jsonb;
begin$a$,
  $a$  return jsonb_build_object(
    'ok', true,$a$, $a$  v_out := jsonb_build_object(
    'ok', true,$a$,
  $a$        public.processing_line(p.processing_snapshot, p.amount_minor, 'international'))
    end);$a$, $a$        public.processing_line(p.processing_snapshot, p.amount_minor, 'international'))
    end);
  return v_out || jsonb_build_object(
    'refund_line', case when v_open then null else public.fee_refund_line(p.processing_snapshot, p.purpose, p.processing_fee_minor, true) end,
    'options', coalesce((select jsonb_agg(x.o || jsonb_build_object('refund_line', public.fee_refund_line(p.processing_snapshot, p.purpose, (x.o->>'fee_minor')::integer)) order by x.n)
      from jsonb_array_elements(v_out->'options') with ordinality x(o, n)), '[]'::jsonb));$a$]);
select pg_temp.patch('public.buyer_payment_check(uuid,uuid,integer)', array[
  $a$'processing_fee_minor', v_snap->'fee_minor',$a$,
  $a$'processing_fee_minor', v_snap->'fee_minor', 'processing_refund_line', public.fee_refund_line(public.processing_snapshot_for(r, v_purpose), v_purpose, (v_snap->>'fee_minor')::integer),$a$]);
select pg_temp.patch('public.my_plan_quote(text,integer)', array[
  $a$  return public.plan_quote(auth.uid(), p_plan_id, p_months) - 'rates_id';$a$,
  $a$  return public.plan_quote(auth.uid(), p_plan_id, p_months) - 'rates_id' || jsonb_build_object('refund_rules', public.plan_refund_rules(public.fee_back_now('plan')));$a$]);

-- ---------------------------------------------------------------------------
-- Invoice, receipt and receipt notices
-- ---------------------------------------------------------------------------
select pg_temp.patch('public.get_payment_invoice(uuid)', array[
  $a$'paid_total_minor', f->'total_minor');$a$,
  $a$'paid_total_minor', f->'total_minor',
      'processing_refund_line', public.fee_refund_line(p.processing_snapshot, p.purpose, p.processing_fee_minor, true));$a$]);
select pg_temp.patch('public.payment_receipt_fee_line()', array[
  $a$|| ' payment processing fee.';$a$,
  $a$|| ' payment processing fee.'
        || coalesce(' ' || public.fee_refund_line(p.processing_snapshot, p.purpose, p.processing_fee_minor, true), '');$a$]);
select pg_temp.patch('public.plan_queue_receipt()', array[
  $a$|| new.receipt_number || '. Open it$a$,
  $a$|| new.receipt_number || '.' || case when new.processing_fee_minor > 0 then ' It includes a ' || public.format_naira_minor(new.processing_fee_minor)
      || ' payment processing fee. ' || public.fee_refund_line(new.processing_snapshot, new.purpose, new.processing_fee_minor, true) else '' end || ' Open it$a$]);

-- ---------------------------------------------------------------------------
-- The card cost more than the fee shown
-- ---------------------------------------------------------------------------
select pg_temp.patch('public.get_payment_fee_hold(uuid)', array[
  $a$  return jsonb_build_object('ok', true, 'difference_payment_id', ($a$,
  $a$  return jsonb_build_object('ok', true, 'refund_minor', greatest(public.fee_shortfall_refund_minor(p), 0), 'paid_minor', p.amount_minor + p.processing_fee_minor,
    'provider_cost_minor', coalesce(p.provider_cost_minor, p.processing_fee_minor), 'difference_payment_id', ($a$]);
update public.notification_templates
   set body_tmpl = 'Your card cost more to process than the fee shown. Pay the difference of {{amount}} to continue, or cancel for a refund less what the payment provider charged.'
 where event_key = 'payment.fee_shortfall';

-- ---------------------------------------------------------------------------
-- What a cancellation costs, before the buyer confirms it
-- ---------------------------------------------------------------------------
create function public.booking_cancel_preview(p_booking_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); b public.bookings; s public.booking_policy_settings; p public.payments; f jsonb;
  v_early boolean; v_price integer; v_left integer; v_total integer := 0; v_fee integer := 0; v_paid_fee integer := 0; v_charge integer := 0; v_any boolean := false; v_line text;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking_id;
  if b.id is null or (b.buyer_user_id is distinct from v_uid and b.vendor_user_id is distinct from v_uid) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into s from public.booking_policy_settings where id = 'default';
  v_early := b.visit_scheduled_at is null or b.visit_scheduled_at - make_interval(hours => s.cancel_free_hours) >= timezone('utc', now());
  for p in select x.* from public.payments x where x.purpose = 'inspection_fee' and x.status in ('paid', 'partially_refunded')
              and (x.booking_id = b.id or (b.inspection_booking_id is not null and x.inspection_booking_id = b.inspection_booking_id)) loop
    v_any := true;
    v_left := p.amount_minor - coalesce((select sum(r.amount_minor) from public.refunds r
      where r.payment_id = p.id and r.covers = 'price' and r.status in ('pending', 'processing', 'succeeded')), 0)::integer;
    v_price := case when v_early then v_left else least(public.late_cancel_refund_minor(p), v_left) end;
    v_charge := v_charge + v_left - v_price;
    v_paid_fee := v_paid_fee + p.processing_fee_minor;
    if v_price > 0 then
      f := public.refund_figures(p, v_price, case when v_early then 'buyer_cancel_early' else 'buyer_cancel_late' end);
      v_total := v_total + (f->>'total_minor')::integer;
      v_fee := v_fee + (f->>'fee_minor')::integer;
    end if;
  end loop;
  if not v_any then return jsonb_build_object('ok', true, 'paid', false, 'line', 'Nothing has been paid, so there is nothing to refund.'); end if;
  -- A vendor is never told the amounts of the buyer's payment.
  if b.vendor_user_id is not distinct from v_uid then
    return jsonb_build_object('ok', true, 'paid', true, 'line', 'If you cancel, the buyer gets the whole inspection fee back.');
  end if;
  v_line := case
    when v_early then 'You are cancelling in good time. You get ' || public.refund_words(v_total, v_fee, v_paid_fee) || ' back.'
    when v_total = 0 then format('The visit is less than %s hours away, so the %s inspection fee is not returned.', s.cancel_free_hours, public.format_naira_minor(v_charge))
    when v_charge = 0 then 'You get ' || public.refund_words(v_total, v_fee, v_paid_fee) || ' back.'
    else format('The visit is less than %s hours away, so a late cancellation charge of %s applies. You get %s back.', s.cancel_free_hours,
      public.format_naira_minor(v_charge), public.refund_words(v_total, v_fee, v_paid_fee)) end;
  return jsonb_build_object('ok', true, 'paid', true, 'late', not v_early, 'charge_minor', v_charge, 'refund_minor', v_total, 'fee_minor', v_fee,
    'line', v_line || case when v_total > 0 then ' Our team checks the refund before it is sent.' else '' end);
end;
$$;
revoke all on function public.booking_cancel_preview(uuid) from public, anon;
grant execute on function public.booking_cancel_preview(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Booking screens
-- ---------------------------------------------------------------------------
select pg_temp.patch('public.get_booking_plan(uuid)', array[
  $a$    v_out := v_out || jsonb_build_array(e.v);$a$,
  $a$    if e.v->>'event_key' in ('job_price_case_refunded', 'visit_case_resolved') and coalesce((e.v->>'amount_minor')::integer, 0) > 0 then
      e.v := jsonb_set(e.v, '{meta}', coalesce(e.v->'meta', '{}'::jsonb) || jsonb_build_object('refund_words', (
        select public.booking_refund_words(b.id, v.created_at, null, v.created_at) from public.booking_events v where v.id = (e.v->>'id')::uuid)));
    elsif e.v->>'event_key' = 'payment_refunded' then
      e.v := jsonb_set(e.v, '{meta}', coalesce(e.v->'meta', '{}'::jsonb) || jsonb_build_object('refund_words', (
        select public.booking_refund_words(b.id, r.created_at, r.reason_code, r.created_at) from public.booking_events v
          join public.refunds r on r.id::text = v.meta->>'refund_id' where v.id = (e.v->>'id')::uuid)));
    end if;
    v_out := v_out || jsonb_build_array(e.v);$a$,
  $a$  return jsonb_set(v_plan, '{timeline}', v_out);$a$,
  $a$  return jsonb_set(v_plan, '{timeline}', v_out) || jsonb_build_object(
    'refund_awaiting_words', (select string_agg(public.refund_request_figures(q)->>'words', ' and ') from public.refund_requests q where q.booking_id = b.id and q.status = 'pending'),
    'full_refund_words', (select public.refund_words(sum((x.f->>'total_minor')::integer)::integer, sum((x.f->>'fee_minor')::integer)::integer, sum((x.f->>'fee_paid_minor')::integer)::integer)
      from (select public.refund_figures(p, public.booking_refund_amount(p, 'vendor_cancelled', null), 'vendor_cancelled') as f from public.payments p
             where p.status = 'paid' and (p.booking_id = b.id or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id))
               and p.purpose in ('inspection_fee', 'inspection_balance', 'service_payment', 'change_order', 'booking', 'job_balance')
               and not exists (select 1 from public.refunds r where r.payment_id = p.id and r.status <> 'failed')
               and public.staged_refund_cap(p.id) is distinct from 0) x));$a$]);
select pg_temp.patch('public.booking_closure_summary(uuid)', array[
  $a$  return v;
end;$a$, $a$  return jsonb_set(v, '{money}', coalesce(v->'money', '{}'::jsonb) || jsonb_build_object('refund_words', coalesce(
    (select string_agg(public.refund_request_figures(q)->>'words', ' and ') from public.refund_requests q where q.booking_id = p_booking_id and q.status = 'pending'),
    public.booking_refund_words(p_booking_id))));
end;$a$]);

-- ---------------------------------------------------------------------------
-- Messages
-- ---------------------------------------------------------------------------
select pg_temp.patch('public.admin_resolve_visit_case_pre37(uuid,text,integer,text,boolean)', array[
  $a$perform public.notify(b.buyer_user_id::text, 'buyer', 'visit_resolved_' || v_kind || '_buyer',
      jsonb_build_object('booking_id', b.id, 'amount', public.format_naira_minor(v_refunded)), null,$a$,
  $a$perform public.notify(b.buyer_user_id::text, 'buyer', 'visit_resolved_' || v_kind || '_buyer',
      jsonb_build_object('booking_id', b.id, 'amount', coalesce(public.booking_refund_words(b.id, timezone('utc', now())), public.format_naira_minor(v_refunded))), null,$a$]);
select pg_temp.patch('public.refund_attempt_confirm(uuid,text)', array[
  $a$jsonb_build_object('amount', public.format_naira_minor(v_price + v_fee),$a$,
  $a$jsonb_build_object('amount', public.refund_words(v_price + v_fee, case when v_price > 0 then v_fee else 0 end, case when v_price > 0 then p.processing_fee_minor else 0 end),$a$]);
select pg_temp.patch('public.dispute_words(uuid,text)', array[
  $a$  v_amount := public.format_naira_minor(coalesce(c.decision_amount_minor, 0) + case when v_buyer then coalesce((select sum(f.amount_minor) from public.refunds f join public.payments p on p.id = f.payment_id
    where p.booking_id = c.booking_id and f.covers = 'two_part_fee' and f.reason_code = 'dispute_resolution' and f.status <> 'failed'), 0)::integer else 0 end);$a$,
  $a$  -- The buyer reads what is sent to them, from the refund lines. The vendor hears about the price only.
  v_amount := coalesce(case when v_buyer then public.booking_refund_words(c.booking_id, c.decided_at, 'dispute_resolution') end, public.format_naira_minor(coalesce(c.decision_amount_minor, 0)));
  if not v_buyer and c.decision in ('refund_full', 'refund_partial', 'split') then
    v_more := case when c.decision = 'refund_full' and exists (select 1 from public.payouts o where o.booking_id = c.booking_id and o.status in ('processing', 'paid'))
        then ' A part already paid to you is handled separately.' else '' end
      || case when exists (select 1 from public.refunds r join public.payments p on p.id = r.payment_id
           where (p.booking_id = b.id or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id))
             and r.covers = 'price' and r.reason_code = 'dispute_resolution' and r.created_at >= c.decided_at and p.processing_fee_minor > 0
             and public.payment_fee_rule(p.processing_snapshot, p.purpose, 'dispute_resolution') <> 'always')
        then ' The processing fee is not part of any refund.' else '' end;
  end if;$a$,
  $a$v_what text; v_next text;$a$, $a$v_what text; v_next text; v_more text := '';$a$,
  $a$jsonb_build_object('decision', v_what, 'next_step', v_next)$a$, $a$jsonb_build_object('decision', v_what || v_more, 'next_step', v_next)$a$]);

select pg_temp.patch('public.visit_case_recommendation_pre39(uuid)', array[
  $a$    'fee_minor', v_fee, 'refunded_minor', v_done,$a$,
  $a$    'left_words', (select public.refund_words(sum((x.f->>'total_minor')::integer)::integer, sum((x.f->>'fee_minor')::integer)::integer, sum((x.f->>'fee_paid_minor')::integer)::integer)
      from (select public.refund_figures(p, greatest(p.amount_minor - coalesce((select sum(r.amount_minor) from public.refunds r
               where r.payment_id = p.id and r.covers = 'price' and r.status in ('pending', 'processing', 'succeeded')), 0), 0)::integer, 'visit_unresolved') as f
              from public.payments p where p.purpose = 'inspection_fee' and p.status in ('paid', 'partially_refunded')
               and (p.booking_id = p_booking_id or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id))) x),
    'fee_minor', v_fee, 'refunded_minor', v_done,$a$]);

-- Ivy Club
select pg_temp.patch('public.club_queue_refund(uuid,text,integer)', array[
  $a$declare o public.club_orders;
begin$a$, $a$declare o public.club_orders; v_refund uuid; v_words text;
begin$a$,
  $a$ 'processing', left(p_reason, 200));$a$, $a$ 'processing', left(p_reason, 200)) returning id into v_refund;
  select public.refund_words(sum(r.amount_minor)::integer, sum(r.amount_minor) filter (where r.covers = 'processing_fee')::integer, max(p.processing_fee_minor)) into v_words
    from public.refunds n join public.refunds r on r.payment_id = n.payment_id and r.created_at = n.created_at join public.payments p on p.id = n.payment_id where n.id = v_refund;$a$,
  $a$'We are returning your payment the way you paid.'$a$, $a$'We are returning ' || v_words || ' the way you paid.'$a$]);
select pg_temp.patch('public.club_refund_settled()', array[
  $a$      perform public.club_tell(o.user_id, 'import', 'Refund completed', 'Your payment has been returned.', 'club.refunded:' || new.id::text);$a$,
  $a$      -- Said once, with the price line. The fee line that went with it is part of the amount.
      if new.covers = 'price' then
        perform public.club_tell(o.user_id, 'import', 'Refund completed', (select public.refund_words(sum(r.amount_minor)::integer,
            sum(r.amount_minor) filter (where r.covers = 'processing_fee')::integer, max(p.processing_fee_minor))
          from public.refunds r join public.payments p on p.id = r.payment_id where r.payment_id = new.payment_id and r.created_at = new.created_at and r.status <> 'failed')
          || ' has been returned to you.', 'club.refunded:' || new.id::text);
      end if;$a$]);
select pg_temp.patch('public.club_status_notice()', array[
  ' was cancelled. If you paid, your payment is being returned.', ' was cancelled. If you paid, we tell you in another message how much we are returning.']);
select pg_temp.patch('public.club_my_orders()', array[
  $a$'payment_id', o.payment_id, 'batch_state'$a$,
  $a$'payment_id', o.payment_id, 'refund_words', case when o.status = 'paid' then (select public.refund_words((f.j->>'total_minor')::integer, (f.j->>'fee_minor')::integer, pay.processing_fee_minor)
        from public.payments pay cross join lateral (select public.refund_figures(pay, o.total_minor, null) as j) f where pay.id = o.payment_id) end, 'batch_state'$a$]);
select pg_temp.patch('public.club_item_json(club_products,club_batches,uuid)', array[
  $a$'pickup_info', (select$a$, $a$'fee_back', public.fee_back_now('club_order'), 'pickup_info', (select$a$]);

-- Plans
select pg_temp.patch('public.plan_refund_facts(uuid)', array[
  $a$  v_return boolean := coalesce(public.plan_setting('refund_return_fee'), 0) = 1;$a$, $a$  v_return boolean;$a$,
  $a$  select * into s from public.subscriptions where payment_id = p.id;$a$,
  $a$  v_return := public.payment_fee_rule(p.processing_snapshot, p.purpose, 'plan_refund') = 'always';
  select * into s from public.subscriptions where payment_id = p.id;$a$]);
select pg_temp.patch('public.plan_refund_approve(uuid,text)', array[
  $a$  v_amount := public.format_naira_minor(q.amount_minor);$a$,
  $a$  v_amount := public.refund_words(q.amount_minor, (f ->> 'fee_refund_minor')::integer, (f ->> 'processing_fee_minor')::integer);$a$]);
select pg_temp.patch('public.plan_refund_note(uuid)', array[
  $a$jsonb_build_object('amount_minor', sum(r.amount_minor),$a$,
  $a$jsonb_build_object('words', public.refund_words(sum(r.amount_minor)::integer, sum(r.amount_minor) filter (where r.covers = 'processing_fee')::integer,
             (select p.processing_fee_minor from public.payments p where p.id = p_payment_id)), 'amount_minor', sum(r.amount_minor),$a$]);

-- ---------------------------------------------------------------------------
-- Staff screens
-- ---------------------------------------------------------------------------
select pg_temp.patch('public.admin_refund_queue()', array[
  $a$           min(r.created_at) as approved_at,$a$,
  $a$           case when bool_or(r.covers = 'price') and not bool_or(r.covers = 'processing_fee') then p.processing_fee_minor else 0 end as fee_left_out_minor,
           min(r.created_at) as approved_at,$a$,
  $a$    'include_processing_fee', s.include_processing_fee,$a$,
  $a$    'include_processing_fee', s.include_processing_fee,
    'example', (select jsonb_build_object('price_minor', x.amount_minor, 'fee_minor', x.processing_fee_minor, 'provider_cost_minor', x.provider_cost_minor)
      from public.payments x where x.status in ('paid', 'partially_refunded', 'refunded') and x.processing_fee_minor > 0 order by x.paid_at desc nulls last limit 1),$a$]);
select pg_temp.patch('public.admin_list_inspection_reviews_pre39()', array[
  $a$'amount_minor', q.amount_minor, 'reason_code', q.reason_code,$a$,
  $a$'amount_minor', q.amount_minor, 'words', public.refund_request_figures(q)->>'words', 'reason_code', q.reason_code,$a$]);
select pg_temp.patch('public.dispute_money(uuid)', array[
  $a$select py.id, py.amount_minor, py.amount_minor - public.two_part_fee_total(py) as price_minor from$a$,
  $a$select py.id, py.amount_minor, py.processing_fee_minor, public.payment_fee_rule(py.processing_snapshot, py.purpose, 'dispute_resolution') = 'always' as fee_back,
           py.amount_minor - public.two_part_fee_total(py) as price_minor from$a$,
  $a$    'paid_minor', (select$a$, $a$    'processing_fee_minor', (select coalesce(sum(processing_fee_minor), 0)::integer from pay),
    'processing_fee_back_minor', (select coalesce(sum(processing_fee_minor) filter (where fee_back), 0)::integer from pay),
    'paid_minor', (select$a$]);

notify pgrst, 'reload schema';
