-- The two-part payment fee and its VAT go back in proportion to how much of the kept-back part is refunded. The fee stays when that part
-- went to the vendor. The return is its own refund line (covers = 'two_part_fee'), sent together with the refund it belongs to.
-- A price refund now never reaches into the fee, so each naira is counted once.
-- Down: supabase/rollbacks/20261211000500_two_part_fee_return.down.sql

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('500', p_sig, p_pairs);
$$;

alter table public.refunds drop constraint refunds_covers_check;
alter table public.refunds add constraint refunds_covers_check check (covers in ('price', 'processing_fee', 'two_part_fee'));

-- The fee and its VAT inside a payment. Zero for a payment without a split.
create function public.two_part_fee_total(p public.payments) returns integer
language sql immutable set search_path = public as $$
  select case when p.purpose = 'staged_fee' then 0 else coalesce(p.staged_payment_fee_minor, 0) + p.staged_fee_vat_minor end;
$$;
revoke all on function public.two_part_fee_total(public.payments) from public, anon, authenticated;

-- Adds the fee line that belongs to one price refund and says how much it is. Worked out on everything refunded so far, so several refunds
-- never return more than the fee. A refund comes out of the kept-back part first, which is also how the payouts are cut.
create function public.add_two_part_fee_refund(p_refund_id uuid) returns integer
language plpgsql security definer set search_path = public as $$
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
$$;
revoke all on function public.add_two_part_fee_refund(uuid) from public, anon, authenticated, service_role;

select pg_temp.patch('public.refunds_apply_processing_policy()', array[
  $a$  v_policy text;
begin$a$, $a$  v_policy text;
  v_two integer;
begin$a$,
  $a$  if new.covers = 'price' and new.status <> 'failed' then$a$, $a$  if new.covers = 'price' and new.status <> 'failed' then
    v_two := public.add_two_part_fee_refund(new.id);$a$,
  $a$(new.payment_id, new.amount_minor, new.reason_code, new.created_by)$a$, $a$(new.payment_id, new.amount_minor + v_two, new.reason_code, new.created_by)$a$]);

-- What can be refunded as price is the payment without the fee.
select pg_temp.patch('public.booking_refund_amount(payments,text,integer)', array[
  $a$  v_left := p_pay.amount_minor - v_done;$a$, $a$  v_left := p_pay.amount_minor - public.two_part_fee_total(p_pay) - v_done;$a$]);
select pg_temp.patch('public.dispute_apply(uuid,text,integer,timestamptz,text,uuid)', array[
  $a$select py.id, py.amount_minor from public.payments py$a$, $a$select py.id, py.amount_minor - public.two_part_fee_total(py) as amount_minor from public.payments py$a$]);
