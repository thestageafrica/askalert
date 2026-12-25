-- Rollback of migration 272. Run after 273. Fee refunds and chargebacks already recorded stay.
do $do$ begin
  perform cron.unschedule('askalert-payment-margin-notice');
exception when others then null;
end $do$;
drop function if exists public.get_refund_rules(uuid, uuid);
alter function public.get_refund_rules_pre272(uuid, uuid) rename to get_refund_rules;
revoke all on function public.get_refund_rules(uuid, uuid) from public, anon;
grant execute on function public.get_refund_rules(uuid, uuid) to authenticated, service_role;
drop function if exists public.admin_decide_refund_request(uuid, text, text);
alter function public.admin_decide_refund_request_pre272(uuid, text, text) rename to admin_decide_refund_request;
revoke all on function public.admin_decide_refund_request(uuid, text, text) from public, anon;
grant execute on function public.admin_decide_refund_request(uuid, text, text) to authenticated, service_role;
drop trigger if exists refunds_processing_policy on public.refunds;
drop function if exists public.service_complete_refund(uuid, text);
alter function public.service_complete_refund_pre272(uuid, text) rename to service_complete_refund;
revoke all on function public.service_complete_refund(uuid, text) from public, anon, authenticated;
grant execute on function public.service_complete_refund(uuid, text) to service_role;
do $do$ begin
  execute replace(pg_get_functiondef('public.service_complete_refund(uuid, text)'::regprocedure), $q$ and covers = 'price';$q$, $q$;$q$);
end $do$;
do $do$ begin
  execute replace(pg_get_functiondef('public.booking_refund_amount(public.payments, text, integer)'::regprocedure), $q$ r.covers = 'price' and$q$, $q$$q$);
end $do$;
drop function if exists public.refunds_apply_processing_policy();
drop function if exists public.add_processing_fee_refund(uuid, integer, text, uuid);
drop function if exists public.processing_refund_reason(text);
drop function if exists public.processing_refund_sentence(jsonb);
drop function if exists public.admin_record_provider_fee_returned(uuid, text);
drop function if exists public.admin_record_chargeback(uuid, integer, integer, text, text);
drop function if exists public.admin_payment_margin_report(timestamptz, timestamptz);
drop function if exists public.payment_margin_daily_notice();
drop function if exists public.payment_margin_rows(timestamptz, timestamptz);
-- The refunds.covers column stays: rows made by it must not count against a price.
