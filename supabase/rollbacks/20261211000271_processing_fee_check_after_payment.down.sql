-- Rollback of migration 271. Run after 272. Rows already held, their top-up invoices and the new columns stay.
do $do$ begin
  perform cron.unschedule('askalert-fee-shortfall-expiry');
exception when others then null;
end $do$;
drop trigger if exists notifications_receipt_fee_line on public.notifications;
drop function if exists public.payment_receipt_fee_line();
do $do$ begin
  execute replace(pg_get_functiondef('public.release_due_payouts()'::regprocedure), $q$ and not public.payout_awaits_settlement(payment_id)$q$, $q$$q$);
end $do$;
drop trigger if exists payouts_settlement_gate on public.payouts;
drop trigger if exists payments_no_second_invoice_on_shortfall on public.payments;
drop function if exists public.service_apply_flutterwave_charge(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid, text, text, boolean, integer);
alter function public.service_apply_flutterwave_charge_pre271(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid) rename to service_apply_flutterwave_charge;
revoke all on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid) from public, anon, authenticated;
grant execute on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid) to service_role;
drop function if exists public.get_payment_fee_hold(uuid);
drop function if exists public.payouts_wait_for_settlement();
drop function if exists public.payout_awaits_settlement(uuid);
drop function if exists public.admin_mark_payment_settled(uuid, text);
drop function if exists public.service_record_payment_settlement(uuid, integer, integer, text);
drop function if exists public.fee_shortfall_expire();
drop function if exists public.cancel_fee_shortfall(uuid);
drop function if exists public.fee_shortfall_close(uuid, text);
drop function if exists public.payments_block_while_fee_shortfall();
drop function if exists public.queue_fee_refund(uuid, integer, text, text);
drop function if exists public.write_processing_fee_ledger(uuid);
delete from public.notification_templates where event_key = 'payment.fee_shortfall';
-- The status and purpose checks keep the new values, so held rows stay valid.
