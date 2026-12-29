-- Down: staged payout. Stops if a booking still has parts to be paid, because one payout row cannot stand for several.
do $$
begin
  if exists (select 1 from public.payouts where stage_count > 1 and status in ('pending', 'processing')) then raise exception 'parts_still_open'; end if;
  if exists (select 1 from public.payouts group by payment_id having payment_id is not null and count(*) > 1) then raise exception 'parts_still_recorded'; end if;
end $$;
drop trigger payouts_cut_into_parts on public.payouts;
drop trigger payouts_part_guard on public.payouts;
drop trigger bookings_start_part on public.bookings;
drop trigger bookings_payout_plan on public.bookings;
drop trigger quotes_payout_plan on public.quotes;
drop function public.payouts_cut_into_parts(), public.payouts_part_guard(), public.bookings_start_part(), public.bookings_payout_plan(), public.quotes_payout_plan();
drop function public.admin_set_staged_categories(text[], text), public.admin_save_staged_plan(uuid, text, jsonb, boolean, boolean, text), public.admin_get_staged_payout(),
  public.admin_make_part_due(uuid, text), public.vendor_choose_payout_plan(uuid), public.vendor_payout_plan_preview(text, integer, uuid), public.booking_payout_parts(uuid),
  public.buyer_part_ok(uuid), public.vendor_part_ready(uuid), public.buyer_confirm_payout_plan(uuid, text), public.buyer_payment_check(uuid, uuid), public.buyer_checkout_quote(uuid, text, text);

CREATE OR REPLACE FUNCTION public.buyer_checkout_quote(p_quote_id uuid, p_idempotency_key text DEFAULT NULL::text)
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
    if coalesce(v_existing.base_minor, v_existing.amount_minor) = v_amount then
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

