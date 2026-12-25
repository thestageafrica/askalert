-- =============================================================================
-- Migration 283: what a buyer reads as "paid" is what they paid, processing fee included.
--
-- payment_paid_figures() is the one place that answers: price, fee, total (a later top-up of the fee counts in the
-- payment it completes). Buyer notices, the booking timeline and WhatsApp, the invoice, the receipts list and the
-- closed-booking card read it. Vendor answers keep the price. No rate, VAT, commission or vendor share changes.
-- The admin fee check also gets the payment date and the provider rate actually observed.
-- Down: supabase/rollbacks/20261211000283_paid_amounts_include_fee.down.sql
-- =============================================================================

create or replace function public.payment_paid_figures(p_payment_id uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('price_minor', p.amount_minor, 'fee_minor', p.processing_fee_minor + t.extra,
                            'total_minor', p.amount_minor + p.processing_fee_minor + t.extra)
    from public.payments p
    cross join lateral (
      select coalesce(sum(c.amount_minor + c.processing_fee_minor), 0)::integer as extra
        from public.payments c
       where c.parent_payment_id = p.id and c.purpose = 'fee_topup' and c.status in ('paid', 'partially_refunded', 'refunded')
    ) t
   where p.id = p_payment_id;
$$;
revoke all on function public.payment_paid_figures(uuid) from public, anon, authenticated;
grant execute on function public.payment_paid_figures(uuid) to service_role;

-- App, push and WhatsApp-template data of the payer's receipt notices. ---------------------------
create or replace function public.payment_receipt_fee_line()
returns trigger
language plpgsql security definer set search_path = public
as $$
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
$$;
revoke all on function public.payment_receipt_fee_line() from public, anon, authenticated;

-- The booking timeline, which the buyer's WhatsApp messages are written from. -------------------
alter function public.get_booking_plan(uuid) rename to get_booking_plan_pre283;
revoke all on function public.get_booking_plan_pre283(uuid) from public, anon, authenticated;
grant execute on function public.get_booking_plan_pre283(uuid) to service_role;
create or replace function public.get_booking_plan(p_booking_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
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
$$;
revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

-- The invoice, receipt and tax invoice screen. ---------------------------------------------------
alter function public.get_payment_invoice(uuid) rename to get_payment_invoice_pre283;
revoke all on function public.get_payment_invoice_pre283(uuid) from public, anon, authenticated;
grant execute on function public.get_payment_invoice_pre283(uuid) to service_role;
create or replace function public.get_payment_invoice(p_payment_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  -- Raises for anyone who may not see this invoice.
  v jsonb := public.get_payment_invoice_pre283(p_payment_id);
  p public.payments;
  f jsonb;
begin
  select * into p from public.payments where id = p_payment_id;
  if p.status in ('paid', 'partially_refunded', 'refunded')
     and (p.buyer_user_id = auth.uid() or public.is_admin() or public.is_service_role()) then
    f := public.payment_paid_figures(p.id);
    v := v || jsonb_build_object('processing_fee_minor', f->'fee_minor', 'paid_total_minor', f->'total_minor');
  end if;
  return v;
end;
$$;
revoke all on function public.get_payment_invoice(uuid) from public, anon;
grant execute on function public.get_payment_invoice(uuid) to authenticated, service_role;

alter function public.get_payment_receipt(uuid) rename to get_payment_receipt_pre283;
revoke all on function public.get_payment_receipt_pre283(uuid) from public, anon, authenticated;
grant execute on function public.get_payment_receipt_pre283(uuid) to service_role;
create or replace function public.get_payment_receipt(p_payment_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v jsonb := public.get_payment_receipt_pre283(p_payment_id);
  p public.payments;
  f jsonb;
begin
  select * into p from public.payments where id = p_payment_id;
  if p.status in ('paid', 'partially_refunded', 'refunded')
     and (p.buyer_user_id = auth.uid() or public.is_admin() or public.is_service_role()) then
    f := public.payment_paid_figures(p.id);
    v := v || jsonb_build_object('processing_fee_minor', f->'fee_minor', 'paid_total_minor', f->'total_minor');
  end if;
  return v;
end;
$$;
revoke all on function public.get_payment_receipt(uuid) from public, anon, authenticated;
grant execute on function public.get_payment_receipt(uuid) to service_role;

-- The buyer's receipts list. A paid top-up is part of the payment it completed, so it is not listed again. ----
alter function public.buyer_list_payments() rename to buyer_list_payments_pre283;
revoke all on function public.buyer_list_payments_pre283() from public, anon, authenticated;
grant execute on function public.buyer_list_payments_pre283() to service_role;
create or replace function public.buyer_list_payments()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  -- The older function picks only the signed-in person's payments.
  v jsonb := public.buyer_list_payments_pre283();
begin
  return coalesce((
    select jsonb_agg(
             x.v || case when p.status in ('paid', 'partially_refunded', 'refunded') then
                      jsonb_build_object('paid_total_minor', public.payment_paid_figures(p.id)->'total_minor',
                                         'processing_fee_minor', public.payment_paid_figures(p.id)->'fee_minor')
                    else '{}'::jsonb end
             order by x.n)
      from jsonb_array_elements(v) with ordinality as x(v, n)
      join public.payments p on p.id = (x.v->>'id')::uuid
     where not (p.purpose = 'fee_topup' and p.status in ('paid', 'partially_refunded', 'refunded') and exists (
       select 1 from public.payments m where m.id = p.parent_payment_id and m.status in ('paid', 'partially_refunded', 'refunded')))
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.buyer_list_payments() from public, anon;
grant execute on function public.buyer_list_payments() to authenticated, service_role;

alter function public.booking_closure_summary(uuid) rename to booking_closure_summary_pre283;
revoke all on function public.booking_closure_summary_pre283(uuid) from public, anon, authenticated;
grant execute on function public.booking_closure_summary_pre283(uuid) to service_role;
create or replace function public.booking_closure_summary(p_booking_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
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
$$;
revoke all on function public.booking_closure_summary(uuid) from public, anon;
grant execute on function public.booking_closure_summary(uuid) to authenticated, service_role;

-- Fee check: each payment's date, and what the provider actually took as a share of the charge. --
alter function public.admin_payment_margin_report(timestamptz, timestamptz) rename to admin_payment_margin_report_pre283;
revoke all on function public.admin_payment_margin_report_pre283(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_payment_margin_report_pre283(timestamptz, timestamptz) to service_role;
create or replace function public.admin_payment_margin_report(p_from timestamptz default null, p_to timestamptz default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  -- The older function checks that the caller is an admin.
  v jsonb := public.admin_payment_margin_report_pre283(p_from, p_to);
  v_from timestamptz := coalesce(p_from, timezone('utc', now()) - interval '30 days');
  v_to timestamptz := coalesce(p_to, timezone('utc', now()));
  v_key text;
  v_rates jsonb;
  v_avg numeric;
begin
  foreach v_key in array array['variance', 'uncovered', 'negative_margin'] loop
    v := jsonb_set(v, array[v_key], coalesce((
      select jsonb_agg(x.v || jsonb_build_object('paid_at', p.paid_at) order by x.n)
        from jsonb_array_elements(v->v_key) with ordinality as x(v, n)
        join public.payments p on p.id = (x.v->>'payment_id')::uuid), '[]'::jsonb));
  end loop;
  with c as (
    select p.id, p.purpose, p.paid_at, p.card_class,
           coalesce(p.provider_cost_minor, a.fee_minor) as cost,
           p.amount_minor + p.processing_fee_minor as total,
           -- Worked out from our own rates because the provider gave no figure: not an observation.
           p.provider_cost_minor is not null and p.provider_cost_vat_minor is null as estimated
      from public.payments p
      left join public.processor_fee_actuals a on a.payment_id = p.id
     where p.paid_at >= v_from and p.paid_at < v_to and p.status in ('paid', 'partially_refunded', 'refunded')
       and coalesce(p.provider_cost_minor, a.fee_minor) is not null and p.amount_minor + p.processing_fee_minor > 0
  )
  select coalesce(jsonb_agg(jsonb_build_object('payment_id', id, 'purpose', purpose, 'paid_at', paid_at, 'card_class', card_class,
           'cost_minor', cost, 'total_minor', total, 'rate_pct', round(cost * 100.0 / total, 3), 'estimated', estimated)
           order by paid_at desc), '[]'::jsonb),
         round(sum(cost) filter (where not estimated) * 100.0 / nullif(sum(total) filter (where not estimated), 0), 3)
    into v_rates, v_avg
    from c;
  return v || jsonb_build_object('observed_rates', v_rates, 'average_rate_pct', v_avg);
end;
$$;
revoke all on function public.admin_payment_margin_report(timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_payment_margin_report(timestamptz, timestamptz) to authenticated, service_role;
