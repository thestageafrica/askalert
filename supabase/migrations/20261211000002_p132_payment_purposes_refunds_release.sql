-- =============================================================================
-- Prompt 132: Payment purposes, amounts and ledger per stage (Phase 12)
-- Block A (money) and Block B (notify) apply. All amounts: integer kobo.
-- Builds on the working checkout (initiate-payment), verify-payment and webhook
-- paths: all three end in service_confirm_payment_verified, which is where the
-- booking is moved on by purpose.
-- Down: supabase/rollbacks/20261211000002_p132_payment_purposes_refunds_release.down.sql
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Payouts: release gating (eligible time, frozen by dispute, who released)
-- ---------------------------------------------------------------------------
alter table public.payouts
  add column if not exists eligible_at timestamptz,
  add column if not exists frozen boolean not null default false,
  add column if not exists released_by uuid references auth.users (id) on delete set null,
  add column if not exists released_at timestamptz,
  add column if not exists release_note text;

alter table public.payouts drop constraint if exists payouts_status_check;
alter table public.payouts add constraint payouts_status_check
  check (status in ('pending', 'processing', 'paid', 'failed', 'cancelled'));

alter table public.refunds
  add column if not exists reason_code text,
  add column if not exists vendor_recovery_minor integer
    check (vendor_recovery_minor is null or vendor_recovery_minor >= 0);

-- ---------------------------------------------------------------------------
-- 2. What a booking payment costs, decided on the server from the booking only.
--    The one place both create_booking_payment and the buyer's summary read.
-- ---------------------------------------------------------------------------
create or replace function public.booking_payment_quote(
  p_booking public.bookings,
  p_purpose text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_amount integer;
  v_change public.booking_extra_work;
begin
  if p_purpose = 'inspection_fee' then
    if p_booking.current_stage <> 'inspection_fee' then
      return jsonb_build_object('ok', false, 'error', 'payment_not_allowed_now');
    end if;
    if p_booking.skip_status = 'completed' then
      return jsonb_build_object('ok', false, 'error', 'payment_not_allowed_now');
    end if;
    v_amount := p_booking.inspection_fee_minor;
    if coalesce(v_amount, 0) <= 0 then
      return jsonb_build_object('ok', false, 'error', 'nothing_to_pay');
    end if;
    return jsonb_build_object('ok', true, 'amount_minor', v_amount, 'label', 'Inspection fee');

  elsif p_purpose = 'inspection_balance' then
    -- After a visit (pay_balance), or after a skip once the fee was already paid.
    if not (p_booking.current_stage = 'pay_balance'
            or (p_booking.current_stage = 'pay' and p_booking.credited_fee_minor > 0)) then
      return jsonb_build_object('ok', false, 'error', 'payment_not_allowed_now');
    end if;
    v_amount := greatest(coalesce(p_booking.job_price_minor, 0) - p_booking.credited_fee_minor, 0);
    if v_amount <= 0 then
      return jsonb_build_object('ok', false, 'error', 'nothing_to_pay');
    end if;
    return jsonb_build_object('ok', true, 'amount_minor', v_amount, 'label', 'Job balance');

  elsif p_purpose = 'service_payment' then
    if p_booking.current_stage <> 'pay' or p_booking.credited_fee_minor > 0 then
      return jsonb_build_object('ok', false, 'error', 'payment_not_allowed_now');
    end if;
    v_amount := coalesce(p_booking.job_price_minor, nullif(p_booking.total_minor, 0));
    if coalesce(v_amount, 0) <= 0 then
      return jsonb_build_object('ok', false, 'error', 'nothing_to_pay');
    end if;
    return jsonb_build_object('ok', true, 'amount_minor', v_amount, 'label', 'Service payment');

  elsif p_purpose = 'change_order' then
    if p_booking.current_stage <> 'service' then
      return jsonb_build_object('ok', false, 'error', 'payment_not_allowed_now');
    end if;
    select * into v_change
      from public.booking_extra_work c
     where c.booking_id = p_booking.id and c.status = 'approved'
     order by c.created_at
     limit 1;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'no_approved_change');
    end if;
    return jsonb_build_object('ok', true, 'amount_minor', v_change.amount_minor,
      'label', 'Extra work', 'change_id', v_change.id);
  end if;

  return jsonb_build_object('ok', false, 'error', 'unsupported_purpose');
end;
$$;

