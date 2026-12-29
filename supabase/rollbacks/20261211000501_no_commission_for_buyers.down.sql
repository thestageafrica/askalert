-- Takes back 20261211000501_no_commission_for_buyers.sql
grant select on public.payments, public.refunds, public.inspection_bookings, public.catalog_service_rules to authenticated;
grant select on public.services to anon, authenticated;
drop trigger if exists category_version_hide_commission on public.category_versions;
drop function if exists public.category_version_hide_commission();
do $$ begin
  if exists (select 1 from pg_attribute where attrelid = 'public.category_versions'::regclass and attname = 'commission_pct_private' and not attisdropped) then
    update public.category_versions set config = config || jsonb_build_object('commission_pct', commission_pct_private) where commission_pct_private is not null;
  end if;
end $$;
alter table public.category_versions drop column if exists commission_pct_private;
grant select on public.category_versions to anon, authenticated;
drop function public.service_apply_flutterwave_charge(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid, text, text, boolean, integer);

CREATE OR REPLACE FUNCTION public.get_buyer_invoice(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_pay record;
  v_rs  jsonb;
begin
  select p.*, u.display_name as buyer_name, u.phone as buyer_phone
  into v_pay
  from public.payments p
  join public.profiles u on u.id = p.buyer_user_id
  where p.id = p_payment_id
    and (p.buyer_user_id = auth.uid() or public.is_admin());

  if not found then
    raise exception 'not_found_or_forbidden' using errcode = '42501';
  end if;

  v_rs := coalesce(v_pay.rates_snapshot, '{}'::jsonb);

  return jsonb_build_object(
    'invoice_number',   coalesce(v_pay.invoice_number, 'PENDING'),
    'payment_id',       v_pay.id,
    'purpose',          v_pay.purpose,
    'status',           v_pay.status,
    'paid_at',          v_pay.paid_at,
    'buyer_name',       v_pay.buyer_name,
    'currency',         v_pay.currency,
    'net_minor',        coalesce(v_pay.net_minor, v_pay.amount_minor),
    'vat_minor',        coalesce(v_pay.vat_minor, 0),
    'gross_minor',      coalesce(v_pay.gross_minor, v_pay.amount_minor),
    'vat_rate_pct',     coalesce(v_pay.vat_pct_snapshot, v_rs->>'vat_pct', '0'),
    'staged_fee_minor', coalesce(v_pay.staged_payment_fee_minor, 0),
    'rates_snapshot',   v_rs,
    'created_at',       v_pay.created_at
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_payment_receipt_full(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid  uuid := auth.uid();
  v_pay  public.payments;
  v_vat  integer;
begin
  select * into v_pay from public.payments where id = p_payment_id;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;

  if v_pay.buyer_user_id <> v_uid
    and not public.is_admin()
    and not exists (
      select 1 from public.vendor_profiles vp
      where vp.id = v_pay.vendor_profile_id and vp.user_id = v_uid
    )
  then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  v_vat := coalesce(v_pay.vat_minor, 0);

  return jsonb_build_object(
    'receipt_number',    coalesce(v_pay.receipt_number, v_pay.id::text),
    'purpose',           v_pay.purpose,
    'purpose_label',     case v_pay.purpose
                           when 'inspection_fee'     then 'Inspection fee'
                           when 'inspection_balance' then 'Job balance'
                           when 'job_balance'        then 'Job balance'
                           when 'service_payment'    then 'Service payment'
                           when 'booking'            then 'Service payment'
                           when 'change_order'       then 'Extra work'
                           when 'buyer_starter'      then 'Starter pass'
                           when 'vendor_pro'         then 'Vendor Pro plan'
                           when 'credit_topup'       then 'Credit top-up'
                           when 'staged_fee'         then 'Pay-in-stages fee'
                           else 'Payment'
                         end,
    'amount_minor',      v_pay.amount_minor,
    'commission_minor',  coalesce(v_pay.commission_minor, 0),
    'vat_minor',         v_vat,
    'vat_line',          case when v_vat > 0
                           then jsonb_build_object('label', 'VAT 7.5%', 'amount_minor', v_vat)
                           else null end,
    'vendor_amount_minor', coalesce(v_pay.vendor_amount_minor, 0),
    'currency',          v_pay.currency,
    'status',            v_pay.status,
    'paid_at',           v_pay.paid_at,
    'reference',         coalesce(v_pay.tx_ref, v_pay.provider_ref, v_pay.id::text),
    'provider',          v_pay.provider
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.service_apply_flutterwave_charge(p_tx_ref text, p_provider_ref text, p_provider_event_id text, p_amount_minor integer, p_currency text, p_flw_status text, p_flw_tx_id bigint, p_app_fee_minor integer DEFAULT NULL::integer, p_merchant_fee_minor integer DEFAULT NULL::integer, p_amount_settled_minor integer DEFAULT NULL::integer, p_requested_payment_id uuid DEFAULT NULL::uuid, p_card_country text DEFAULT NULL::text, p_payment_type text DEFAULT NULL::text, p_is_local boolean DEFAULT NULL::boolean, p_stampduty_minor integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.payment_attempts;
begin
  select * into a from public.payment_attempts where tx_ref = p_tx_ref and charge_usd_cents is not null;
  if a.id is not null and upper(coalesce(p_currency, '')) = 'USD' and p_amount_minor = a.charge_usd_cents then
    return public.service_apply_flutterwave_charge_pre424(p_tx_ref, p_provider_ref, p_provider_event_id, a.charge_minor, 'NGN', p_flw_status, p_flw_tx_id,
      round(p_app_fee_minor::numeric * a.charge_minor / a.charge_usd_cents)::integer, round(p_merchant_fee_minor::numeric * a.charge_minor / a.charge_usd_cents)::integer,
      round(p_amount_settled_minor::numeric * a.charge_minor / a.charge_usd_cents)::integer, p_requested_payment_id, p_card_country, p_payment_type, p_is_local, p_stampduty_minor);
  end if;
  return public.service_apply_flutterwave_charge_pre424(p_tx_ref, p_provider_ref, p_provider_event_id, p_amount_minor, case when a.id is not null then 'USD' else p_currency end, p_flw_status, p_flw_tx_id,
    p_app_fee_minor, p_merchant_fee_minor, p_amount_settled_minor, p_requested_payment_id, p_card_country, p_payment_type, p_is_local, p_stampduty_minor);
end;
$function$;

CREATE OR REPLACE FUNCTION public.record_collection_fee(p_payment_id uuid, p_fee_minor integer, p_source text DEFAULT 'flutterwave_response'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_id uuid;
begin
  -- Idempotent: one collection fee per payment
  if exists (select 1 from public.processor_fees where payment_id = p_payment_id and kind = 'collection') then
    select id into v_id from public.processor_fees
    where payment_id = p_payment_id and kind = 'collection' limit 1;
    return v_id;
  end if;

  insert into public.processor_fees (payment_id, kind, provider, amount_minor, currency, bearer, source)
  values (p_payment_id, 'collection', 'flutterwave',
          coalesce(p_fee_minor, 0), 'NGN', 'platform',
          coalesce(p_source, 'estimate'))
  returning id into v_id;

  -- Write expense ledger entry
  insert into public.ledger_entries (
    payment_id, account,
    direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
  ) values (
    p_payment_id, 'processor_fees_expense',
    'debit', coalesce(p_fee_minor, 0), coalesce(p_fee_minor, 0), 0,
    'NGN', 'collection_fee_expense', 'FLW collection fee (bearer: platform)'
  );

  return v_id;
end;
$function$;


revoke all on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid, text, text, boolean, integer) from public, anon, authenticated;
grant execute on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid, text, text, boolean, integer) to service_role;
notify pgrst, 'reload schema';
