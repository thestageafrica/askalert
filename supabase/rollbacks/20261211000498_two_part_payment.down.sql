-- Undo 498: the payout plans of 444 come back as they were. Splits already paid keep their parts.
drop function public.buyer_checkout_quote(uuid, text, text, integer);
drop function public.buyer_payment_check(uuid, uuid, integer);
drop function public.buyer_choose_split(uuid, integer);

CREATE OR REPLACE FUNCTION public.bookings_payout_plan()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_left integer; v_purpose text;
begin
  if tg_op = 'INSERT' then
    if new.payout_plan is null and new.quote_id is not null then
      select q.payout_plan into new.payout_plan from public.quotes q where q.id = new.quote_id;
    end if;
  elsif new.job_price_minor is distinct from old.job_price_minor and new.job_price_minor is not null then
    v_left := greatest(new.job_price_minor - coalesce(new.credited_fee_minor, 0), 0);
    v_purpose := case when coalesce(new.credited_fee_minor, 0) > 0 then 'inspection_balance' else 'service_payment' end;
    new.payout_plan := case when v_left > 0 then public.staged_plan_for(new.vendor_profile_id, public.booking_category(new), v_left,
      public.staged_vendor_share(v_left, v_purpose, new.id, case when v_purpose = 'inspection_balance' then new.job_price_minor end, 0)) end;
    new.payout_plan_confirmed := null;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.vendor_payout_plan_preview(p_category text, p_price_minor integer, p_booking_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare vp public.vendor_profiles; b public.bookings; v_cat text := p_category; v_price integer := p_price_minor; v_share integer; v_plan jsonb; v_fee jsonb := public.payout_fee_current_snapshot(); v_parts jsonb;
begin
  select * into vp from public.vendor_profiles where user_id = auth.uid() limit 1;
  if vp.id is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  if not public.feature_on('staged_payout') or coalesce(p_price_minor, 0) <= 0 then return jsonb_build_object('plan', null); end if;
  if p_booking_id is not null then
    select * into b from public.bookings where id = p_booking_id and vendor_profile_id = vp.id;
    if b.id is null then raise exception 'not_authorised' using errcode = '42501'; end if;
    v_cat := public.booking_category(b);
    v_price := greatest(p_price_minor - coalesce(b.credited_fee_minor, 0), 0);
  end if;
  if v_price = 0 then return jsonb_build_object('plan', null); end if;
  v_share := public.staged_vendor_share(v_price, case when v_price < p_price_minor then 'inspection_balance' else 'service_payment' end, b.id, case when v_price < p_price_minor then p_price_minor end, 0);
  v_plan := public.staged_plan_for(vp.id, v_cat, v_price, v_share);
  if v_plan is null then return jsonb_build_object('plan', null); end if;
  select jsonb_agg(jsonb_build_object('name', q.s->>'name', 'pct', (q.s->>'pct')::integer, 'trigger', q.s->>'trigger', 'gross_minor', q.amount, 'fee_minor', q.fee, 'net_minor', q.amount - q.fee) order by q.n)
    into v_parts from (
      select x.s, x.n, x.amount, (f->>'deducted_fee_minor')::integer + (f->>'deducted_stamp_minor')::integer as fee from (
        select s, n, case when n = jsonb_array_length(v_plan->'stages')
                          then v_share - (select coalesce(sum((v_share::bigint * (e.v->>'pct')::integer / 100)::integer), 0)::integer from jsonb_array_elements(v_plan->'stages') with ordinality e(v, m) where e.m < n)
                          else (v_share::bigint * (s->>'pct')::integer / 100)::integer end as amount
          from jsonb_array_elements(v_plan->'stages') with ordinality z(s, n)) x
      cross join lateral public.payout_fee_for(v_fee, x.amount::bigint) f) q;
  return jsonb_build_object('plan', jsonb_build_object('id', v_plan->'plan_id', 'name', v_plan->'name', 'parts', v_parts),
    'one_payment_fee_minor', (public.payout_fee_for(v_fee, v_share::bigint)->>'deducted_fee_minor')::integer + (public.payout_fee_for(v_fee, v_share::bigint)->>'deducted_stamp_minor')::integer,
    'choices', (select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.is_default desc, p.name) from public.staged_payout_plans p where p.active));
end;
$function$;

