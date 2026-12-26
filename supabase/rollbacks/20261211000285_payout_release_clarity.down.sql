-- Rollback of migration 285: the earlier functions return under their names. A payout paid by hand stays paid
-- (its ledger lines are the automatic ones); its reference remains in audit_log.

drop function if exists public.admin_list_release_queue(text);
alter function public.admin_list_release_queue_pre285(text) rename to admin_list_release_queue;
revoke all on function public.admin_list_release_queue(text) from public, anon, authenticated;
grant execute on function public.admin_list_release_queue(text) to authenticated, service_role;

drop function if exists public.admin_release_payout(uuid, text);
alter function public.admin_release_payout_pre285(uuid, text) rename to admin_release_payout;
revoke all on function public.admin_release_payout(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_release_payout(uuid, text) to authenticated, service_role;

drop function if exists public.service_payout_transfer_result(uuid, text, text, text);
alter function public.service_payout_transfer_result_pre285(uuid, text, text, text) rename to service_payout_transfer_result;
revoke all on function public.service_payout_transfer_result(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.service_payout_transfer_result(uuid, text, text, text) to service_role;

drop function if exists public.service_payout_transfer_event(text, text, text);
alter function public.service_payout_transfer_event_pre285(text, text, text) rename to service_payout_transfer_event;
revoke all on function public.service_payout_transfer_event(text, text, text) from public, anon, authenticated;
grant execute on function public.service_payout_transfer_event(text, text, text) to service_role;

drop function if exists public.vendor_list_earnings();
alter function public.vendor_list_earnings_pre285() rename to vendor_list_earnings;
revoke all on function public.vendor_list_earnings() from public, anon, authenticated;
grant execute on function public.vendor_list_earnings() to authenticated, service_role;

do $do$
declare
  v_def text := pg_get_functiondef('public.release_due_payouts()'::regprocedure);
begin
  execute replace(v_def, ' and failure_reason is null and (method is distinct from ''transfer'' or public.payout_transfers_allowed())', '');
end $do$;

drop function if exists public.admin_mark_payout_paid_manually(uuid, text, text);
drop function if exists public.service_payout_status_due(integer);
drop function if exists public.admin_request_payout_status_check(uuid);
drop function if exists public.admin_set_payout_status_check_minutes(integer);
drop function if exists public.payout_transfer_maybe_sent(public.payouts);

update public.notification_templates
   set title_tmpl = 'Your payout is on its way', body_tmpl = 'Your payout of {{amount}} is being sent to your bank account.'
 where event_key = 'payout.processing';

alter table public.booking_policy_settings drop column if exists payout_status_check_minutes;
alter table public.payouts
  drop column if exists manual_paid_by, drop column if exists manual_reference, drop column if exists manual_reason,
  drop column if exists status_checked_at, drop column if exists status_check_requested_at, drop column if exists returned_at;