revoke all on function public.booking_payment_quote(public.bookings, text) from public, anon, authenticated;
grant execute on function public.booking_payment_quote(public.bookings, text) to service_role;

-- ---------------------------------------------------------------------------
-- 3. create_booking_payment(booking_id, purpose)
-- ---------------------------------------------------------------------------
create or replace function public.create_booking_payment(
  p_booking_id      uuid,
  p_purpose         text,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
    if v_existing.amount_minor = v_amount then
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

  v_tx_ref := 'aa_bk_' || replace(p_booking_id::text, '-', '') || '_' ||
              substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);

  insert into public.payments (
    booking_id, inspection_booking_id, buyer_user_id, vendor_profile_id,
    provider, purpose, amount_minor, currency, status, description,
    mode, tx_ref, idempotency_key, meta
  ) values (
    v_b.id, v_b.inspection_booking_id, v_uid, v_b.vendor_profile_id,
    case when v_settings.sandbox then 'sandbox' else 'flutterwave' end,
    p_purpose, v_amount, v_b.currency, 'pending', v_quote->>'label',
    'DIRECT_SPLIT', v_tx_ref, v_key,
    v_meta || jsonb_build_object('sandbox', v_settings.sandbox, 'stage', v_b.current_stage)
  )
  returning id into v_id;

  perform public.booking_write_event(p_booking_id, p_purpose || '_due', 'system', v_amount,
    jsonb_build_object('payment_id', v_id), 'due:' || v_id::text);

  return jsonb_build_object(
    'payment_id', v_id, 'tx_ref', v_tx_ref, 'status', 'pending',
    'amount_minor', v_amount, 'currency', v_b.currency,
    'purpose', p_purpose, 'label', v_quote->>'label',
    'sandbox', v_settings.sandbox, 'checkout_url', null,
    'redirect_url', rtrim(v_settings.redirect_base_url, '/') || '/app/payment/return/?payment=' || v_id::text,
    'idempotent', false);
end;
$$;