CREATE OR REPLACE FUNCTION public.booking_wa_apply_pre45(p_user_id uuid, p_booking_id uuid, p_action text, p_state_version integer, p_token_hash text, p_input jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_b       public.bookings;
  v_plan    jsonb;
  v_amount  integer := nullif(p_input->>'amount_minor', '')::integer;
  v_text    text    := coalesce(p_input->>'text', '');
  v_mats    boolean := coalesce((p_input->>'includes_materials')::boolean, false);
  v_trans   boolean := coalesce((p_input->>'includes_transport')::boolean, false);
  v_change  uuid;
  v_pay     jsonb;
  v_result  jsonb;
  v_purpose text;
  v_next    jsonb;
begin
  select * into v_b from public.bookings where id = p_booking_id;
  if not found then
    return jsonb_build_object('status', 'error', 'code', 'booking_not_found');
  end if;
  if p_user_id is distinct from v_b.buyer_user_id and p_user_id is distinct from v_b.vendor_user_id then
    return jsonb_build_object('status', 'error', 'code', 'not_authorised');
  end if;

  if exists (select 1 from public.booking_wa_taps where token_hash = p_token_hash) then
    return jsonb_build_object('status', 'duplicate');
  end if;
  if v_b.state_version <> p_state_version then
    return jsonb_build_object('status', 'stale', 'state_version', v_b.state_version);
  end if;

  -- Actions that need something typed first.
  if p_action in ('send_job_price', 'send_job_price_form', 'send_fixed_price', 'negotiate_job_price', 'raise_extra_work')
     and coalesce(v_amount, 0) <= 0 then
    return jsonb_build_object('status', 'needs_input', 'prompt',
      case p_action when 'negotiate_job_price' then 'counter_amount'
                    when 'raise_extra_work' then 'extra_work' else 'price' end);
  end if;
  if p_action = 'report_issue' and char_length(btrim(v_text)) < 5 then
    return jsonb_build_object('status', 'needs_input', 'prompt', 'issue');
  end if;

  perform public.booking_wa_as(p_user_id);
  v_plan := public.get_booking_plan(p_booking_id);

  begin
    case p_action
      when 'pay_inspection_fee' then
        v_pay := public.create_booking_payment(p_booking_id, 'inspection_fee', null);
      when 'pay_balance' then
        v_pay := public.create_booking_payment(p_booking_id, 'inspection_balance', null);
      when 'pay_service' then
        v_pay := public.create_booking_payment(p_booking_id,
          case when coalesce(v_b.credited_fee_minor, 0) > 0 then 'inspection_balance' else 'service_payment' end, null);
      when 'pay_change_order' then
        v_pay := public.create_booking_payment(p_booking_id, 'change_order', null);
      when 'accept_job_price' then
        perform public.booking_buyer_accept_job_price(p_booking_id, p_state_version);
        v_next := (public.get_booking_plan(p_booking_id))->'next_action';
        v_purpose := v_next->>'purpose';
        if v_purpose is not null then
          v_pay := public.create_booking_payment(p_booking_id, v_purpose, null);
        end if;
      when 'accept_fixed_price' then
        perform public.buyer_accept_fixed_price(p_booking_id);
        v_next := (public.get_booking_plan(p_booking_id))->'next_action';
        v_purpose := v_next->>'purpose';
        if v_purpose is not null then
          v_pay := public.create_booking_payment(p_booking_id, v_purpose, null);
        end if;
      when 'decline_job_price' then
        perform public.booking_buyer_decline_job_price(p_booking_id, p_state_version, '');
      when 'negotiate_job_price' then
        perform public.booking_buyer_counter_job_price(p_booking_id, p_state_version, v_amount);
      when 'accept_job_counter' then
        perform public.booking_vendor_respond_job_counter(p_booking_id, p_state_version, true);
      when 'keep_job_price' then
        perform public.booking_vendor_respond_job_counter(p_booking_id, p_state_version, false);
      when 'skip_inspection' then
        perform public.request_skip_inspection(p_booking_id, 'buyer');
      when 'no_inspection_needed' then
        perform public.request_skip_inspection(p_booking_id, 'vendor');
      when 'agree_skip_inspection' then
        perform public.respond_skip_inspection(p_booking_id, true);
      when 'keep_inspection' then
        if v_b.skip_status = 'price_sent' and p_user_id = v_b.buyer_user_id then
          perform public.buyer_decline_fixed_price(p_booking_id);
        else
          perform public.respond_skip_inspection(p_booking_id, false);
        end if;
      when 'send_fixed_price' then
        perform public.vendor_send_fixed_price(p_booking_id, v_amount,
          jsonb_build_object('includesMaterials', v_mats, 'includesTransport', v_trans, 'conditions', v_text));
      when 'mark_visit_done' then
        perform public.booking_vendor_mark_visit_done(p_booking_id, p_state_version);
      when 'send_job_price', 'send_job_price_form' then
        perform public.booking_vendor_send_job_price(p_booking_id, p_state_version, v_amount, v_mats, v_trans, v_text);
      when 'start_job' then
        perform public.vendor_start_booking(p_booking_id);
      when 'mark_job_done' then
        perform public.booking_vendor_mark_job_done(p_booking_id, p_state_version);
      when 'raise_extra_work' then
        perform public.vendor_request_change(p_booking_id, v_amount, v_text, null);
      when 'approve_change', 'decline_change' then
        select (c->>'id')::uuid into v_change
          from jsonb_array_elements(coalesce(v_plan->'change_requests', '[]'::jsonb)) c
         where c->>'status' = 'requested' limit 1;
        if v_change is null then
          return jsonb_build_object('status', 'stale', 'state_version', v_b.state_version);
        end if;
        perform public.buyer_respond_change_request(v_change, p_action = 'approve_change');
      when 'cancel_change_request' then
        select (c->>'id')::uuid into v_change
          from jsonb_array_elements(coalesce(v_plan->'change_requests', '[]'::jsonb)) c
         where c->>'status' in ('pending_admin', 'requested') limit 1;
        if v_change is null then
          return jsonb_build_object('status', 'stale', 'state_version', v_b.state_version);
        end if;
        perform public.vendor_cancel_change_request(v_change);
      when 'accept_visit_change', 'decline_visit_change' then
        select id into v_change from public.booking_visit_changes where booking_id = p_booking_id and status = 'requested' limit 1;
        if v_change is null then
          return jsonb_build_object('status', 'stale', 'state_version', v_b.state_version);
        end if;
        perform public.booking_respond_visit_change(v_change, p_action = 'accept_visit_change');
      when 'mark_viewing_done' then perform public.booking_vendor_mark_visit_done(p_booking_id, p_state_version); when 'confirm_viewing' then perform public.booking_buyer_viewing_result(p_booking_id, p_state_version, 'viewed'); when 'buyer_ready' then
        perform public.booking_buyer_ready(p_booking_id);
      when 'confirm_job_done' then
        perform public.booking_buyer_confirm_job_done(p_booking_id, p_state_version);
      when 'report_issue' then
        perform public.booking_dispute(p_booking_id, p_state_version, btrim(v_text));
      else
        -- Reschedule, rating and anything else that needs the app: a link, nothing changed.
        return jsonb_build_object('status', 'app_only');
    end case;
  exception when others then
    if sqlerrm like '%stale_state_version%' or sqlerrm like '%wrong_stage%' then
      return jsonb_build_object('status', 'stale', 'state_version',
        (select state_version from public.bookings where id = p_booking_id));
    end if;
    return jsonb_build_object('status', 'error',
      'code', coalesce(nullif(split_part(sqlerrm, ' ', 1), ''), 'failed'));
  end;

  v_result := case
    when v_pay is not null then jsonb_build_object('status', 'payment', 'payment', v_pay)
    else jsonb_build_object('status', 'ok') end;

  insert into public.booking_wa_taps (token_hash, booking_id, user_id, action, result)
  values (p_token_hash, p_booking_id, p_user_id, p_action, v_result)
  on conflict (token_hash) do nothing;

  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.bookings_payout_gates()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s public.booking_policy_settings;
  v_total integer;
  v_vendor_user uuid;
begin
  if new.current_stage is not distinct from old.current_stage then
    return new;
  end if;
  select * into s from public.booking_policy_settings where id = 'default';

  -- A dispute freezes every stage until an admin decides.
  if new.current_stage = 'disputed' then
    update public.payouts set frozen = true
     where booking_id = new.id and status = 'pending';
  elsif old.current_stage = 'disputed' then
    update public.payouts set frozen = false
     where booking_id = new.id and frozen;
  end if;

  -- Inspection fee: eligible after the visit is done and the buyer answers, or
  -- automatically after the confirm window.
  if new.current_stage = 'job_price' then
    update public.payouts
       set eligible_at = timezone('utc', now()) + make_interval(hours => s.fee_auto_confirm_hours)
     where booking_id = new.id and stage = 'inspection_fee'
       and status = 'pending' and eligible_at is null;
  end if;
  if old.current_stage = 'job_price' and new.current_stage <> 'job_price'
     and new.current_stage <> 'disputed' then
    update public.payouts
       set eligible_at = least(coalesce(eligible_at, timezone('utc', now())), timezone('utc', now()))
     where booking_id = new.id and stage = 'inspection_fee' and status = 'pending';
  end if;

  -- Job payouts: after the buyer confirms or the auto-confirm fires.
  if new.current_stage = 'done' then
    update public.payouts
       set eligible_at = timezone('utc', now())
     where booking_id = new.id and status = 'pending'
       and (eligible_at is null or eligible_at > timezone('utc', now()));
    select coalesce(sum(amount_minor), 0)::integer into v_total
      from public.payouts where booking_id = new.id and status = 'pending';
    select vp.user_id into v_vendor_user
      from public.vendor_profiles vp where vp.id = new.vendor_profile_id;
    if v_total > 0 and v_vendor_user is not null then
      perform public.notify(v_vendor_user::text, 'vendor', 'payout.scheduled',
        jsonb_build_object('amount', public.format_naira_minor(v_total)),
        null, 'payout_scheduled:' || new.id::text, new.id::text, null);
    end if;
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.booking_refund_amount(p_pay payments, p_reason_code text, p_requested integer)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_done integer;
  v_left integer;
  v_amt  integer;
begin
  select coalesce(sum(r.amount_minor), 0)::integer into v_done
    from public.refunds r
   where r.payment_id = p_pay.id and r.covers = 'price' and r.status in ('pending', 'processing', 'succeeded');
  v_left := p_pay.amount_minor - v_done;
  if v_left <= 0 then
    raise exception 'already_refunded' using errcode = '22023';
  end if;

  v_amt := case p_reason_code
    when 'vendor_no_show'     then v_left
    when 'visit_unresolved'   then v_left
    when 'vendor_cancelled'   then v_left
    when 'no_job_price'       then v_left
    when 'wrong_person'       then v_left
    -- The buyer cancelled early: everything but the processing fee.
    when 'buyer_cancel_early' then v_left
    -- Late cancel: the vendor keeps their share; only an admin can choose a goodwill amount.
    when 'buyer_cancel_late'  then 0
    else coalesce(p_requested, v_left)
  end;
  if p_requested is not null and p_reason_code in ('admin_goodwill', 'dispute_resolution', 'buyer_cancel_late') then
    v_amt := p_requested;
  end if;
  if v_amt <= 0 then
    raise exception 'not_refundable' using errcode = '22023';
  end if;
  if v_amt > v_left then
    raise exception 'refund_exceeds_payment' using errcode = '22023';
  end if;
  return v_amt;
end;
$function$;

CREATE OR REPLACE FUNCTION public.dispute_apply(p_claim_id uuid, p_outcome text, p_amount_minor integer, p_redo_at timestamp with time zone, p_reason text, p_by uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c public.claims; b public.bookings; p record;
  v_left integer; v_chunk integer; v_remaining integer; v_refunded integer := 0; v_from text; v_to text; v_side text; v_user uuid; v_try integer;
begin
  select * into c from public.claims where id = p_claim_id for update;
  select * into b from public.bookings where id = c.booking_id for update;
  v_from := case when b.current_stage = 'disputed' then coalesce(c.stage_before, 'service') else b.current_stage end;

  if p_outcome in ('refund_full', 'refund_partial', 'split') then
    v_remaining := case when p_outcome <> 'refund_full' then p_amount_minor end;
    perform set_config('askalert.system_refund', '1', true);
    for p in
      select py.id, py.amount_minor from public.payments py
       where py.status in ('paid', 'partially_refunded')
         and py.purpose in ('inspection_fee', 'inspection_balance', 'service_payment', 'change_order', 'booking', 'job_balance')
         and (py.booking_id = b.id or (b.inspection_booking_id is not null and py.inspection_booking_id = b.inspection_booking_id))
       order by py.paid_at desc nulls last
    loop
      select p.amount_minor - coalesce(sum(r.amount_minor), 0)::integer into v_left
        from public.refunds r where r.payment_id = p.id and r.covers = 'price' and r.status in ('pending', 'processing', 'succeeded');
      continue when v_left <= 0;
      v_chunk := case when p_outcome = 'refund_full' then v_left else least(v_left, v_remaining) end;
      -- A refund that was only waiting for approval is replaced by this decision.
      update public.refund_requests set status = 'rejected', decided_by = p_by, decided_at = now(), decision_note = 'Replaced by the dispute decision'
       where payment_id = p.id and status = 'pending' and reason_code not in ('fee_shortfall_cancel', 'processing_fee_adjustment');
      perform public.refund_booking_payment_now(p.id, 'dispute_resolution', p_reason, v_chunk);
      v_refunded := v_refunded + v_chunk;
      if p_outcome <> 'refund_full' then
        v_remaining := v_remaining - v_chunk;
        exit when v_remaining <= 0;
      end if;
    end loop;
    perform set_config('askalert.system_refund', '', true);
    if v_refunded <= 0 then raise exception 'nothing_to_refund' using errcode = '22023'; end if;
    if coalesce(v_remaining, 0) > 0 then raise exception 'refund_exceeds_payment' using errcode = '22023'; end if;
  end if;

  v_to := case p_outcome
    when 'refund_full' then 'cancelled'
    when 'redo' then 'service'
    when 'close' then v_from
    -- A split ends the job. Work that never started cannot be "completed".
    when 'split' then case when v_from in ('service', 'done') then 'done' else 'cancelled' end
    when 'release_to_vendor' then case when v_from in ('service', 'done', 'cancelled') then 'done' else v_from end
    else case when v_from in ('service', 'done') then 'done' else v_from end end;

  update public.claims
     set status = 'resolved', decision = p_outcome, decision_amount_minor = nullif(v_refunded, 0),
         redo_at = case when p_outcome = 'redo' then p_redo_at end, stage_before = coalesce(stage_before, v_from),
         decision_note = left(p_reason, 1000), resolution_note = left(p_reason, 1000), decided_by = p_by, decided_at = timezone('utc', now()),
         resolved_by = p_by, resolved_at = timezone('utc', now()), not_by = null, updated_at = timezone('utc', now())
   where id = c.id;
  v_try := c.reopened_count;
  perform public.dispute_move(c.id, v_to, 'dispute_decided', jsonb_build_object('decision', p_outcome, 'claim_id', c.id),
    'dispute_decision:' || c.id::text || ':' || v_try);

  -- A case on a booking that was already finished froze the payout without moving the stage.
  update public.payouts set frozen = false
   where booking_id = b.id and frozen and status = 'pending'
     and not exists (select 1 from public.claims x where x.booking_id = b.id and x.id <> c.id and x.kind = 'dispute' and x.status in ('open', 'under_review'));
  if p_outcome in ('refund_partial', 'split', 'release_to_vendor') and v_to in ('done', 'cancelled') then
    update public.payouts set eligible_at = timezone('utc', now())
     where booking_id = b.id and status = 'pending' and (eligible_at is null or eligible_at > timezone('utc', now()));
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (p_by::text, 'booking_dispute_decided', 'claims', c.id,
          jsonb_build_object('booking_id', b.id, 'decision', p_outcome, 'refunded_minor', v_refunded, 'from_stage', v_from, 'to_stage', v_to));

  foreach v_side in array array['buyer', 'vendor'] loop
    v_user := case when v_side = 'buyer' then b.buyer_user_id else (select vp.user_id from public.vendor_profiles vp where vp.id = b.vendor_profile_id) end;
    continue when v_user is null;
    perform public.notify(v_user::text, v_side, 'booking_dispute_resolved',
      jsonb_build_object('booking_id', b.id) || public.dispute_words(c.id, v_side),
      case when v_side = 'vendor' then '/vendor/disputes/?case=' else '/app/disputes/?case=' end || c.id::text,
      'dispute_decided_' || v_side || ':' || c.id::text || case when v_try > 0 then ':' || v_try else '' end, b.id::text, null);
  end loop;
  return jsonb_build_object('ok', true, 'claim_id', c.id, 'decision', p_outcome, 'refunded_minor', v_refunded, 'stage', v_to);
end;
$function$;

CREATE OR REPLACE FUNCTION public.dispute_money(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with pay as (
    select py.id, py.amount_minor from public.payments py join public.bookings b on b.id = p_booking_id
     where py.status in ('paid', 'partially_refunded', 'refunded')
       and py.purpose in ('inspection_fee', 'inspection_balance', 'service_payment', 'change_order', 'booking', 'job_balance')
       and (py.booking_id = b.id or (b.inspection_booking_id is not null and py.inspection_booking_id = b.inspection_booking_id))
  ), ref as (
    select r.amount_minor, r.status from public.refunds r where r.covers = 'price' and r.payment_id in (select id from pay)
  ), po as (
    select o.amount_minor, o.status from public.payouts o where o.booking_id = p_booking_id
  )
  select jsonb_build_object(
    'paid_minor', (select coalesce(sum(amount_minor), 0)::integer from pay),
    'refunded_minor', (select coalesce(sum(amount_minor), 0)::integer from ref where status = 'succeeded'),
    'refund_waiting_minor', (select coalesce(sum(amount_minor), 0)::integer from ref where status in ('pending', 'processing')),
    'left_minor', (select coalesce(sum(amount_minor), 0)::integer from pay) - (select coalesce(sum(amount_minor), 0)::integer from ref where status in ('pending', 'processing', 'succeeded')),
    'payout_waiting_minor', (select coalesce(sum(amount_minor), 0)::integer from po where status = 'pending'),
    'payout_sent_minor', (select coalesce(sum(amount_minor), 0)::integer from po where status in ('processing', 'paid')));
$function$;

CREATE OR REPLACE FUNCTION public.dispute_moved_minor(p_booking_id uuid, p_outcome text, p_amount_minor integer)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case p_outcome when 'refund_full' then (m->>'left_minor')::integer
                        when 'release_to_vendor' then (m->>'payout_waiting_minor')::integer
                        when 'refund_partial' then greatest(p_amount_minor, (m->>'payout_waiting_minor')::integer)
                        when 'split' then greatest(p_amount_minor, (m->>'payout_waiting_minor')::integer)
                        else 0 end
    from (select public.dispute_money(p_booking_id) as m) x;
$function$;

CREATE OR REPLACE FUNCTION public.service_complete_refund_pre272(p_refund_id uuid, p_provider_ref text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ref      public.refunds;
  v_pay      public.payments;
  v_b        public.bookings;
  v_ledger   jsonb;
  v_total    integer;
  v_payout   public.payouts;
  v_vendor_r integer;
  v_booking_id uuid;
  v_ib       public.inspection_bookings;
  v_cancels  boolean;
begin
  select * into v_ref from public.refunds where id = p_refund_id for update;
  if not found then
    raise exception 'refund_not_found' using errcode = 'P0002';
  end if;
  if v_ref.status = 'succeeded' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'refund_id', p_refund_id);
  end if;
  if v_ref.status not in ('pending', 'processing') then
    raise exception 'refund_not_open' using errcode = '22023';
  end if;

  select * into v_pay from public.payments where id = v_ref.payment_id for update;

  update public.refunds
     set status = 'succeeded', provider_ref = coalesce(p_provider_ref, provider_ref)
   where id = p_refund_id;

  v_ledger := public.write_booking_refund_ledger_group(p_refund_id);
  v_vendor_r := coalesce((v_ledger->>'vendor_reversed_minor')::integer, 0);

  select coalesce(sum(amount_minor), 0)::integer into v_total
    from public.refunds where payment_id = v_pay.id and status = 'succeeded' and covers = 'price';
  update public.payments
     set status = case when v_total >= amount_minor then 'refunded' else 'partially_refunded' end,
         refunded_at = timezone('utc', now()),
         updated_at = timezone('utc', now())
   where id = v_pay.id;

  -- The vendor's payout shrinks (or is cancelled) if it has not gone out; if it
  -- has, someone has to recover the money and an admin is told.
  select * into v_payout from public.payouts where payment_id = v_pay.id limit 1 for update;
  if found and v_vendor_r > 0 then
    if v_payout.status = 'pending' then
      if v_payout.amount_minor - v_vendor_r <= 0 then
        update public.payouts set status = 'cancelled', release_note = 'refunded' where id = v_payout.id;
      else
        update public.payouts set amount_minor = amount_minor - v_vendor_r where id = v_payout.id;
      end if;
    elsif v_payout.status in ('processing', 'paid') then
      update public.refunds set vendor_recovery_minor = v_vendor_r where id = p_refund_id;
      perform public.notify_admins(
        'system', 'A refund needs money recovered from a vendor',
        'A refund was issued after the vendor payout went out. Recover the vendor share from the vendor.',
        'refund', p_refund_id::text, '/admin/payments/',
        'refund_recovery:' || p_refund_id::text, 'all', null, 'admin_operations');
    end if;
  end if;

  v_booking_id := coalesce(v_pay.booking_id,
    (select ib.booking_id from public.inspection_bookings ib where ib.id = v_pay.inspection_booking_id));

  if v_booking_id is not null then
    perform public.booking_write_event(v_booking_id, 'payment_refunded',
      case when v_ref.created_by is null then 'system' else 'admin' end,
      v_ref.amount_minor,
      jsonb_build_object('refund_id', p_refund_id, 'reason_code', v_ref.reason_code),
      'refunded:' || p_refund_id::text);

    v_cancels := v_ref.reason_code in
      ('vendor_no_show', 'vendor_cancelled', 'no_job_price', 'wrong_person', 'buyer_cancel_early');
    select * into v_b from public.bookings where id = v_booking_id for update;
    if v_cancels and found and v_b.current_stage not in ('done', 'cancelled', 'expired') then
      perform public.booking_advance_stage(
        v_b.id, 'cancelled',
        case when v_ref.created_by is null then 'system' else 'admin' end,
        v_b.state_version, 'booking_cancelled', null,
        jsonb_build_object('reason', v_ref.reason_code, 'refund_id', p_refund_id),
        'refund_cancel:' || p_refund_id::text);
      if v_b.inspection_booking_id is not null then
        perform set_config('askalert.skip_ib_sync', 'on', true);
        update public.inspection_bookings
           set state = case when v_ref.reason_code = 'vendor_no_show' then 'VENDOR_NO_SHOW' else 'CANCELLED' end,
               updated_at = timezone('utc', now())
         where id = v_b.inspection_booking_id
           and state not in ('COMPLETED', 'WARRANTY', 'CLOSED', 'CANCELLED', 'DECLINED', 'EXPIRED', 'VENDOR_NO_SHOW');
        perform set_config('askalert.skip_ib_sync', 'off', true);
      end if;
    end if;
  end if;

  -- Event 13: the buyer is told, with the amount and the credit note reference.
  if v_pay.buyer_user_id is not null and coalesce(current_setting('askalert.refund_one_notice', true), '') <> '1' then
    perform public.notify(
      p_user_id    := v_pay.buyer_user_id::text,
      p_mode       := 'buyer',
      p_event_key  := 'payment.refund',
      p_params     := jsonb_build_object(
                        'amount', public.format_naira_minor(v_ref.amount_minor),
                        'reference', coalesce(v_ledger->>'credit_note_number', v_pay.receipt_number, '')),
      p_deep_link  := '/app/invoices/',
      p_dedupe_key := 'payment.refund:' || p_refund_id::text
    );
  end if;

  return jsonb_build_object('ok', true, 'idempotent', false, 'refund_id', p_refund_id,
    'amount_minor', v_ref.amount_minor, 'ledger', v_ledger);
end;
$function$;

CREATE OR REPLACE FUNCTION public.service_confirm_payment_verified(p_payment_id uuid, p_provider_ref text DEFAULT NULL::text, p_provider_event_id text DEFAULT NULL::text, p_event_type text DEFAULT 'charge.completed'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_pay            public.payments;
  v_event_id       uuid;
  v_plan_result    jsonb;
  v_payout_id      uuid;
  v_invoice_no     text;
  v_receipt_no     text;
  v_amount_naira   text;
  v_booking_purpose boolean;
begin
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;

  if p_provider_event_id is not null then
    insert into public.payment_events (
      provider, provider_event_id, event_type, payment_id, payload, status, applied_at
    ) values (
      coalesce(v_pay.provider, 'flutterwave'),
      p_provider_event_id,
      p_event_type,
      p_payment_id,
      jsonb_build_object('provider_ref', p_provider_ref),
      'applied',
      timezone('utc', now())
    )
    on conflict (provider, provider_event_id) do nothing
    returning id into v_event_id;

    if v_event_id is null then
      return jsonb_build_object(
        'ok', true, 'idempotent', true, 'payment_id', p_payment_id, 'status', v_pay.status);
    end if;
  end if;

  if v_pay.status = 'paid' then
    return jsonb_build_object(
      'ok',                    true,
      'idempotent',            true,
      'payment_id',            p_payment_id,
      'status',                'paid',
      'booking_id',            v_pay.booking_id,
      'inspection_booking_id', v_pay.inspection_booking_id,
      'invoice_number',        v_pay.invoice_number,
      'receipt_number',        v_pay.receipt_number,
      'payout_id',             (select id from public.payouts where payment_id = p_payment_id limit 1)
    );
  end if;

  if v_pay.status not in ('pending', 'pending_payment', 'processing', 'failed') then
    raise exception 'payment_not_confirmable: status is %', v_pay.status
      using errcode = '22023';
  end if;

  update public.payments
     set status        = 'paid',
         provider_ref  = coalesce(p_provider_ref, provider_ref),
         paid_at       = timezone('utc', now()),
         verified_at   = timezone('utc', now()),
         failed_reason = null,
         updated_at    = timezone('utc', now())
   where id = p_payment_id;

  v_amount_naira := public.format_naira_minor(v_pay.amount_minor);
  v_booking_purpose := v_pay.purpose in (
    'booking', 'inspection_fee', 'job_balance', 'milestone',
    'inspection_balance', 'service_payment', 'change_order');

  -- Bookkeeping first: the money is real whatever happens to the stage.
  if v_pay.purpose in ('booking', 'inspection_fee', 'job_balance', 'milestone', 'plan',
                       'buyer_starter', 'vendor_pro', 'credit_topup',
                       'inspection_balance', 'service_payment',
                       'booking_fee', 'change_order', 'staged_fee') then
    v_plan_result := public.service_confirm_plan_payment(p_payment_id);
  elsif v_pay.purpose = 'club_order' then
    v_plan_result := public.club_confirm_payment(p_payment_id);
  else
    perform public.write_payment_ledger_group(p_payment_id);
    if v_pay.buyer_user_id is not null then
      perform public.notify(
        p_user_id    := v_pay.buyer_user_id::text,
        p_mode       := 'buyer',
        p_event_key  := 'payment.confirmed',
        p_params     := jsonb_build_object('amount', v_amount_naira),
        p_deep_link  := '/app/requests/',
        p_dedupe_key := 'payment.confirmed:' || p_payment_id::text
      );
    end if;
  end if;

  -- State effects of a booking payment.
  if v_booking_purpose and (v_pay.booking_id is not null or v_pay.inspection_booking_id is not null) then
    begin
      perform public.booking_apply_payment(p_payment_id);
    exception when others then
      begin
        perform public.notify_admins(
          'system', 'A payment arrived but the booking did not move',
          'A booking payment was recorded, but the booking could not move to its next step. Review it by hand.',
          'payment', p_payment_id::text, '/admin/payments/',
          'payment_apply_failed:' || p_payment_id::text, 'all', null, 'admin_operations');
      exception when others then
        perform public.ops_alert('service_confirm_payment_verified', sqlstate);
      end;
    end;
  end if;

  select invoice_number, receipt_number into v_invoice_no, v_receipt_no
    from public.payments where id = p_payment_id;
  select id into v_payout_id from public.payouts where payment_id = p_payment_id limit 1;

  return jsonb_build_object(
    'ok',                    true,
    'idempotent',            false,
    'payment_id',            p_payment_id,
    'status',                'paid',
    'booking_id',            v_pay.booking_id,
    'inspection_booking_id', v_pay.inspection_booking_id,
    'invoice_number',        v_invoice_no,
    'receipt_number',        v_receipt_no,
    'payout_id',             v_payout_id,
    'split',                 v_pay.split,
    'purpose',               v_pay.purpose
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_vendor_earnings_statement(p_vendor_profile_id uuid, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
begin
  -- Access: the vendor themselves or admin.
  if not public.is_admin()
    and not exists (
      select 1 from public.vendor_profiles vp
      where vp.id = p_vendor_profile_id and vp.user_id = v_uid
    )
  then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  return (
    select jsonb_agg(row order by row.paid_at desc)
    from (
      select
        py.id               as payment_id,
        py.purpose,
        case py.purpose
          when 'inspection_fee'     then 'Inspection fee'
          when 'inspection_balance' then 'Job balance'
          when 'service_payment'    then 'Service payment'
          when 'change_order'       then 'Extra work'
          else 'Payment'
        end                 as purpose_label,
        py.amount_minor     as gross_minor,
        coalesce(py.commission_minor, 0) as commission_minor,
        coalesce(py.vat_minor, 0)        as vat_on_commission_minor,
        coalesce(py.processor_fee_minor, 0) as processor_fee_minor,
        coalesce(py.vendor_amount_minor, 0) as net_minor,
        py.paid_at,
        py.currency,
        po.status           as payout_status,
        po.paid_at          as payout_paid_at,
        po.reference        as payout_reference
      from public.payments py
      left join public.payouts po
        on po.payment_id = py.id and po.vendor_profile_id = p_vendor_profile_id
      where py.vendor_profile_id = p_vendor_profile_id
        and py.status = 'paid'
        and (p_from is null or py.paid_at >= p_from)
        and (p_to   is null or py.paid_at <  p_to)
    ) row
  );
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
             jsonb_build_object('fee_original_minor', p.fee_table_minor, 'fee_message', p.fee_vendor_message) end order by x.n)
      from jsonb_array_elements(v) with ordinality as x(v, n)
      join public.payouts p on p.id = (x.v->>'id')::uuid), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_release_queue(p_state text DEFAULT 'all'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  -- The older function checks the caller.
  v jsonb := public.admin_list_release_queue_pre288(p_state);
  v_allowed boolean := public.payout_transfers_allowed();
begin
  return v || jsonb_build_object(
    'default_route', public.payout_default_route(),
    'rows', coalesce((
      select jsonb_agg(x.v || jsonb_build_object('vendor_profile_id', p.vendor_profile_id, 'transfer_block', case
               when not v_allowed then 'off'
               when not exists (select 1 from public.vendor_bank_accounts a
                                 where a.vendor_profile_id = p.vendor_profile_id and a.name_match = 'match'
                                   and a.confirmed_at is not null and a.transfer_beneficiary_ref is not null) then 'bank'
               when (public.payout_fee_for(coalesce(p.fee_snapshot, public.payout_fee_current_snapshot()),
                       p.amount_minor + p.carried_in_minor + coalesce((
                         select sum(q.amount_minor) from public.payouts q
                          where q.vendor_profile_id = p.vendor_profile_id and q.id <> p.id and q.status = 'pending'
                            and q.below_minimum_at is not null and q.carried_by is null), 0))->>'held')::boolean then 'below_minimum'
             end, 'transfer_unconfirmed', public.payout_transfer_maybe_sent(p)) order by x.n)
        from jsonb_array_elements(v->'rows') with ordinality as x(v, n)
        join public.payouts p on p.id = (x.v->>'id')::uuid), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.payment_page_payouts(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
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
$function$;
revoke all on function public.buyer_checkout_quote(uuid, text) from public, anon;
grant execute on function public.buyer_checkout_quote(uuid, text) to authenticated;
drop function public.staged_refund_cap(uuid), public.payout_part_state(public.payouts), public.payout_plan_key(jsonb), public.staged_plan_for(uuid, text, integer, integer),
  public.staged_parts(jsonb, integer), public.staged_vendor_share(integer, text, uuid, integer, integer), public.booking_category(public.bookings);
drop table public.vendor_payout_plan_choice, public.staged_payout_categories, public.staged_payout_plans;
drop function public.staged_plan_problem(jsonb);
delete from public.push_event_allowlist where event_type in ('payout.part_ready', 'payout.part_agreed');
delete from public.notification_templates where event_key in ('payout.part_ready', 'payout.part_agreed');
drop index public.payouts_payment_stage_uidx;
create unique index payouts_payment_id_uidx on public.payouts (payment_id);
alter table public.payouts drop column stage_no, drop column stage_count, drop column stage_name, drop column stage_pct, drop column stage_trigger, drop column stage_ready_at;
alter table public.bookings drop column payout_plan, drop column payout_plan_confirmed;
alter table public.quotes drop column payout_plan;
delete from public.price_settings where key in ('staged_min_booking', 'staged_min_stage', 'staged_auto_release_days', 'staged_after_done_days', 'staged_buyer_release', 'staged_auto_release', 'staged_staff_release', 'staged_refund_sent_parts');
delete from public.feature_switches where key = 'staged_payout';
