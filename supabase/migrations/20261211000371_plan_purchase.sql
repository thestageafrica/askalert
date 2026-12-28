-- Plans and credits, part 3: buying a plan for 1 to 6 months through the same invoice-first checkout. The price, term
-- discount and VAT are worked out here; the processing fee is added at checkout as for any purchase. Other purposes go to the
-- function as migration 351 left it.
-- Down: supabase/rollbacks/20261211000371_plan_purchase.down.sql

create or replace function public.plan_upgrade_credit(p_user uuid, p_mode text)
returns integer language sql stable security definer set search_path = public as $$
  select 0;
$$;
revoke all on function public.plan_upgrade_credit(uuid, text) from public, anon, authenticated;

-- What a purchase would cost this person today, and when it would run.
create or replace function public.plan_quote(p_user uuid, p_plan_id text, p_months integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  p public.plans; cur public.subscriptions; v_pct integer; v_unit integer; v_list integer; v_term integer;
  v_credit integer := 0; v_payable integer; v_kind text; v_starts timestamptz; v_now timestamptz := timezone('utc', now());
  v_rates public.rate_settings; v_vat integer := 0; v_net integer; v_total integer;
begin
  select * into p from public.plans where id = p_plan_id;
  if p.id is null or p.disabled or public.plan_is_free(p.id) then
    raise exception 'plan_unavailable' using errcode = '22023';
  end if;
  select pct into v_pct from public.plan_term_discounts where months = p_months;
  if v_pct is null then raise exception 'term_invalid' using errcode = '22023'; end if;
  v_unit := public.plan_checkout_price(p.id);
  if v_unit is null or v_unit <= 0 then raise exception 'plan_unavailable' using errcode = '22023'; end if;
  v_list := v_unit * p_months;
  v_term := round(v_list * (100 - v_pct) / 10000.0)::integer * 100;

  cur := public.ensure_plan_assignment(p_user, p.audience);
  v_kind := case when public.plan_is_free(cur.plan_id) then 'new'
                 when p.ladder_rank > public.plan_rank(cur.plan_id) then 'upgrade'
                 when p.id = cur.plan_id then 'extend' else 'change' end;
  if v_kind = 'upgrade' then v_credit := least(public.plan_upgrade_credit(p_user, p.audience), v_term); end if;
  v_starts := case when v_kind in ('new', 'upgrade') then v_now else greatest(public.plan_paid_until(p_user, p.audience), v_now) end;
  v_payable := v_term - v_credit;

  v_rates := public.get_active_rate_settings();
  v_net := v_payable; v_total := v_payable;
  if v_rates.vat_enabled and v_payable > 0 then
    if v_rates.prices_include_vat then
      v_net := floor(v_payable::numeric / (1 + v_rates.vat_pct / 100) + 0.5)::integer;
      v_vat := v_payable - v_net;
    else
      v_vat := floor(v_payable::numeric * v_rates.vat_pct / 100 + 0.5)::integer;
      v_total := v_payable + v_vat;
    end if;
  end if;

  return jsonb_build_object('plan_id', p.id, 'plan_name', p.name, 'mode', p.audience, 'months', p_months, 'kind', v_kind,
    'unit_minor', v_unit, 'list_minor', v_list, 'discount_pct', v_pct, 'discount_minor', v_list - v_term, 'term_minor', v_term,
    'credit_minor', v_credit, 'payable_minor', v_payable, 'net_minor', v_net, 'vat_minor', v_vat, 'total_minor', v_total,
    'vat_enabled', v_rates.vat_enabled, 'vat_pct', v_rates.vat_pct, 'vat_inclusive', v_rates.prices_include_vat,
    'rates_id', v_rates.id, 'starts_at', v_starts, 'ends_at', v_starts + make_interval(months => p_months));
end;
$$;
revoke all on function public.plan_quote(uuid, text, integer) from public, anon, authenticated;

alter function public.create_payment_invoice(text, jsonb, text) rename to create_payment_invoice_pre371;
revoke all on function public.create_payment_invoice_pre371(text, jsonb, text) from public, anon, authenticated;

create function public.create_payment_invoice(p_purpose text, p_ref_ids jsonb default '{}'::jsonb, p_mode text default 'buyer')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_mode text := coalesce(nullif(trim(p_mode), ''), 'buyer');
  v_plan text; v_months integer; q jsonb; v_hours integer := 24; v_expires timestamptz; v_description text;
  v_snapshot jsonb; v_pay_number text; v_payment_id uuid; v_rates public.rate_settings;
begin
  if p_purpose is null or p_purpose not in ('buyer_starter', 'vendor_pro', 'plan') then
    return public.create_payment_invoice_pre371(p_purpose, p_ref_ids, p_mode);
  end if;
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if v_mode not in ('buyer', 'vendor') then raise exception 'invalid_mode: %', v_mode using errcode = '22023'; end if;

  v_plan := case p_purpose when 'buyer_starter' then 'plan_buyer_starter' when 'vendor_pro' then 'plan_vendor_pro' else p_ref_ids ->> 'plan_id' end;
  if p_purpose = 'plan' and v_plan in ('plan_buyer_starter', 'plan_vendor_pro') then
    raise exception 'invalid_purpose: %', p_purpose using errcode = '22023';
  end if;
  if not exists (select 1 from public.plans where id = v_plan and audience = v_mode) then
    raise exception 'invalid_mode_for_purpose' using errcode = '22023';
  end if;
  if coalesce(p_ref_ids ->> 'months', '1') !~ '^[1-6]$' then raise exception 'term_invalid' using errcode = '22023'; end if;
  v_months := coalesce((p_ref_ids ->> 'months')::integer, 1);

  q := public.plan_quote(v_uid, v_plan, v_months);
  if (q ->> 'payable_minor')::integer <= 0 then raise exception 'nothing_to_pay' using errcode = '22023'; end if;

  begin
    select (value #>> '{}')::integer into v_hours from public.app_settings where key = 'payment.invoice_expiry_hours';
  exception when others then v_hours := 24;
  end;
  v_expires := timezone('utc', now()) + make_interval(hours => coalesce(v_hours, 24));
  v_rates := public.get_active_rate_settings();
  v_description := (q ->> 'plan_name') || ' plan, ' || v_months || case when v_months = 1 then ' month' else ' months' end;

  v_snapshot := jsonb_build_object(
    'purpose', p_purpose, 'mode', v_mode,
    'line_items', jsonb_build_array(jsonb_build_object('label', v_description, 'unit_minor', q -> 'unit_minor', 'quantity', v_months, 'total_minor', q -> 'list_minor')),
    'subtotal_minor', q -> 'list_minor', 'discount_minor', q -> 'discount_minor', 'discount_pct', q -> 'discount_pct',
    'upgrade_credit_minor', q -> 'credit_minor',
    'vat_enabled', q -> 'vat_enabled', 'vat_pct', q -> 'vat_pct', 'vat_inclusive', q -> 'vat_inclusive', 'vat_minor', q -> 'vat_minor',
    'net_minor', q -> 'net_minor', 'staged_fee_minor', 0, 'total_minor', q -> 'total_minor', 'currency', 'NGN', 'rates_id', q -> 'rates_id',
    'for_label', v_description, 'billed_to_label', 'Your AskAlert account', 'computed_at', timezone('utc', now()));

  update public.payments set status = 'cancelled', cancelled_at = timezone('utc', now())
   where buyer_user_id = v_uid and purpose in ('buyer_starter', 'vendor_pro', 'plan')
     and status in ('pending_payment', 'pending') and coalesce(meta ->> 'mode', 'buyer') = v_mode;

  v_pay_number := public.get_next_pay_number();
  insert into public.payments (buyer_user_id, provider, purpose, amount_minor, currency, status, description, pay_number,
    breakdown_snapshot, expires_at, net_minor, gross_minor, vat_minor, meta, rates_snapshot)
  values (v_uid, 'flutterwave', p_purpose, (q ->> 'total_minor')::integer, 'NGN', 'pending_payment', v_description, v_pay_number,
    v_snapshot, v_expires, (q ->> 'net_minor')::integer, (q ->> 'total_minor')::integer, (q ->> 'vat_minor')::integer,
    jsonb_build_object('ref_ids', p_ref_ids, 'purpose', p_purpose, 'mode', v_mode, 'plan_id', v_plan, 'months', v_months, 'quote', q),
    row_to_json(v_rates)::jsonb)
  returning id into v_payment_id;

  return jsonb_build_object('payment_id', v_payment_id, 'pay_number', v_pay_number, 'total_minor', q -> 'total_minor', 'currency', 'NGN',
    'expires_at', v_expires, 'status', 'pending_payment', 'mode', v_mode, 'breakdown', v_snapshot);
end;
$$;
revoke all on function public.create_payment_invoice(text, jsonb, text) from public, anon;
grant execute on function public.create_payment_invoice(text, jsonb, text) to authenticated, service_role;

-- A plan added by a super admin is paid for as purpose 'plan'; apply it once the earlier function has issued the receipt.
alter function public.service_confirm_plan_payment(uuid) rename to service_confirm_plan_payment_pre371;
revoke all on function public.service_confirm_plan_payment_pre371(uuid) from public, anon, authenticated;

create function public.service_confirm_plan_payment(p_payment_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_result jsonb; pay public.payments; v_plan jsonb; v_mode text;
begin
  v_result := public.service_confirm_plan_payment_pre371(p_payment_id);
  select * into pay from public.payments where id = p_payment_id;
  if pay.purpose = 'plan' and pay.meta ? 'plan_id' then
    v_mode := coalesce(pay.meta ->> 'mode', 'buyer');
    v_plan := public.service_assign_plan_on_purchase(pay.buyer_user_id, v_mode, null, 30, p_payment_id);
    begin
      perform public.notify(pay.buyer_user_id::text, v_mode, 'purchase.confirmed',
        jsonb_build_object('description', 'Your ' || (v_plan ->> 'plan_name') || ' plan (active until '
          || to_char((v_plan ->> 'ends_at')::timestamptz at time zone 'Africa/Lagos', 'Mon DD, YYYY') || ')'),
        case v_mode when 'vendor' then '/vendor/plan/' else '/app/plan/' end, 'purchase.confirmed:' || p_payment_id::text);
    exception when others then
      raise notice 'service_confirm_plan_payment notify failed for %: %', p_payment_id, sqlstate;
    end;
  end if;
  return v_result;
end;
$$;
revoke all on function public.service_confirm_plan_payment(uuid) from public, anon, authenticated;
grant execute on function public.service_confirm_plan_payment(uuid) to service_role;

notify pgrst, 'reload schema';