select pg_temp.patch('public.dispute_money(uuid)', array[
  $a$select py.id, py.amount_minor from public.payments py$a$, $a$select py.id, py.amount_minor, py.amount_minor - public.two_part_fee_total(py) as price_minor from public.payments py$a$,
  $a$'left_minor', (select coalesce(sum(amount_minor), 0)$a$, $a$'left_minor', (select coalesce(sum(price_minor), 0)$a$,
  $a$sum(least(pay.amount_minor - coalesce($a$, $a$sum(least(pay.price_minor - coalesce($a$,
  $a$staged_refund_cap(pay.id), pay.amount_minor)$a$, $a$staged_refund_cap(pay.id), pay.price_minor)$a$]);
select pg_temp.patch('public.refund_booking_payment_now(uuid,text,text,integer)', array[
  $a$case when v_amount >= v_pay.amount_minor then$a$, $a$case when v_amount >= v_pay.amount_minor - public.two_part_fee_total(v_pay) then$a$,
  $a$    v_done := public.service_complete_refund(v_refund, 'sandbox_refund_' || v_refund::text);$a$,
  $a$    v_done := public.service_complete_refund(v_refund, 'sandbox_refund_' || v_refund::text);
    perform public.service_complete_refund(f.id, 'sandbox_refund_' || f.id::text) from public.refunds f
      where f.payment_id = p_payment_id and f.covers = 'two_part_fee' and f.status = 'processing';$a$]);
select pg_temp.patch('public.service_complete_refund_pre272(uuid,text)', array[
  $a$case when v_total >= amount_minor then$a$, $a$case when v_total >= amount_minor - public.two_part_fee_total(v_pay) then$a$]);

-- The books: the fee income and its VAT go down by what was returned.
select pg_temp.patch('public.service_complete_refund(uuid,text)', array[
  $a$set status = 'succeeded', provider_ref = coalesce(p_provider_ref, provider_ref) where id = r.id;$a$,
  $a$set status = 'succeeded', provider_ref = coalesce(p_provider_ref, provider_ref),
         credit_note_number = case when r.covers = 'two_part_fee' then public.get_next_credit_note_number() else credit_note_number end where id = r.id;$a$,
  $a$  values (v_group, p.id, r.id, 'processing_fee_income', 'debit', r.amount_minor, r.amount_minor, 0, 'NGN', 'proc_refund', 'Processing fee or shortfall refund');$a$,
  $a$  select v_group, p.id, r.id, x.account, 'debit', x.amount, x.amount, 0, 'NGN', x.code, x.memo
    from (values ('processing_fee_income', case when r.covers = 'processing_fee' then r.amount_minor else 0 end, 'proc_refund', 'Processing fee or shortfall refund'),
                 ('staged_fee_revenue', case when r.covers = 'two_part_fee' then r.amount_minor - coalesce(r.vat_refund_minor, 0) else 0 end, 'refund_staged_fee', 'Refund: two-part payment fee returned'),
                 ('vat_payable', case when r.covers = 'two_part_fee' then coalesce(r.vat_refund_minor, 0) else 0 end, 'refund_vat_staged', 'Refund: VAT on two-part payment fee reversed')) x(account, amount, code, memo)
   where x.amount > 0;$a$,
  $a$'NGN', 'proc_refund_out', 'Returned to the buyer');$a$, $a$'NGN', case when r.covers = 'two_part_fee' then 'staged_refund_out' else 'proc_refund_out' end, 'Returned to the buyer');$a$]);
select pg_temp.patch('public.refund_attempt_confirm(uuid,text)', array[
  $a$if r.covers = 'price' then v_price$a$, $a$if r.covers <> 'processing_fee' then v_price$a$]);

-- What finance sees.
select pg_temp.patch('public.admin_refund_queue()', array[
  $a$filter (where r.covers = 'processing_fee'), 0)::integer as fee_minor,$a$, $a$filter (where r.covers = 'processing_fee'), 0)::integer as fee_minor,
           coalesce(sum(r.amount_minor) filter (where r.covers = 'two_part_fee'), 0)::integer as two_part_minor,$a$]);
select pg_temp.patch('public.payment_margin_for_ids(uuid[])', array[
  $a$greatest(b.amount_minor - coalesce((select sum(r.amount_minor) from public.refunds r
          where r.payment_id = b.id and r.covers = 'price' and r.status <> 'failed'), 0), 0) / greatest(b.amount_minor, 1))::bigint
        + coalesce(b.staged_payment_fee_minor, 0) else 0 end as kept,$a$,
  $a$greatest(b.amount_minor - case when b.purpose = 'staged_fee' then 0 else coalesce(b.staged_payment_fee_minor, 0) + b.staged_fee_vat_minor end - coalesce((select sum(r.amount_minor) from public.refunds r
          where r.payment_id = b.id and r.covers = 'price' and r.status <> 'failed'), 0), 0)
          / greatest(b.amount_minor - case when b.purpose = 'staged_fee' then 0 else coalesce(b.staged_payment_fee_minor, 0) + b.staged_fee_vat_minor end, 1))::bigint
        + coalesce(b.staged_payment_fee_minor, 0) - coalesce((select sum(r.amount_minor - coalesce(r.vat_refund_minor, 0)) from public.refunds r
          where r.payment_id = b.id and r.covers = 'two_part_fee' and r.status <> 'failed'), 0) else 0 end as kept,$a$]);

-- The buyer is told the whole amount that comes back. The vendor hears about the price only.
select pg_temp.patch('public.dispute_words(uuid,text)', array[
  $a$  v_amount := public.format_naira_minor(coalesce(c.decision_amount_minor, 0));$a$,
  $a$  v_amount := public.format_naira_minor(coalesce(c.decision_amount_minor, 0) + case when v_buyer then coalesce((select sum(f.amount_minor) from public.refunds f join public.payments p on p.id = f.payment_id
    where p.booking_id = c.booking_id and f.covers = 'two_part_fee' and f.reason_code = 'dispute_resolution' and f.status <> 'failed'), 0)::integer else 0 end);$a$]);

notify pgrst, 'reload schema';
