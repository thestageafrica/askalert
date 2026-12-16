-- Flutterwave reference hardening.
--   1. The provider's numeric transaction id gets its own column (payments.flw_tx_id). It was being
--      squeezed out of provider_ref, and a 25-digit flw_ref made the old ::bigint cast raise
--      "out of range", rolling back the whole apply.
--   2. An empty provider reference is stored as null, so two payments without one never collide
--      on the unique provider_ref column. A reference already held by another payment is skipped
--      instead of failing the apply.
--   3. The apply can be told which payment the caller asked about. A tx_ref that belongs to a
--      different payment is refused (payment_mismatch).
--   4. Provider-reported fees and settlement are kept as evidence. They are NOT the expected
--      settlement: that comes from our own split amounts.
-- The function signature changes: the old 6-argument form is dropped so there is no overload.
-- Existing rows are not touched.
-- Down: supabase/rollbacks/20261211000061_flw_reference_hardening.down.sql

-- ---------------------------------------------------------------------------
-- 1. Columns. What each one holds:
--      payments.provider_ref            Flutterwave's flw_ref (text, unique). Falls back to the id as
--                                       text only when no flw_ref was sent. Null if neither.
--      payments.flw_tx_id               Flutterwave's numeric transaction id. Used for refunds and
--                                       verify-by-id. Never derived from provider_ref.
--      payment_attempts.tx_ref          Our reference for one checkout attempt. A payment can have
--                                       several; payments.tx_ref only holds an older one.
--      payment_attempts.flw_tx_id       The numeric id of the attempt that was paid.
--      payments.provider_*_minor        Evidence from the provider's verify response, kobo.
-- ---------------------------------------------------------------------------
alter table public.payments
  add column if not exists flw_tx_id                  bigint,
  add column if not exists provider_app_fee_minor     integer check (provider_app_fee_minor is null or provider_app_fee_minor >= 0),
  add column if not exists provider_merchant_fee_minor integer check (provider_merchant_fee_minor is null or provider_merchant_fee_minor >= 0),
  add column if not exists provider_settled_minor     integer check (provider_settled_minor is null or provider_settled_minor >= 0);

comment on column public.payments.provider_ref is
  'Flutterwave flw_ref (text, unique). Falls back to the numeric id as text only if no flw_ref was sent; null if neither. Not a numeric id: use flw_tx_id.';
comment on column public.payments.flw_tx_id is
  'Flutterwave numeric transaction id. Used for refunds and verify-by-id.';
comment on column public.payments.provider_app_fee_minor is
  'Evidence from the provider verify response (app_fee), kobo. Not used to compute settlement.';
comment on column public.payments.provider_merchant_fee_minor is
  'Evidence from the provider verify response (merchant_fee), kobo.';
comment on column public.payments.provider_settled_minor is
  'Evidence from the provider verify response (amount_settled), kobo. Expected settlement comes from our own split amounts, not this.';
comment on column public.payment_attempts.tx_ref is
  'Our reference for one checkout attempt. payments.tx_ref can hold an older attempt.';
comment on column public.payment_attempts.flw_tx_id is
  'Flutterwave numeric transaction id for this attempt, once known.';

-- ---------------------------------------------------------------------------
-- 2. The collection fee the provider actually charged, one row per payment.
--    (The ledger account processor_fees holds our estimate and is write-once; this holds the actual.)
-- ---------------------------------------------------------------------------
create table if not exists public.processor_fee_actuals (
  payment_id   uuid primary key references public.payments (id) on delete cascade,
  provider     text not null default 'flutterwave',
  fee_minor    integer not null check (fee_minor >= 0),
  currency     text not null default 'NGN',
  source       text not null default 'verify',
  recorded_at  timestamptz not null default timezone('utc', now())
);
alter table public.processor_fee_actuals enable row level security;
revoke all on public.processor_fee_actuals from public, anon, authenticated;
grant select, insert on public.processor_fee_actuals to service_role;

-- ---------------------------------------------------------------------------
-- 3. The apply function, new signature. Old one is dropped first.
-- ---------------------------------------------------------------------------
drop function if exists public.service_apply_flutterwave_charge(text, text, text, integer, text, text);