CREATE OR REPLACE FUNCTION public.buyer_payment_check(p_quote_id uuid DEFAULT NULL::uuid, p_booking_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid(); q public.quotes; b public.bookings; v_price integer; v_purpose text; v_plan jsonb; v_quote jsonb;
  r public.rate_settings; v_split jsonb; v_total integer; v_snap jsonb;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_booking_id is not null then
    select * into b from public.bookings where id = p_booking_id and buyer_user_id = v_uid;
    if b.id is null then raise exception 'not_authorised' using errcode = '42501'; end if;
    v_purpose := case when b.current_stage = 'inspection_fee' then 'inspection_fee' when coalesce(b.credited_fee_minor, 0) > 0 then 'inspection_balance' else 'service_payment' end;
    v_quote := public.booking_payment_quote(b, v_purpose);
    if not coalesce((v_quote->>'ok')::boolean, false) then raise exception 'payment_not_allowed_now' using errcode = '22023'; end if;
    v_price := (v_quote->>'amount_minor')::integer;
    v_plan := case when v_purpose <> 'inspection_fee' then b.payout_plan end;
  else
    select x.* into q from public.quotes x join public.requests rq on rq.id = x.request_id where x.id = p_quote_id and rq.buyer_user_id = v_uid;
    if q.id is null then raise exception 'not_authorised' using errcode = '42501'; end if;
    v_price := q.amount_minor;
    v_purpose := case when q.kind = 'inspection_offer' then 'inspection_fee' else 'service_payment' end;
    v_plan := q.payout_plan;
  end if;
  if not public.feature_on('staged_payout') then v_plan := null; end if;
  select * into r from public.get_active_rate_settings();
  v_split := public.split_payment(v_price, v_purpose, public.booking_split_settings(row_to_json(r)::jsonb, b.id), 0, case when v_purpose = 'inspection_balance' then b.job_price_minor end);
  v_total := v_price + case when coalesce((v_split->>'vat_on_top')::boolean, false) then (v_split->>'vat_minor')::integer else 0 end;
  v_snap := public.processing_line(public.processing_snapshot_for(r, v_purpose), v_total, 'local');
  return jsonb_build_object('price_minor', v_price, 'vat_minor', v_total - v_price, 'processing_fee_minor', v_snap->'fee_minor', 'total_minor', v_snap->'total_minor',
    'plan', case when v_plan is not null then jsonb_build_object('key', public.payout_plan_key(v_plan), 'name', v_plan->'name', 'stages', v_plan->'stages',
      'answer_days', public.usage_setting('staged_auto_release_days', 3), 'after_days', public.usage_setting('staged_after_done_days', 7)) end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.buyer_checkout_quote(p_quote_id uuid, p_idempotency_key text DEFAULT NULL::text, p_plan_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_accept jsonb;
  v_booking_id uuid;
  v_inspection_id uuid;
  v_pay jsonb;
begin
  v_accept := public.buyer_accept_quote(p_quote_id);
  v_booking_id := (v_accept->>'booking_id')::uuid;
  v_inspection_id := (v_accept->>'inspection_booking_id')::uuid;

  if v_inspection_id is not null then
    v_pay := public.buyer_initiate_inspection_payment(v_inspection_id, p_idempotency_key);
    return v_accept || jsonb_build_object('payment', v_pay);
  end if;

  if v_booking_id is not null then
    if p_plan_key is not null then perform public.buyer_confirm_payout_plan(v_booking_id, p_plan_key); end if;
    v_pay := public.buyer_initiate_booking_payment(v_booking_id, p_idempotency_key);
    return v_accept || jsonb_build_object('payment', v_pay);
  end if;

  return v_accept || jsonb_build_object('payment', null);
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_booking_payment(p_booking_id uuid, p_purpose text, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid      uuid := auth.uid();
  v_b        public.bookings;
  v_quote    jsonb;
  v_amount   integer;
  v_settings public.payment_provider_settings;
  v_existing public.payments;
  v_key      text;
  v_tx_ref   text;
  v_id       uuid;
  v_meta     jsonb := '{}'::jsonb;
  v_rates    public.rate_settings;
  v_split    jsonb;
  v_credit_c integer := 0;
  v_vat      integer := 0;
  v_pay_no   text;
  v_hours    integer := 24;
  v_expires  timestamptz;
  v_vendor   text;
  v_for      text;
  v_snapshot jsonb;
  v_gross    integer;
  v_on_top   boolean := false;
  v_plan     jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_purpose not in ('inspection_fee', 'inspection_balance', 'service_payment', 'change_order') then
    raise exception 'unsupported_purpose' using errcode = '22023';
  end if;

  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found or v_b.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  v_quote := public.booking_payment_quote(v_b, p_purpose);
  if not coalesce((v_quote->>'ok')::boolean, false) then
    -- A stage that is already paid is reported as such, not as "not allowed".
    if exists (
      select 1 from public.payments p
       where p.purpose = p_purpose and p.status = 'paid'
         and (p.booking_id = v_b.id
              or (v_b.inspection_booking_id is not null and p.inspection_booking_id = v_b.inspection_booking_id))
         and p_purpose <> 'change_order'
    ) then
      raise exception 'already_paid' using errcode = '22023';
    end if;
    raise exception '%', coalesce(v_quote->>'error', 'payment_not_allowed_now') using errcode = '22023';
  end if;

  v_amount := (v_quote->>'amount_minor')::integer;
  if p_purpose in ('service_payment', 'inspection_balance') and public.feature_on('staged_payout') then
    v_plan := v_b.payout_plan;
  end if;
  if v_quote ? 'change_id' then
    v_meta := jsonb_build_object('change_id', v_quote->>'change_id');
  end if;

  select * into v_settings from public.payment_provider_settings where id = 'default';
  if not found then
    raise exception 'provider_settings_missing' using errcode = 'P0002';
  end if;

  v_key := nullif(trim(coalesce(p_idempotency_key, '')), '');
  if v_key is not null then
    select * into v_existing from public.payments where idempotency_key = v_key;
    if found then
      return jsonb_build_object(
        'payment_id', v_existing.id, 'tx_ref', v_existing.tx_ref, 'status', v_existing.status,
        'amount_minor', v_existing.amount_minor, 'currency', v_existing.currency,
        'purpose', v_existing.purpose, 'label', v_quote->>'label',
        'sandbox', v_settings.sandbox, 'checkout_url', v_existing.checkout_url,
        'idempotent', true);
    end if;
  end if;

  -- An unpaid invoice past its expiry is closed so a fresh one can be made.
  update public.payments p
     set status = 'cancelled', cancelled_at = timezone('utc', now()),
         failed_reason = 'expired', updated_at = timezone('utc', now())
   where p.purpose = p_purpose
     and p.status in ('pending', 'pending_payment', 'draft')
     and p.expires_at is not null and p.expires_at <= timezone('utc', now())
     and (p.booking_id = v_b.id
          or (v_b.inspection_booking_id is not null and p.inspection_booking_id = v_b.inspection_booking_id));

  -- One open payment per stage: return it instead of creating another.
  select * into v_existing
    from public.payments p
   where p.purpose = p_purpose
     and p.status in ('pending', 'pending_payment', 'draft', 'processing')
     and (p.booking_id = v_b.id
          or (v_b.inspection_booking_id is not null and p.inspection_booking_id = v_b.inspection_booking_id))
     and (p_purpose <> 'change_order' or p.meta->>'change_id' = v_quote->>'change_id')
   order by p.created_at desc
   limit 1;
  if found then
    if coalesce(v_existing.base_minor, v_existing.amount_minor) = v_amount
       and (v_plan is null or v_plan = nullif(v_existing.breakdown_snapshot->'payout_plan', 'null'::jsonb)) then
      return jsonb_build_object(
        'payment_id', v_existing.id, 'tx_ref', v_existing.tx_ref, 'status', v_existing.status,
        'amount_minor', v_existing.amount_minor, 'currency', v_existing.currency,
        'purpose', v_existing.purpose, 'label', v_quote->>'label',
        'sandbox', v_settings.sandbox, 'checkout_url', v_existing.checkout_url,
        'idempotent', true);
    end if;
    -- The price changed since it was created: the old link must not be used.
    update public.payments
       set status = 'cancelled', cancelled_at = timezone('utc', now()),
           failed_reason = 'amount_changed', updated_at = timezone('utc', now())
     where id = v_existing.id;
  end if;

  if v_plan is not null and v_b.payout_plan_confirmed is distinct from public.payout_plan_key(v_plan) then
    raise exception 'plan_not_confirmed' using errcode = '22023';
  end if;

  -- The invoice the buyer sees: same shape as a plan invoice. AskAlert VAT is charged on the
  -- AskAlert commission only, and comes out of the vendor share, so the buyer total is unchanged.
  v_rates := public.get_active_rate_settings();
  select coalesce(sum(p.commission_minor), 0)::integer into v_credit_c
    from public.payments p
   where p.purpose = 'inspection_fee' and p.status in ('paid', 'partially_refunded')
     and (p.booking_id = v_b.id
          or (v_b.inspection_booking_id is not null and p.inspection_booking_id = v_b.inspection_booking_id));
  v_split := public.split_payment(v_amount, p_purpose, public.booking_split_settings(row_to_json(v_rates)::jsonb, v_b.id),
    case when p_purpose = 'inspection_balance' then v_credit_c else 0 end,
    case when p_purpose = 'inspection_balance' then v_b.job_price_minor else null end);
  v_vat := coalesce((v_split->>'vat_minor')::integer, 0);
  v_on_top := coalesce((v_split->>'vat_on_top')::boolean, false);
  v_gross := v_amount + case when v_on_top then v_vat else 0 end;
  begin
    v_hours := public.usage_setting('service_invoice_hours', 168);
  exception when others then null; end;
  v_expires := timezone('utc', now()) + make_interval(hours => greatest(coalesce(v_hours, 24), 1));
  v_pay_no := public.get_next_pay_number();
  select coalesce(nullif(vp.business_name, ''), vp.display_name) into v_vendor
    from public.vendor_profiles vp where vp.id = v_b.vendor_profile_id;
  v_for := (v_quote->>'label') || case when v_vendor is not null then ' — ' || v_vendor else '' end;
  v_snapshot := jsonb_build_object(
    'purpose',          p_purpose,
    'line_items',       jsonb_build_array(jsonb_build_object(
                          'label', v_quote->>'label', 'unit_minor', v_amount, 'quantity', 1, 'total_minor', v_amount)),
    'subtotal_minor',   v_amount,
    'discount_minor',   0,
    'vat_enabled',      v_rates.vat_enabled,
    'vat_pct',          v_rates.vat_pct,
    'vat_inclusive',    not v_on_top,
    'vat_minor',        v_vat,
    'vat_label',        'VAT on AskAlert service fee',
    'net_minor',        case when v_on_top then v_amount else v_amount - v_vat end,
    'staged_fee_minor', 0,
    'total_minor',      v_gross,
    'currency',         v_b.currency,
    'for_label',        v_for,
    'billed_to_label',  'Your AskAlert account',
    'commission_pct',   (v_split->>'commission_pct')::numeric,
    'commission_minor', (v_split->>'commission_minor')::integer,
    'rates_id',         v_rates.id,
    'computed_at',      timezone('utc', now())
  );

  if v_plan is not null then
    v_snapshot := v_snapshot || jsonb_build_object('payout_plan', v_plan);
  end if;

  v_tx_ref := 'aa_bk_' || replace(p_booking_id::text, '-', '') || '_' ||
              substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);

  insert into public.payments (
    booking_id, inspection_booking_id, buyer_user_id, vendor_profile_id,
    provider, purpose, amount_minor, currency, status, description,
    mode, tx_ref, idempotency_key, meta,
    pay_number, breakdown_snapshot, expires_at, net_minor, gross_minor, vat_minor, rates_snapshot
  ) values (
    v_b.id, v_b.inspection_booking_id, v_uid, v_b.vendor_profile_id,
    case when v_settings.sandbox then 'sandbox' else 'flutterwave' end,
    p_purpose, v_gross, v_b.currency, 'pending', v_quote->>'label',
    'DIRECT_SPLIT', v_tx_ref, v_key,
    v_meta || jsonb_build_object('sandbox', v_settings.sandbox, 'stage', v_b.current_stage),
    v_pay_no, v_snapshot, v_expires, case when v_on_top then v_amount else v_amount - v_vat end, v_gross, v_vat, row_to_json(v_rates)::jsonb
  )
  returning id into v_id;
  update public.payments set base_minor = v_amount where id = v_id;

  perform public.booking_write_event(p_booking_id, p_purpose || '_due', 'system', v_amount,
    jsonb_build_object('payment_id', v_id), 'due:' || v_id::text);

  return jsonb_build_object(
    'payment_id', v_id, 'tx_ref', v_tx_ref, 'status', 'pending',
    'amount_minor', v_gross, 'currency', v_b.currency,
    'purpose', p_purpose, 'label', v_quote->>'label',
    'sandbox', v_settings.sandbox, 'checkout_url', null,
    'redirect_url', rtrim(v_settings.redirect_base_url, '/') || '/app/payment/return/?payment=' || v_id::text,
    'idempotent', false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.write_payment_ledger_group(p_payment_id uuid, p_credited_commission integer DEFAULT 0, p_full_job_price_minor integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_pay        public.payments;
  v_rate       public.rate_settings;
  v_settings   jsonb;
  v_split      jsonb;
  v_group_id   uuid := gen_random_uuid();
  v_payout_id  uuid;
  v_ref        text;
  v_booking_id uuid;
  v_credited   integer := coalesce(p_credited_commission, 0);
  v_full_job   integer := p_full_job_price_minor;
  v_stage      text;
begin
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;
  if v_pay.status <> 'paid' then
    raise exception 'payment_not_paid: status is %', v_pay.status using errcode = '23000';
  end if;

  if exists (
    select 1 from public.ledger_entries
    where payment_id = p_payment_id and entry_group_id is not null
    limit 1
  ) then
    select entry_group_id into v_group_id
    from public.ledger_entries
    where payment_id = p_payment_id and entry_group_id is not null
    limit 1;
    return jsonb_build_object('entry_group_id', v_group_id, 'idempotent', true);
  end if;

  v_booking_id := coalesce(
    v_pay.booking_id,
    (select ib.booking_id from public.inspection_bookings ib where ib.id = v_pay.inspection_booking_id)
  );

  -- The balance after a visit: commission is on the full job price, less what the
  -- fee's platform share already took.
  if v_pay.purpose in ('inspection_balance', 'job_balance') and v_booking_id is not null then
    if v_full_job is null then
      select b.job_price_minor into v_full_job from public.bookings b where b.id = v_booking_id;
    end if;
    if coalesce(p_credited_commission, 0) = 0 then
      select coalesce(sum(p.commission_minor), 0)::integer into v_credited
        from public.payments p
       where p.purpose = 'inspection_fee' and p.status in ('paid', 'refunded', 'partially_refunded')
         and (p.booking_id = v_booking_id
              or p.inspection_booking_id = (select b.inspection_booking_id from public.bookings b where b.id = v_booking_id));
    end if;
  end if;

  select * into v_rate from public.get_active_rate_settings();
  if not found then
    raise exception 'rate_settings_missing' using errcode = '23000';
  end if;
  v_settings := public.booking_split_settings(row_to_json(v_rate)::jsonb, v_booking_id);

  v_split := public.split_payment(
    coalesce(v_pay.base_minor, v_pay.amount_minor),
    case when v_pay.purpose = 'job_balance' then 'inspection_balance' else v_pay.purpose end,
    v_settings,
    v_credited,
    v_full_job
  );

  update public.payments
  set
    commission_pct_snapshot = (v_split->>'commission_pct')::numeric,
    vat_pct_snapshot        = (v_split->>'vat_pct')::numeric,
    commission_minor        = (v_split->>'commission_minor')::integer,
    vat_minor               = (v_split->>'vat_minor')::integer,
    vendor_amount_minor     = (v_split->>'vendor_amount_minor')::integer,
    processor_fee_minor     = (v_split->>'processor_fee_minor')::integer
  where id = p_payment_id;

  insert into public.ledger_entries (
    entry_group_id, payment_id, booking_id, account,
    direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
  ) values (
    v_group_id, p_payment_id, v_booking_id, 'booking_funds',
    'debit', v_pay.amount_minor, v_pay.amount_minor, 0, 'NGN', 'recv', 'Payment received'
  );

  if (v_split->>'platform_net_minor')::integer > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group_id, p_payment_id, v_booking_id, 'platform_commission',
      'credit', (v_split->>'platform_net_minor')::integer, 0, (v_split->>'platform_net_minor')::integer,
      'NGN', 'commission', 'Platform commission'
    );
  end if;

  if (v_split->>'processor_fee_minor')::integer > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group_id, p_payment_id, v_booking_id, 'processor_fees',
      'credit', (v_split->>'processor_fee_minor')::integer, 0, (v_split->>'processor_fee_minor')::integer,
      'NGN', 'proc_fee', 'Processor fee'
    );
  end if;

  if (v_split->>'vat_minor')::integer > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group_id, p_payment_id, v_booking_id, 'vat_payable',
      'credit', (v_split->>'vat_minor')::integer, 0, (v_split->>'vat_minor')::integer,
      'NGN', 'vat', 'VAT on commission'
    );
  end if;

  if (v_split->>'vendor_amount_minor')::integer > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group_id, p_payment_id, v_booking_id, 'vendor_payable',
      'credit', (v_split->>'vendor_amount_minor')::integer, 0, (v_split->>'vendor_amount_minor')::integer,
      'NGN', 'vendor', 'Vendor payable'
    );
  end if;

  perform public.assert_ledger_group_balanced(v_group_id);

  -- The payout row exists from now; it is released later (see release rules).
  if v_pay.vendor_profile_id is not null
     and (v_split->>'vendor_amount_minor')::integer > 0
  then
    v_stage := case when v_pay.purpose = 'change_order'
                    then 'change_order_' || substr(replace(v_pay.id::text, '-', ''), 1, 8)
                    else regexp_replace(v_pay.purpose, '[^a-z0-9_]', '', 'g') end;
    v_ref := 'PAY-' || coalesce(v_booking_id::text, v_pay.id::text) || '-' || v_stage;
    insert into public.payouts (
      vendor_profile_id, payment_id, booking_id,
      amount_minor, currency, status, method, stage, reference
    ) values (
      v_pay.vendor_profile_id, p_payment_id, v_booking_id,
      (v_split->>'vendor_amount_minor')::integer,
      'NGN', 'pending', 'direct_split', v_stage, v_ref
    )
    on conflict (reference) where reference is not null do nothing
    returning id into v_payout_id;
  end if;

  return jsonb_build_object(
    'entry_group_id', v_group_id,
    'split',          v_split,
    'payout_id',      v_payout_id,
    'idempotent',     false
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.write_booking_refund_ledger_group(p_refund_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ref      public.refunds;
  v_pay      public.payments;
  v_group    uuid := gen_random_uuid();
  v_booking  uuid;
  v_vendor   integer;
  v_vat      integer;
  v_comm     integer;
  v_proc     integer;
  v_base     integer;
  v_base_r   integer;
  v_from_proc integer;
  v_vendor_r integer;
  v_vat_r    integer;
  v_comm_r   integer;
  v_cn       text;
begin
  select * into v_ref from public.refunds where id = p_refund_id;
  select * into v_pay from public.payments where id = v_ref.payment_id;

  if exists (select 1 from public.ledger_entries where refund_id = p_refund_id) then
    return jsonb_build_object('idempotent', true);
  end if;

  v_booking := coalesce(v_pay.booking_id,
    (select ib.booking_id from public.inspection_bookings ib where ib.id = v_pay.inspection_booking_id));

  select
    coalesce(sum(credit_minor) filter (where account in ('vendor_payable', 'club_deposits')), 0),
    coalesce(sum(credit_minor) filter (where account = 'vat_payable'), 0),
    coalesce(sum(credit_minor) filter (where account = 'platform_commission'), 0),
    coalesce(sum(credit_minor) filter (where account = 'processor_fees'), 0)
  into v_vendor, v_vat, v_comm, v_proc
  from public.ledger_entries
  where payment_id = v_pay.id and refund_id is null and entry_group_id is not null;

  v_base := v_vendor + v_vat + v_comm;
  if v_base <= 0 then
    raise exception 'no_ledger_to_reverse' using errcode = '23000';
  end if;

  -- The refund comes first out of the vendor, VAT and commission lines in
  -- proportion; only if it is bigger than those does it reach the processor fee.
  v_base_r    := least(v_ref.amount_minor, v_base);
  v_from_proc := v_ref.amount_minor - v_base_r;
  v_vat_r     := floor(v_vat::numeric  * v_base_r / v_base + 0.5)::integer;
  v_comm_r    := floor(v_comm::numeric * v_base_r / v_base + 0.5)::integer;
  v_vendor_r  := v_base_r - v_vat_r - v_comm_r;      -- remainder to the vendor line
  if v_vendor_r < 0 then
    v_comm_r := v_comm_r + v_vendor_r;
    v_vendor_r := 0;
  end if;

  insert into public.ledger_entries (
    entry_group_id, payment_id, refund_id, booking_id, account,
    direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
  ) values (
    v_group, v_pay.id, p_refund_id, v_booking, 'booking_funds',
    'credit', v_ref.amount_minor, 0, v_ref.amount_minor, 'NGN', 'refund_out', 'Refund paid out'
  );
  if v_vendor_r > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, refund_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group, v_pay.id, p_refund_id, v_booking, case when v_pay.purpose = 'club_order' then 'club_deposits' else 'vendor_payable' end,
      'debit', v_vendor_r, v_vendor_r, 0, 'NGN', 'refund_vendor', case when v_pay.purpose = 'club_order' then 'Refund: goods owed reversed' else 'Refund: vendor share reversed' end);
  end if;
  if v_vat_r > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, refund_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group, v_pay.id, p_refund_id, v_booking, 'vat_payable',
      'debit', v_vat_r, v_vat_r, 0, 'NGN', 'refund_vat', 'Refund: VAT reversed');
  end if;
  if v_comm_r > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, refund_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group, v_pay.id, p_refund_id, v_booking, 'platform_commission',
      'debit', v_comm_r, v_comm_r, 0, 'NGN', 'refund_commission', 'Refund: commission reversed');
  end if;
  if v_from_proc > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, refund_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group, v_pay.id, p_refund_id, v_booking, 'processor_fees',
      'debit', v_from_proc, v_from_proc, 0, 'NGN', 'refund_proc_fee', 'Refund: processing fee returned');
  end if;

  perform public.assert_ledger_group_balanced(v_group);

  v_cn := public.get_next_credit_note_number();
  update public.refunds
     set credit_note_number = v_cn,
         vat_refund_minor   = v_vat_r,
         net_refund_minor   = amount_minor - v_vat_r,
         vendor_recovery_minor = null
   where id = p_refund_id;

  return jsonb_build_object('entry_group_id', v_group, 'credit_note_number', v_cn,
    'vendor_reversed_minor', v_vendor_r, 'vat_reversed_minor', v_vat_r,
    'commission_reversed_minor', v_comm_r, 'processor_fee_returned_minor', v_from_proc,
    'idempotent', false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.staged_refund_cap(p_payment_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_wait bigint; v_sent bigint; v_vendor bigint; v_vat bigint; v_comm bigint; v_base bigint; x bigint;
begin
  select coalesce(sum(amount_minor) filter (where status = 'pending'), 0), coalesce(sum(amount_minor) filter (where status in ('processing', 'paid')), 0)
    into v_wait, v_sent from public.payouts where payment_id = p_payment_id and stage_count > 1;
  if v_sent = 0 or public.usage_setting('staged_refund_sent_parts', 1) = 2 then return null; end if;
  if v_wait = 0 then return 0; end if;
  select coalesce(sum(credit_minor) filter (where account = 'vendor_payable'), 0), coalesce(sum(credit_minor) filter (where account = 'vat_payable'), 0),
         coalesce(sum(credit_minor) filter (where account = 'platform_commission'), 0)
    into v_vendor, v_vat, v_comm from public.ledger_entries where payment_id = p_payment_id and refund_id is null and entry_group_id is not null;
  v_base := v_vendor + v_vat + v_comm;
  x := v_base * v_wait / greatest(v_vendor, 1);
  -- The same rounding as the refund ledger; the answer is within a kobo or two.
  while x > 0 and x - floor(v_vat::numeric * x / v_base + 0.5) - floor(v_comm::numeric * x / v_base + 0.5) > v_wait loop x := x - 1; end loop;
  while x < v_base and x - floor(v_vat::numeric * x / v_base + 0.5) - floor(v_comm::numeric * x / v_base + 0.5) < v_wait loop x := x + 1; end loop;
  return x::integer;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_vat_report(p_period text DEFAULT 'month'::text, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_from timestamptz;
  v_to   timestamptz;
begin
  if not public.is_admin() then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  v_to   := coalesce(p_to, timezone('utc', now()));
  v_from := coalesce(p_from,
    case p_period
      when 'day'   then v_to - interval '1 day'
      when 'week'  then v_to - interval '7 days'
      when 'month' then v_to - interval '30 days'
      when 'year'  then v_to - interval '365 days'
      else v_to - interval '30 days'
    end
  );

  return (
    select jsonb_build_object(
      'period',     p_period,
      'from',       v_from,
      'to',         v_to,
      -- Total VAT collected
      'total_vat_collected_minor', sum(coalesce(vat_minor, 0)) filter (where status = 'paid'),
      -- VAT reversed on refunds
      'total_vat_refunded_minor',
        (select coalesce(sum(vat_refund_minor), 0) from public.refunds r
         join public.payments py on py.id = r.payment_id
         where r.created_at between v_from and v_to),
      -- By source
      'by_source', jsonb_build_object(
        'bookings_commission', (
          select coalesce(sum(coalesce(py.vat_minor, 0)), 0)
          from public.payments py
          where py.paid_at between v_from and v_to
            and py.status = 'paid'
            and py.purpose in ('booking', 'booking_fee', 'service_payment',
                               'inspection_balance', 'change_order', 'inspection_fee')
        ),
        'plans', (
          select coalesce(sum(coalesce(py.vat_minor, 0)), 0)
          from public.payments py
          where py.paid_at between v_from and v_to
            and py.status = 'paid'
            and py.purpose in ('plan', 'buyer_starter', 'vendor_pro')
        ),
        'credits', (
          select coalesce(sum(coalesce(py.vat_minor, 0)), 0)
          from public.payments py
          where py.paid_at between v_from and v_to
            and py.status = 'paid'
            and py.purpose = 'credit_topup'
        ),
        'staged_fee', (
          select coalesce(sum(coalesce(py.vat_minor, 0)), 0)
          from public.payments py
          where py.paid_at between v_from and v_to
            and py.status = 'paid'
            and py.purpose = 'staged_fee'
        )
      ),
      'rows', (
        select coalesce(jsonb_agg(r order by r.paid_at), '[]'::jsonb)
        from (
          select
            py.invoice_number,
            py.purpose,
            py.paid_at,
            coalesce(py.net_minor, py.amount_minor - coalesce(py.vat_minor, 0)) as net_minor,
            coalesce(py.vat_minor, 0) as vat_minor,
            coalesce(py.gross_minor, py.amount_minor) as gross_minor,
            coalesce(py.vat_pct_snapshot, 0) as vat_rate_pct
          from public.payments py
          where py.paid_at between v_from and v_to
            and py.status = 'paid'
            and coalesce(py.vat_minor, 0) > 0
          order by py.paid_at desc
          limit 500
        ) r
      )
    )
    from public.payments
    where paid_at between v_from and v_to
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.booking_apply_payment(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_pay        public.payments;
  v_ib         public.inspection_bookings;
  v_b          public.bookings;
  v_booking_id uuid;
  v_purpose    text;
  v_change     public.booking_extra_work;
  v_vendor_user uuid;
  v_request_id uuid;
  v_paid       integer;
  v_credit     integer;
begin
  select * into v_pay from public.payments where id = p_payment_id;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;

  if v_pay.inspection_booking_id is not null then
    select * into v_ib from public.inspection_bookings where id = v_pay.inspection_booking_id for update;
  end if;
  v_booking_id := coalesce(v_pay.booking_id, v_ib.booking_id);
  if v_booking_id is not null then
    select * into v_b from public.bookings where id = v_booking_id for update;
  end if;

  v_purpose := case v_pay.purpose
    when 'booking'     then 'service_payment'
    when 'job_balance' then 'inspection_balance'
    else v_pay.purpose
  end;

  -- The inspection record is kept in step without letting its mirror move the
  -- booking a second time (and write a second timeline line).
  perform set_config('askalert.skip_ib_sync', 'on', true);

  if v_purpose = 'inspection_fee' then
    if v_b.id is not null and v_b.current_stage = 'inspection_fee' then
      perform public.booking_fee_paid_advance(
        v_b.id, v_b.state_version, v_pay.amount_minor, 'fee_paid:' || v_pay.id::text);
    elsif v_b.id is not null and v_b.inspection_skipped and v_b.current_stage in ('pay', 'service') then
      -- A fee paid after the skip was agreed still counts toward the job price.
      v_paid   := public.booking_fee_paid_minor(v_b.id);
      v_credit := least(v_paid, coalesce(v_b.job_price_minor, 0));
      update public.bookings
         set credited_fee_minor = v_credit,
             balance_minor = greatest(coalesce(job_price_minor, 0) - v_credit, 0),
             state_version = state_version + 1, updated_at = timezone('utc', now())
       where id = v_b.id;
      perform public.booking_write_event(v_b.id, 'inspection_fee_credited', 'system', v_credit,
        '{}'::jsonb, 'fee_credit:' || v_pay.id::text);
    end if;
    if v_ib.id is not null then
      update public.inspection_bookings
         set state = case when state in ('INSPECTION_REQUESTED', 'ACCEPTED', 'SCHEDULED') then 'FEE_PAID' else state end,
             fee_paid_at = coalesce(fee_paid_at, timezone('utc', now())),
             check_in_code = coalesce(check_in_code, public.generate_check_in_code(id::text)),
             split = coalesce(split, '{}'::jsonb) || coalesce(v_pay.split, '{}'::jsonb),
             updated_at = timezone('utc', now())
       where id = v_ib.id
      returning * into v_ib;
      if v_ib.request_id is not null then
        perform public.request_record_event(
          v_ib.request_id, 'check_in_code', 'system', null,
          jsonb_build_object('inspectionBookingId', v_ib.id, 'checkInCode', v_ib.check_in_code));
      end if;
    end if;

  elsif v_purpose in ('service_payment', 'inspection_balance') then
    if v_b.id is not null and v_b.current_stage in ('pay', 'pay_balance') then
      perform public.booking_payment_applied_advance(
        v_b.id, v_b.state_version, v_purpose, v_pay.amount_minor,
        v_purpose || ':' || v_pay.id::text);
    end if;
    if v_ib.id is not null then
      update public.inspection_bookings
         set state = 'JOB_PAID',
             split = coalesce(split, '{}'::jsonb) || coalesce(v_pay.split, '{}'::jsonb),
             updated_at = timezone('utc', now())
       where id = v_ib.id
         and state not in ('JOB_PAID', 'IN_PROGRESS', 'COMPLETED', 'WARRANTY', 'CLOSED', 'CANCELLED');
    end if;
    if v_b.id is not null then
      update public.vendor_slot_holds
         set status = 'consumed', updated_at = timezone('utc', now())
       where booking_id = v_b.id and status = 'held';
      update public.vendor_slot_holds
         set status = 'consumed', updated_at = timezone('utc', now())
       where inspection_booking_id = v_b.inspection_booking_id
         and v_b.inspection_booking_id is not null and status = 'held';
      select m.request_id into v_request_id
        from public.missions m where m.id = v_b.mission_id;
      if v_request_id is not null then
        begin
          perform public.request_advance_lifecycle(v_request_id, 'IN_PROGRESS');
          -- No job_started event here: that notice says the vendor started the job. Only the vendor's Start job action records it.
        exception when others then
          perform public.ops_alert('booking_apply_payment', sqlstate); -- the request may already be in progress; never undo a payment for it
        end;
      end if;
    end if;

  elsif v_purpose = 'change_order' then
    select * into v_change
      from public.booking_extra_work
     where id = nullif(v_pay.meta->>'change_id', '')::uuid
     for update;
    if found and v_change.status = 'approved' then
      update public.booking_extra_work
         set status = 'paid', payment_id = v_pay.id
       where id = v_change.id;
      update public.bookings
         set extra_total_minor = extra_total_minor + v_change.amount_minor,
             state_version = state_version + 1, updated_at = timezone('utc', now())
       where id = v_change.booking_id;
      perform public.booking_write_event(v_change.booking_id, 'change_paid', 'system',
        v_change.amount_minor, jsonb_build_object('change_id', v_change.id),
        'change_paid:' || v_pay.id::text);
      select vp.user_id into v_vendor_user
        from public.vendor_profiles vp where vp.id = v_pay.vendor_profile_id;
      if v_vendor_user is not null then
        perform public.notify(v_vendor_user::text, 'vendor', 'booking_change_paid',
          jsonb_build_object('booking_id', v_change.booking_id,
                             'amount', public.format_naira_minor(v_change.amount_minor)),
          null, 'change_paid:' || v_pay.id::text, v_change.booking_id::text, null);
      end if;
    end if;
  end if;

  perform set_config('askalert.skip_ib_sync', 'off', true);

  if v_pay.vendor_profile_id is not null and v_purpose <> 'change_order' then
    select vp.user_id into v_vendor_user
      from public.vendor_profiles vp where vp.id = v_pay.vendor_profile_id;
    if v_vendor_user is not null then
      perform public.notify(
        p_user_id    := v_vendor_user::text,
        p_mode       := 'vendor',
        p_event_key  := 'booking.paid',
        p_params     := jsonb_build_object('amount', public.format_naira_minor(v_pay.amount_minor)),
        p_deep_link  := '/vendor/bookings/',
        p_dedupe_key := 'booking.paid:' || v_pay.id::text
      );
    end if;
  end if;

  return jsonb_build_object('ok', true, 'purpose', v_purpose, 'booking_id', v_booking_id);
exception when others then
  perform set_config('askalert.skip_ib_sync', 'off', true);
  raise;
end;
$function$;

CREATE OR REPLACE FUNCTION public.payouts_cut_into_parts()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_stages jsonb; s jsonb; v_n integer; i integer := 0; v_amount integer; v_used integer := 0;
begin
  if new.stage_no <> 1 or new.stage_count <> 1 or new.payment_id is null or new.status <> 'pending' then return null; end if;
  select p.breakdown_snapshot->'payout_plan'->'stages' into v_stages from public.payments p where p.id = new.payment_id and not coalesce(p.provider_split, false);
  if jsonb_typeof(v_stages) is distinct from 'array' then return null; end if;
  v_n := jsonb_array_length(v_stages);
  if v_n < 2 then return null; end if;
  for s in select value from jsonb_array_elements(v_stages) loop
    i := i + 1;
    v_amount := case when i = v_n then new.amount_minor - v_used else (new.amount_minor::bigint * (s->>'pct')::integer / 100)::integer end;
    v_used := v_used + v_amount;
    if i = 1 then
      update public.payouts set amount_minor = v_amount, stage_count = v_n, stage_name = s->>'name', stage_pct = (s->>'pct')::integer, stage_trigger = s->>'trigger' where id = new.id;
    else
      insert into public.payouts (vendor_profile_id, payment_id, booking_id, amount_minor, currency, status, method, stage, reference,
        stage_no, stage_count, stage_name, stage_pct, stage_trigger)
      values (new.vendor_profile_id, new.payment_id, new.booking_id, v_amount, new.currency, 'pending', new.method, new.stage, new.reference || '-' || i,
        i, v_n, s->>'name', (s->>'pct')::integer, s->>'trigger');
    end if;
  end loop;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.payouts_part_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.status = 'processing' and old.status = 'pending' and new.stage_count > 1
     and exists (select 1 from public.vendor_profiles vp where vp.id = new.vendor_profile_id and vp.status = 'suspended') then
    raise exception 'vendor_suspended' using errcode = 'AA002';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_make_part_due(p_payout_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.payouts; v_reason text := btrim(coalesce(p_reason, ''));
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_finance']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'reason_required' using errcode = '22023'; end if;
  if public.usage_setting('staged_staff_release', 2) <> 2 then raise exception 'staff_release_off' using errcode = '22023'; end if;
  select * into o from public.payouts where id = p_payout_id for update;
  if o.id is null or o.stage_count = 1 or o.status <> 'pending' then raise exception 'part_not_open' using errcode = '22023'; end if;
  if o.frozen then raise exception 'payout_frozen' using errcode = '22023'; end if;
  if o.eligible_at is not null and o.eligible_at <= timezone('utc', now()) then return jsonb_build_object('ok', true, 'already', true); end if;
  update public.payouts set eligible_at = timezone('utc', now()) where id = o.id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'payout_part_made_due', 'payouts', o.id, jsonb_build_object('part', o.stage_no, 'of', o.stage_count, 'reason', v_reason));
  perform public.booking_write_event(o.booking_id, 'payout_part_due', 'admin', null, jsonb_build_object('part', o.stage_name), 'part_due:' || o.id::text);
  return jsonb_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.vendor_list_earnings()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  -- The older function returns only the signed-in vendor's rows.
  v jsonb := public.vendor_list_earnings_pre292();
begin
  if jsonb_typeof(v) <> 'array' then
    return v;
  end if;
  return coalesce((
    select jsonb_agg(x.v || case when p.fee_override_minor is null then '{}'::jsonb else
             jsonb_build_object('fee_original_minor', p.fee_table_minor, 'fee_message', p.fee_vendor_message) end
             || case when p.stage_count = 1 then '{}'::jsonb else jsonb_build_object('part_no', p.stage_no, 'part_count', p.stage_count, 'part_name', p.stage_name) end order by x.n)
      from jsonb_array_elements(v) with ordinality as x(v, n)
      join public.payouts p on p.id = (x.v->>'id')::uuid), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.booking_payout_parts(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b public.bookings; v_role text;
begin
  select * into b from public.bookings where id = p_booking_id;
  v_role := case when auth.uid() is null or b.id is null then null when b.buyer_user_id = auth.uid() then 'buyer'
    when exists (select 1 from public.vendor_profiles vp where vp.id = b.vendor_profile_id and vp.user_id = auth.uid()) then 'vendor' end;
  if v_role is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  return jsonb_build_object('role', v_role, 'answer_days', public.usage_setting('staged_auto_release_days', 3), 'after_days', public.usage_setting('staged_after_done_days', 7),
    'parts', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'no', o.stage_no, 'of', o.stage_count, 'name', o.stage_name, 'pct', o.stage_pct, 'trigger', o.stage_trigger,
          'state', public.payout_part_state(o), 'due_at', o.eligible_at,
          'can_agree', v_role = 'buyer' and public.payout_part_state(o) = 'waiting_answer' and public.usage_setting('staged_buyer_release', 2) = 2,
          'can_mark_ready', v_role = 'vendor' and o.stage_trigger = 'buyer_ok' and public.payout_part_state(o) = 'waiting' and b.current_stage = 'service' and b.started_at is not null)
        || case when v_role = 'vendor' then public.payout_figures(o.id) else '{}'::jsonb end order by o.stage_no)
      from public.payouts o where o.booking_id = b.id and o.stage_count > 1), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_get_staged_payout()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance', 'admin_readonly']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  return jsonb_build_object('on', public.feature_on('staged_payout'), 'wording_on', coalesce(public.public_staged_wording_enabled(), false),
    'plans', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'stages', p.stages, 'active', p.active, 'is_default', p.is_default) order by p.is_default desc, p.name), '[]') from public.staged_payout_plans p),
    'categories', (select coalesce(jsonb_agg(c.category_slug order by c.category_slug), '[]') from public.staged_payout_categories c),
    'running', (select count(distinct o.payment_id) from public.payouts o where o.stage_count > 1 and o.status in ('pending', 'processing')),
    'history', (select coalesce(jsonb_agg(h.v order by h.at desc), '[]') from (select a.created_at as at, jsonb_build_object('at', a.created_at, 'action', a.action, 'by', public.admin_person_name(case when a.actor ~ '^[0-9a-f-]{36}$' then a.actor::uuid end), 'reason', a.payload->>'reason') as v
        from public.audit_log a where a.action in ('staged_plan_saved', 'staged_categories_saved') or (a.action = 'feature_switch_changed' and a.payload->>'key' = 'staged_payout') order by a.created_at desc limit 20) h));
end;
$function$;

revoke all on function public.buyer_payment_check(uuid, uuid), public.buyer_checkout_quote(uuid, text, text) from public, anon;
grant execute on function public.buyer_payment_check(uuid, uuid), public.buyer_checkout_quote(uuid, text, text) to authenticated;
grant execute on function public.vendor_choose_payout_plan(uuid), public.admin_save_staged_plan(uuid, text, jsonb, boolean, boolean, text),
  public.admin_set_staged_categories(text[], text) to authenticated;
drop function public.announce_split(uuid, integer);
drop function public.two_part_plan(integer, integer, public.rate_settings);
create trigger quotes_payout_plan before insert or update of amount_minor, kind, status on public.quotes for each row execute function public.quotes_payout_plan();
delete from public.push_event_allowlist where event_type = 'booking.two_parts';
delete from public.notification_templates where event_key = 'booking.two_parts';
delete from public.price_settings where key in ('two_part_fee_pct', 'two_part_max_start');
alter table public.payments drop column staged_fee_vat_minor;