revoke all on function public.create_booking_payment(uuid, text, text) from public, anon;
grant execute on function public.create_booking_payment(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. What the buyer sees before paying: the breakdown, the refund rule, next step
-- ---------------------------------------------------------------------------
create or replace function public.get_booking_payment_summary(
  p_booking_id uuid,
  p_purpose    text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_b     public.bookings;
  v_q     jsonb;
  v_lines jsonb;
  v_total integer;
  v_rules jsonb := public.get_booking_refund_rules()->'rules';
  v_refund text;
  v_next   text;
begin
  select * into v_b from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if v_b.buyer_user_id is distinct from auth.uid() and not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  v_q := public.booking_payment_quote(v_b, p_purpose);
  if not coalesce((v_q->>'ok')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', v_q->>'error');
  end if;
  v_total := (v_q->>'amount_minor')::integer;

  if p_purpose = 'inspection_fee' then
    v_lines := jsonb_build_array(
      jsonb_build_object('key', 'inspection_fee', 'label', 'Inspection fee', 'amount_minor', v_total),
      jsonb_build_object('key', 'credit_note', 'label', 'Credited to the job price if you hire this vendor', 'amount_minor', null));
    v_refund := (v_rules->>0) || ' ' || (v_rules->>1) || ' ' || (v_rules->>3);
    v_next := 'The vendor confirms the visit time, then comes to inspect.';
  elsif p_purpose = 'inspection_balance' then
    v_lines := jsonb_build_array(
      jsonb_build_object('key', 'job_price', 'label', 'Job price', 'amount_minor', v_b.job_price_minor),
      jsonb_build_object('key', 'credited_fee', 'label', 'Inspection fee already paid', 'amount_minor', -v_b.credited_fee_minor));
    v_refund := 'Report an issue within the confirmation window if the job is not done properly. We review every report.';
    v_next := 'The vendor starts the job. You confirm when it is done.';
  elsif p_purpose = 'change_order' then
    v_lines := jsonb_build_array(
      jsonb_build_object('key', 'extra_work', 'label', 'Extra work', 'amount_minor', v_total));
    v_refund := 'Report an issue within the confirmation window if the extra work is not done properly.';
    v_next := 'The vendor starts the extra work once this is paid.';
  else
    v_lines := jsonb_build_array(
      jsonb_build_object('key', 'job_price', 'label', 'Job price', 'amount_minor', v_total));
    v_refund := 'Report an issue within the confirmation window if the job is not done properly. We review every report.';
    v_next := 'The vendor starts the job. You confirm when it is done.';
  end if;

  return jsonb_build_object(
    'ok', true,
    'purpose', p_purpose,
    'label', v_q->>'label',
    'lines', v_lines,
    -- VAT is charged on AskAlert's commission, which the vendor bears; the buyer's
    -- total never carries a VAT line for a booking.
    'vat_line', null,
    'total_minor', v_total,
    'total_text', public.format_naira_minor(v_total),
    'refund_rule', v_refund,
    'next_step', v_next,
    'currency', v_b.currency
  );
end;
$$;

revoke all on function public.get_booking_payment_summary(uuid, text) from public, anon;
grant execute on function public.get_booking_payment_summary(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Ledger for a booking payment. Same as P129 with three corrections:
--    * inspection_balance now finds the full job price and the commission the
--      fee already carried by itself (the confirm path passed neither, so the
--      split raised and the balance payment could never be confirmed);
--    * the booking is found through the inspection booking when the payment has
--      no booking_id of its own;
--    * the payout reference is built from the booking id and the stage, and the
--      payout starts closed (eligible later, per the release rules).
-- ---------------------------------------------------------------------------
create or replace function public.write_payment_ledger_group(
  p_payment_id            uuid,
  p_credited_commission   integer default 0,
  p_full_job_price_minor  integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
  v_settings := row_to_json(v_rate)::jsonb;

  v_split := public.split_payment(
    v_pay.amount_minor,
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
$$;

revoke all on function public.write_payment_ledger_group(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.write_payment_ledger_group(uuid, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Moving the booking on when a payment is applied, by purpose.
--    booking_payment_applied_advance (P130) is widened: a balance can be paid
--    from pay_balance, or from pay after a skip that credited the fee.
-- ---------------------------------------------------------------------------
create or replace function public.booking_payment_applied_advance(
  p_booking_id      uuid,
  p_state_version   integer,
  p_purpose         text,
  p_amount_minor    integer,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.bookings;
  v_allowed text[];
  v_event_key text;
begin
  case p_purpose
    when 'service_payment' then
      v_allowed   := array['pay'];
      v_event_key := 'service_payment_applied';
    when 'inspection_balance' then
      v_allowed   := array['pay_balance', 'pay'];
      v_event_key := 'balance_payment_applied';
    else
      raise exception 'unsupported_purpose' using errcode = '22023';
  end case;

  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  -- A balance can only be paid from the plain pay stage when a fee has been credited (a skip
  -- after the fee); without a credit the whole price is a service payment.
  if p_purpose = 'inspection_balance' and v_booking.current_stage = 'pay'
     and coalesce(v_booking.credited_fee_minor, 0) <= 0 then
    raise exception 'wrong_stage' using errcode = '22023',
      detail = 'a balance needs a credited inspection fee';
  end if;
  if v_booking.current_stage <> all (v_allowed) then
    raise exception 'wrong_stage'
      using errcode = '22023',
            detail  = format('expected one of %s, got %s', v_allowed::text, v_booking.current_stage);
  end if;

  return public.booking_advance_stage(
    p_booking_id, 'service', 'system', p_state_version,
    v_event_key,
    p_amount_minor,
    jsonb_build_object('purpose', p_purpose, 'amount_minor', p_amount_minor),
    coalesce(p_idempotency_key, v_event_key || ':' || p_booking_id::text)
  );
end;
$$;

revoke all on function public.booking_payment_applied_advance(uuid, integer, text, integer, text)
  from public, anon, authenticated;
grant execute on function public.booking_payment_applied_advance(uuid, integer, text, integer, text)
  to service_role;

insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('booking_change_paid', 'vendor', 'Extra work paid',
   'The buyer paid {{amount}} for the extra work. You can start now.',
   '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('payout.scheduled', 'vendor', 'Your payout is scheduled',
   'The job is complete. Your payout of {{amount}} is scheduled.',
   '/vendor/earnings/', '["in_app","push"]'::jsonb, null),
  ('payout.processing', 'vendor', 'Your payout is on its way',
   'Your payout of {{amount}} is being sent to your bank account.',
   '/vendor/earnings/', '["in_app","push"]'::jsonb, null),
  ('payout.paid', 'vendor', 'Payout sent',
   'Your payout of {{amount}} has been sent.',
   '/vendor/earnings/', '["in_app","push","whatsapp"]'::jsonb, 'askalert_payout_sent'),
  ('payout.failed', 'vendor', 'Payout needs attention',
   'We could not send your payout of {{amount}}. Check your bank details and we will try again.',
   '/vendor/bank-account/', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;

create or replace function public.booking_apply_payment(p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
          perform public.request_record_event(
            v_request_id, 'job_started', 'system', null,
            jsonb_build_object('bookingId', v_b.id, 'paymentId', p_payment_id, 'paid', true));
        exception when others then
          null; -- the request may already be in progress; never undo a payment for it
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
$$;

revoke all on function public.booking_apply_payment(uuid) from public, anon, authenticated;
grant execute on function public.booking_apply_payment(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 7. The confirm path. Webhook, return-page verify and reconcile all end here.
--    The payment is recorded first and always; moving the booking is best-effort
--    and, if it cannot happen, an admin is told instead of the payment rolled back.
-- ---------------------------------------------------------------------------
create or replace function public.service_confirm_payment_verified(
  p_payment_id        uuid,
  p_provider_ref      text    default null,
  p_provider_event_id text    default null,
  p_event_type        text    default 'charge.completed'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
        null;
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
$$;

revoke all on function public.service_confirm_payment_verified(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.service_confirm_payment_verified(uuid, text, text, text)
  to service_role;

-- Receipt labels follow the purpose; nothing says just 'Payment'.
create or replace function public.get_payment_receipt(p_payment_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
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
$$;

revoke all on function public.get_payment_receipt(uuid) from public, anon;
grant execute on function public.get_payment_receipt(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Refunds. refund_booking_payment records the request and the reason;
--    service_complete_refund (called after the provider confirms, or at once in
--    the sandbox) reverses the ledger, adjusts the payout, moves the booking and
--    tells the buyer.
-- ---------------------------------------------------------------------------
create or replace function public.booking_refund_amount(
  p_pay         public.payments,
  p_reason_code text,
  p_requested   integer
)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_done integer;
  v_left integer;
  v_amt  integer;
begin
  select coalesce(sum(r.amount_minor), 0)::integer into v_done
    from public.refunds r
   where r.payment_id = p_pay.id and r.status in ('pending', 'processing', 'succeeded');
  v_left := p_pay.amount_minor - v_done;
  if v_left <= 0 then
    raise exception 'already_refunded' using errcode = '22023';
  end if;

  v_amt := case p_reason_code
    when 'vendor_no_show'     then v_left
    when 'vendor_cancelled'   then v_left
    when 'no_job_price'       then v_left
    when 'wrong_person'       then v_left
    -- The buyer cancelled early: everything but the processing fee.
    when 'buyer_cancel_early' then greatest(v_left - coalesce(p_pay.processor_fee_minor, 0), 0)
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
$$;

revoke all on function public.booking_refund_amount(public.payments, text, integer) from public, anon, authenticated;
grant execute on function public.booking_refund_amount(public.payments, text, integer) to service_role;

create or replace function public.refund_booking_payment(
  p_payment_id   uuid,
  p_reason_code  text,
  p_note         text    default '',
  p_amount_minor integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_is_admin boolean := false;
  v_pay     public.payments;
  v_b       public.bookings;
  v_amount  integer;
  v_refund  uuid;
  v_kind    text;
  v_done    jsonb;
begin
  if p_reason_code not in (
    'vendor_no_show', 'vendor_cancelled', 'no_job_price', 'wrong_person',
    'buyer_cancel_early', 'buyer_cancel_late', 'admin_goodwill', 'dispute_resolution'
  ) then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;

  -- Signed-in callers must be admins; the system (service role, no user) runs the timers.
  if v_uid is not null then
    v_is_admin := public.has_admin_role(array['admin_super', 'admin_operations']);
    if not v_is_admin then
      raise exception 'permission_denied' using errcode = '42501';
    end if;
    if p_note is null or char_length(btrim(p_note)) < 5 then
      raise exception 'reason_required' using errcode = '22023';
    end if;
  end if;

  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;
  if v_pay.status not in ('paid', 'partially_refunded') then
    raise exception 'payment_not_refundable' using errcode = '22023';
  end if;
  if v_pay.purpose not in ('inspection_fee', 'inspection_balance', 'service_payment',
                           'change_order', 'booking', 'job_balance') then
    raise exception 'payment_not_refundable' using errcode = '22023';
  end if;

  -- An early cancellation is only early if the visit is still far enough away.
  if p_reason_code = 'buyer_cancel_early' and not v_is_admin then
    select * into v_b from public.bookings
     where id = coalesce(v_pay.booking_id,
                         (select ib.booking_id from public.inspection_bookings ib where ib.id = v_pay.inspection_booking_id));
    if v_b.visit_scheduled_at is null
       or v_b.visit_scheduled_at - make_interval(hours => (public.get_booking_policy_settings()).cancel_free_hours)
          < timezone('utc', now()) then
      raise exception 'not_early_enough' using errcode = '22023';
    end if;
  end if;

  v_amount := public.booking_refund_amount(v_pay, p_reason_code, p_amount_minor);
  v_kind := case when v_amount >= v_pay.amount_minor then 'full' else 'partial' end;

  insert into public.refunds (payment_id, amount_minor, kind, status, reason, reason_code, created_by)
  values (p_payment_id, v_amount, v_kind, 'processing',
          left(coalesce(nullif(btrim(p_note), ''), p_reason_code), 500), p_reason_code, v_uid)
  returning id into v_refund;

  if v_uid is not null then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (v_uid::text, 'booking_refund_requested', 'refunds', v_refund,
            jsonb_build_object('payment_id', p_payment_id, 'amount_minor', v_amount,
                               'reason_code', p_reason_code));
  end if;

  -- The sandbox has no provider to wait for.
  if v_pay.provider = 'sandbox' then
    v_done := public.service_complete_refund(v_refund, 'sandbox_refund_' || v_refund::text);
    return jsonb_build_object('ok', true, 'refund_id', v_refund, 'amount_minor', v_amount,
                              'status', 'succeeded', 'completed', v_done);
  end if;

  return jsonb_build_object('ok', true, 'refund_id', v_refund, 'amount_minor', v_amount,
                            'status', 'processing', 'provider_ref', v_pay.provider_ref);
end;
$$;

revoke all on function public.refund_booking_payment(uuid, text, text, integer) from public, anon;
grant execute on function public.refund_booking_payment(uuid, text, text, integer) to authenticated, service_role;

create or replace function public.write_booking_refund_ledger_group(p_refund_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
    coalesce(sum(credit_minor) filter (where account = 'vendor_payable'), 0),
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
      v_group, v_pay.id, p_refund_id, v_booking, 'vendor_payable',
      'debit', v_vendor_r, v_vendor_r, 0, 'NGN', 'refund_vendor', 'Refund: vendor share reversed');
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
$$;

revoke all on function public.write_booking_refund_ledger_group(uuid) from public, anon, authenticated;
grant execute on function public.write_booking_refund_ledger_group(uuid) to service_role;

create or replace function public.service_complete_refund(
  p_refund_id    uuid,
  p_provider_ref text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
    from public.refunds where payment_id = v_pay.id and status = 'succeeded';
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
  if v_pay.buyer_user_id is not null then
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
$$;

revoke all on function public.service_complete_refund(uuid, text) from public, anon, authenticated;
grant execute on function public.service_complete_refund(uuid, text) to service_role;

create or replace function public.service_fail_refund(
  p_refund_id uuid,
  p_reason    text default 'provider_error'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref public.refunds;
begin
  select * into v_ref from public.refunds where id = p_refund_id for update;
  if not found then
    raise exception 'refund_not_found' using errcode = 'P0002';
  end if;
  if v_ref.status = 'succeeded' then
    return jsonb_build_object('ok', false, 'error', 'already_succeeded');
  end if;
  update public.refunds set status = 'failed', reason = left(v_ref.reason || ' | ' || p_reason, 500)
   where id = p_refund_id;
  perform public.notify_admins(
    'system', 'A refund could not be sent',
    'The payment provider did not complete a refund. Try again or refund by hand.',
    'refund', p_refund_id::text, '/admin/payments/',
    'refund_failed:' || p_refund_id::text, 'all', null, 'admin_operations');
  return jsonb_build_object('ok', true, 'status', 'failed');
end;
$$;

revoke all on function public.service_fail_refund(uuid, text) from public, anon, authenticated;
grant execute on function public.service_fail_refund(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 9. Release controls. A payout becomes eligible by stage; a dispute freezes
--    every stage; an admin presses Release (manual mode) or the timer does
--    (automatic mode). Payout references are deterministic (booking + stage).
-- ---------------------------------------------------------------------------
create or replace function public.bookings_payout_gates()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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
$$;

drop trigger if exists bookings_payout_gates on public.bookings;
create trigger bookings_payout_gates
  after update of current_stage on public.bookings
  for each row execute function public.bookings_payout_gates();

create or replace function public.admin_release_payout(
  p_payout_id uuid,
  p_note      text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_p   public.payouts;
  v_vendor_user uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into v_p from public.payouts where id = p_payout_id for update;
  if not found then
    raise exception 'payout_not_found' using errcode = 'P0002';
  end if;
  if v_p.status = 'processing' or v_p.status = 'paid' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'status', v_p.status);
  end if;
  if v_p.status <> 'pending' then
    raise exception 'payout_not_releasable' using errcode = '22023';
  end if;
  if v_p.frozen then
    raise exception 'payout_frozen' using errcode = '22023',
      detail = 'a dispute is open on this booking';
  end if;
  if v_p.eligible_at is null or v_p.eligible_at > timezone('utc', now()) then
    raise exception 'payout_not_eligible' using errcode = '22023',
      detail = 'the stage that releases this payout has not been reached';
  end if;

  update public.payouts
     set status = 'processing', released_by = v_uid, released_at = timezone('utc', now()),
         release_note = left(coalesce(p_note, ''), 500)
   where id = p_payout_id;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(v_uid::text, 'admin'), 'payout_released', 'payouts', p_payout_id,
          jsonb_build_object('reference', v_p.reference, 'amount_minor', v_p.amount_minor));

  if v_p.booking_id is not null then
    perform public.booking_write_event(v_p.booking_id, 'payout_released', 'admin', v_p.amount_minor,
      jsonb_build_object('stage', v_p.stage), 'payout_released:' || p_payout_id::text);
  end if;

  select vp.user_id into v_vendor_user from public.vendor_profiles vp where vp.id = v_p.vendor_profile_id;
  if v_vendor_user is not null then
    perform public.notify(v_vendor_user::text, 'vendor', 'payout.processing',
      jsonb_build_object('amount', public.format_naira_minor(v_p.amount_minor)),
      null, 'payout_processing:' || p_payout_id::text, p_payout_id::text, null);
  end if;

  return jsonb_build_object('ok', true, 'status', 'processing', 'reference', v_p.reference);
end;
$$;

revoke all on function public.admin_release_payout(uuid, text) from public, anon;
grant execute on function public.admin_release_payout(uuid, text) to authenticated;

-- Automatic mode: the timer releases every payout whose stage has been reached.
create or replace function public.release_due_payouts()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.booking_policy_settings;
  v_p record;
  v_n integer := 0;
  v_vendor_user uuid;
begin
  select * into s from public.booking_policy_settings where id = 'default';
  if s.payout_release_mode <> 'automatic' then
    return 0;
  end if;
  for v_p in
    select * from public.payouts
     where status = 'pending' and not frozen
       and eligible_at is not null and eligible_at <= timezone('utc', now())
     order by eligible_at
     for update skip locked
  loop
    update public.payouts
       set status = 'processing', released_at = timezone('utc', now()), release_note = 'automatic'
     where id = v_p.id;
    if v_p.booking_id is not null then
      perform public.booking_write_event(v_p.booking_id, 'payout_released', 'system', v_p.amount_minor,
        jsonb_build_object('stage', v_p.stage), 'payout_released:' || v_p.id::text);
    end if;
    select vp.user_id into v_vendor_user from public.vendor_profiles vp where vp.id = v_p.vendor_profile_id;
    if v_vendor_user is not null then
      perform public.notify(v_vendor_user::text, 'vendor', 'payout.processing',
        jsonb_build_object('amount', public.format_naira_minor(v_p.amount_minor)),
        null, 'payout_processing:' || v_p.id::text, v_p.id::text, null);
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

revoke all on function public.release_due_payouts() from public, anon, authenticated;
grant execute on function public.release_due_payouts() to service_role;

-- The transfer worker reports back. vendor_payable moves to vendor_paid.
create or replace function public.service_mark_payout_paid(
  p_payout_id    uuid,
  p_provider_ref text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p     public.payouts;
  v_group uuid := gen_random_uuid();
  v_vendor_user uuid;
begin
  select * into v_p from public.payouts where id = p_payout_id for update;
  if not found then
    raise exception 'payout_not_found' using errcode = 'P0002';
  end if;
  if v_p.status = 'paid' then
    return jsonb_build_object('ok', true, 'idempotent', true);
  end if;
  if v_p.status <> 'processing' then
    raise exception 'payout_not_processing' using errcode = '22023';
  end if;

  update public.payouts
     set status = 'paid', paid_at = timezone('utc', now()),
         provider_ref = coalesce(p_provider_ref, provider_ref)
   where id = p_payout_id;

  insert into public.ledger_entries (
    entry_group_id, payment_id, payout_id, booking_id, account,
    direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
  ) values
    (v_group, v_p.payment_id, p_payout_id, v_p.booking_id, 'vendor_payable',
     'debit', v_p.amount_minor, v_p.amount_minor, 0, 'NGN', 'payout_out', 'Vendor payout sent'),
    (v_group, v_p.payment_id, p_payout_id, v_p.booking_id, 'vendor_paid',
     'credit', v_p.amount_minor, 0, v_p.amount_minor, 'NGN', 'payout_paid', 'Vendor paid');
  perform public.assert_ledger_group_balanced(v_group);

  select vp.user_id into v_vendor_user from public.vendor_profiles vp where vp.id = v_p.vendor_profile_id;
  if v_vendor_user is not null then
    perform public.notify(v_vendor_user::text, 'vendor', 'payout.paid',
      jsonb_build_object('amount', public.format_naira_minor(v_p.amount_minor)),
      null, 'payout_paid:' || p_payout_id::text, p_payout_id::text, null);
  end if;
  return jsonb_build_object('ok', true, 'status', 'paid');
end;
$$;

revoke all on function public.service_mark_payout_paid(uuid, text) from public, anon, authenticated;
grant execute on function public.service_mark_payout_paid(uuid, text) to service_role;

create or replace function public.service_mark_payout_failed(
  p_payout_id uuid,
  p_reason    text default 'transfer_failed'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p public.payouts;
  v_vendor_user uuid;
begin
  select * into v_p from public.payouts where id = p_payout_id for update;
  if not found then
    raise exception 'payout_not_found' using errcode = 'P0002';
  end if;
  if v_p.status = 'failed' then
    return jsonb_build_object('ok', true, 'idempotent', true);
  end if;
  if v_p.status <> 'processing' then
    raise exception 'payout_not_processing' using errcode = '22023';
  end if;
  update public.payouts set status = 'failed', failure_reason = left(p_reason, 200) where id = p_payout_id;
  perform public.notify_admins(
    'system', 'A vendor payout failed',
    'A payout could not be sent. Review it in payments.',
    'payout', p_payout_id::text, '/admin/payments/',
    'payout_failed:' || p_payout_id::text, 'all', null, 'admin_operations');
  select vp.user_id into v_vendor_user from public.vendor_profiles vp where vp.id = v_p.vendor_profile_id;
  if v_vendor_user is not null then
    perform public.notify(v_vendor_user::text, 'vendor', 'payout.failed',
      jsonb_build_object('amount', public.format_naira_minor(v_p.amount_minor)),
      null, 'payout_failed:' || p_payout_id::text, p_payout_id::text, null);
  end if;
  return jsonb_build_object('ok', true, 'status', 'failed');
end;
$$;

revoke all on function public.service_mark_payout_failed(uuid, text) from public, anon, authenticated;
grant execute on function public.service_mark_payout_failed(uuid, text) to service_role;

-- A failed payout can be tried again by an admin: back to pending (still gated).
create or replace function public.admin_retry_payout(p_payout_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p public.payouts;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into v_p from public.payouts where id = p_payout_id for update;
  if not found or v_p.status <> 'failed' then
    raise exception 'payout_not_retryable' using errcode = '22023';
  end if;
  update public.payouts set status = 'pending', failure_reason = null where id = p_payout_id;
  return jsonb_build_object('ok', true, 'status', 'pending');
end;
$$;

revoke all on function public.admin_retry_payout(uuid) from public, anon;
grant execute on function public.admin_retry_payout(uuid) to authenticated;

-- Release timer (automatic mode only does anything).
do $outer$
begin
  perform cron.schedule(
    'askalert-release-payouts',
    '*/10 * * * *',
    $job$select public.release_due_payouts();$job$
  );
exception
  when others then
    raise notice 'pg_cron schedule skipped: %', sqlerrm;
end;
$outer$;