create or replace function public.service_apply_flutterwave_charge(
  p_tx_ref                  text,
  p_provider_ref            text,
  p_provider_event_id       text,
  p_amount_minor            integer,
  p_currency                text    default 'NGN',
  p_flw_status              text    default 'successful',
  p_flw_tx_id               bigint  default null,
  p_app_fee_minor           integer default null,
  p_merchant_fee_minor      integer default null,
  p_amount_settled_minor    integer default null,
  p_requested_payment_id    uuid    default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay          public.payments;
  v_attempt      public.payment_attempts;
  v_amount_naira text;
  v_result       jsonb;
  v_ref          text := nullif(btrim(coalesce(p_provider_ref, '')), '');
  v_fee          integer;
begin
  -- 1. Legacy path: payments.tx_ref
  select * into v_pay from public.payments where tx_ref = p_tx_ref for update;

  -- 2. Attempt path: payment_attempts.tx_ref -> payments
  if not found then
    select * into v_attempt from public.payment_attempts where tx_ref = p_tx_ref;
    if found then
      select * into v_pay from public.payments where id = v_attempt.payment_id for update;
    end if;
  end if;

  if not found then
    insert into public.payment_events (
      provider, provider_event_id, event_type, payload, status, error
    ) values (
      'flutterwave', p_provider_event_id, 'charge.completed',
      jsonb_build_object('tx_ref', p_tx_ref, 'provider_ref', v_ref),
      'ignored', 'payment_not_found'
    )
    on conflict (provider, provider_event_id) do nothing;
    return jsonb_build_object('ok', false, 'reason', 'payment_not_found');
  end if;

  -- The caller asked about one payment; this tx_ref belongs to another. Refuse, change nothing.
  if p_requested_payment_id is not null and p_requested_payment_id <> v_pay.id then
    return jsonb_build_object('ok', false, 'reason', 'payment_mismatch');
  end if;

  if p_flw_status not in ('successful', 'completed') then
    insert into public.payment_events (
      provider, provider_event_id, event_type, payment_id, payload, status, error
    ) values (
      'flutterwave', p_provider_event_id, 'charge.failed', v_pay.id,
      jsonb_build_object('tx_ref', p_tx_ref, 'flw_status', p_flw_status),
      'applied', null
    )
    on conflict (provider, provider_event_id) do nothing;

    update public.payments
       set status        = 'failed',
           failed_reason = 'flutterwave:' || p_flw_status,
           updated_at    = timezone('utc', now())
     where id = v_pay.id and status not in ('paid');

    update public.payment_attempts
       set status     = 'failed',
           updated_at = timezone('utc', now())
     where payment_id = v_pay.id
       and tx_ref = p_tx_ref
       and status = 'open';

    if v_pay.buyer_user_id is not null then
      v_amount_naira := '₦' || to_char((v_pay.amount_minor / 100.0), 'FM999,999,999.00');
      perform public.notify(
        p_user_id    := v_pay.buyer_user_id::text,
        p_mode       := coalesce(v_pay.meta->>'mode', 'buyer'),
        p_event_key  := 'payment.failed',
        p_params     := jsonb_build_object('amount', v_amount_naira),
        p_deep_link  := '/app/requests/',
        p_dedupe_key := 'payment.failed:' || v_pay.id::text
      );
    end if;

    return jsonb_build_object('ok', false, 'reason', 'flw_status_not_successful', 'flw_status', p_flw_status);
  end if;

  if p_amount_minor is distinct from v_pay.amount_minor
     or upper(coalesce(p_currency, 'NGN')) <> v_pay.currency then
    insert into public.payment_events (
      provider, provider_event_id, event_type, payment_id, payload, status, error
    ) values (
      'flutterwave', p_provider_event_id, 'charge.completed', v_pay.id,
      jsonb_build_object('tx_ref', p_tx_ref, 'amount_minor', p_amount_minor, 'currency', p_currency),
      'failed', 'amount_mismatch'
    )
    on conflict (provider, provider_event_id) do nothing;

    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch');
  end if;

  -- provider_ref is unique. If another payment already holds this reference, leave ours empty
  -- rather than fail the whole apply.
  if v_ref is not null and exists (
    select 1 from public.payments where provider_ref = v_ref and id <> v_pay.id
  ) then
    v_ref := null;
  end if;

  v_result := public.service_confirm_payment_verified(
    v_pay.id, v_ref, p_provider_event_id, 'charge.completed'
  );

  -- Keep the numeric id and the provider's figures as evidence. First value wins on a replay.
  update public.payments
     set flw_tx_id                   = coalesce(flw_tx_id, p_flw_tx_id),
         provider_app_fee_minor      = coalesce(provider_app_fee_minor, p_app_fee_minor),
         provider_merchant_fee_minor = coalesce(provider_merchant_fee_minor, p_merchant_fee_minor),
         provider_settled_minor      = coalesce(provider_settled_minor, p_amount_settled_minor)
   where id = v_pay.id;

  if p_app_fee_minor is not null or p_merchant_fee_minor is not null then
    v_fee := coalesce(p_app_fee_minor, 0) + coalesce(p_merchant_fee_minor, 0);
    insert into public.processor_fee_actuals (payment_id, provider, fee_minor, currency, source)
    values (v_pay.id, 'flutterwave', v_fee, v_pay.currency, 'verify')
    on conflict (payment_id) do nothing;
  end if;

  -- Always complete the matching attempt, and close siblings.
  update public.payment_attempts
     set status     = 'completed',
         flw_tx_id  = coalesce(p_flw_tx_id, flw_tx_id),
         updated_at = timezone('utc', now())
   where payment_id = v_pay.id
     and tx_ref = p_tx_ref
     and status = 'open';

  update public.payment_attempts
     set status     = 'timed_out',
         updated_at = timezone('utc', now())
   where payment_id = v_pay.id
     and status = 'open'
     and tx_ref is distinct from p_tx_ref;

  return v_result;
end;
$$;

revoke all on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid)
  from public, anon, authenticated;
grant execute on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid)
  to service_role;
