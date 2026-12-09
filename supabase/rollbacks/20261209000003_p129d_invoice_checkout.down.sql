-- Rollback for 20261209000003_p129d_invoice_checkout.sql
-- Removes all P129D additions.

-- Unschedule pg_cron job
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('expire-stale-invoices');
  end if;
exception when others then null;
end;
$$;

-- Drop functions
drop function if exists public.expire_stale_invoices();
drop function if exists public.prepare_payment_attempt(uuid);
drop function if exists public.cancel_payment_invoice(uuid);
drop function if exists public.get_payment_invoice(uuid);
drop function if exists public.create_payment_invoice(text, jsonb);
drop function if exists public.purpose_config(text);
drop function if exists public.get_next_pay_number();

-- Drop tables
drop table if exists public.payment_attempts;
drop table if exists public.pay_sequences;

-- Remove app settings
delete from public.app_settings
 where key in ('payment.invoice_expiry_hours', 'payment.service_payment_expiry_hours');

-- Remove columns from payments
alter table public.payments
  drop column if exists pay_number,
  drop column if exists breakdown_snapshot,
  drop column if exists expires_at,
  drop column if exists cancelled_at,
  drop column if exists superseded_by;

-- Revert status constraint to pre-P129D values
alter table public.payments drop constraint if exists payments_status_check;
alter table public.payments add constraint payments_status_check
  check (status in ('pending', 'paid', 'failed', 'refunded'));

-- Migrate any pending_payment back to pending
update public.payments set status = 'pending' where status = 'pending_payment';

-- Remove policies added by this migration
drop policy if exists payments_buyer_read on public.payments;
drop policy if exists payment_attempts_service on public.payment_attempts;
drop policy if exists payment_attempts_buyer_read on public.payment_attempts;
drop policy if exists pay_sequences_service on public.pay_sequences;
