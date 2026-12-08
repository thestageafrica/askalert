-- Prompt: payment column guards + purpose extension + backfill
-- Ensures the columns that initiate-payment selects exist even if a previous
-- migration's ALTER TABLE was recorded as applied but ran only partially.
-- Down: supabase/rollbacks/20261208000001_payment_columns_purpose_backfill.down.sql

-- ---------------------------------------------------------------------------
-- 1. Defensive column additions (idempotent — no-op if already present)
-- ---------------------------------------------------------------------------
alter table public.payments
  add column if not exists tx_ref         text,
  add column if not exists checkout_url   text,
  add column if not exists idempotency_key text,
  add column if not exists mode text not null default 'DIRECT_SPLIT'
    check (mode in ('DIRECT_SPLIT')),
  add column if not exists split          jsonb not null default '{}'::jsonb,
  add column if not exists verified_at    timestamptz,
  add column if not exists failed_reason  text;

-- Unique indexes (idempotent).
create unique index if not exists payments_tx_ref_uidx
  on public.payments (tx_ref) where tx_ref is not null;

create unique index if not exists payments_idempotency_uidx
  on public.payments (idempotency_key) where idempotency_key is not null;

-- ---------------------------------------------------------------------------
-- 2. Extend purpose constraint to cover all checkout flows
-- ---------------------------------------------------------------------------
alter table public.payments
  drop constraint if exists payments_purpose_check;

alter table public.payments
  add constraint payments_purpose_check
  check (purpose in (
    -- booking flows (original)
    'booking', 'inspection_fee', 'job_balance', 'milestone',
    -- booking flows (new canonical names — preferred for new rows)
    'booking_fee', 'service_payment', 'inspection_balance',
    -- plan / credit flows
    'plan',
    'buyer_starter', 'vendor_pro', 'credit_topup'
  ));

-- ---------------------------------------------------------------------------
-- 3. Backfill purpose on rows that have purpose = 'plan' (pre-p121 rows)
--    Branch on FKs:
--    - booking_id IS NOT NULL              → booking_fee
--    - inspection_booking_id IS NOT NULL   → inspection_balance
--    - both NULL                           → keep as 'plan' (cannot determine)
-- ---------------------------------------------------------------------------
update public.payments
   set purpose = 'booking_fee'
 where purpose = 'plan'
   and booking_id is not null;

update public.payments
   set purpose = 'inspection_balance'
 where purpose = 'plan'
   and inspection_booking_id is not null
   and booking_id is null;

-- Report remaining 'plan' rows that could not be classified (informational).
do $$
declare
  v_unclassified integer;
begin
  select count(*) into v_unclassified
    from public.payments
   where purpose = 'plan'
     and booking_id is null
     and inspection_booking_id is null;
  if v_unclassified > 0 then
    raise notice 'payment_backfill: % row(s) have purpose=''plan'' with no booking FK — left unchanged', v_unclassified;
  end if;
end;
$$;
