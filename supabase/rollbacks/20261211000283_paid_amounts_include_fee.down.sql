-- Rollback of migration 283: the earlier functions return under their names.

create or replace function public.payment_receipt_fee_line()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  p public.payments;
begin
  if new.dedupe_key ~ '^payment\.(receipt|confirmed):[0-9a-f-]{36}$' then
    select * into p from public.payments where id = split_part(new.dedupe_key, ':', 2)::uuid;
    if p.processing_fee_minor > 0 and new.user_id = p.buyer_user_id::text then
      new.body := new.body || ' Payment processing fee: ₦' || to_char(p.processing_fee_minor / 100.0, 'FM999,999,990.00')
        || '. Total charged: ₦' || to_char((p.amount_minor + p.processing_fee_minor) / 100.0, 'FM999,999,990.00') || '.';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.payment_receipt_fee_line() from public, anon, authenticated;

drop function if exists public.get_booking_plan(uuid);
alter function public.get_booking_plan_pre283(uuid) rename to get_booking_plan;
revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

drop function if exists public.get_payment_invoice(uuid);
alter function public.get_payment_invoice_pre283(uuid) rename to get_payment_invoice;
revoke all on function public.get_payment_invoice(uuid) from public, anon;
grant execute on function public.get_payment_invoice(uuid) to authenticated, service_role;

drop function if exists public.get_payment_receipt(uuid);
alter function public.get_payment_receipt_pre283(uuid) rename to get_payment_receipt;
revoke all on function public.get_payment_receipt(uuid) from public, anon;
grant execute on function public.get_payment_receipt(uuid) to service_role;

drop function if exists public.buyer_list_payments();
alter function public.buyer_list_payments_pre283() rename to buyer_list_payments;
revoke all on function public.buyer_list_payments() from public, anon;
grant execute on function public.buyer_list_payments() to authenticated, service_role;

drop function if exists public.booking_closure_summary(uuid);
alter function public.booking_closure_summary_pre283(uuid) rename to booking_closure_summary;
revoke all on function public.booking_closure_summary(uuid) from public, anon;
grant execute on function public.booking_closure_summary(uuid) to authenticated, service_role;

drop function if exists public.admin_payment_margin_report(timestamptz, timestamptz);
alter function public.admin_payment_margin_report_pre283(timestamptz, timestamptz) rename to admin_payment_margin_report;
revoke all on function public.admin_payment_margin_report(timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_payment_margin_report(timestamptz, timestamptz) to authenticated, service_role;

drop function if exists public.payment_paid_figures(uuid);
