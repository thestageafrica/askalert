-- Rollback of migration 288: the earlier functions return under their names. The default method setting is lost
-- and new payouts again become transfers whenever transfers are allowed. Check any payout with transfer_unsure
-- true against the provider before rolling back: the earlier rule may allow it to be paid by hand.

drop function if exists public.admin_get_payout_method();
drop function if exists public.admin_set_payout_method(text, text);
drop function if exists public.admin_payout_route_counts();

drop function if exists public.admin_release_payout(uuid, text, text);
alter function public.admin_release_payout_pre288(uuid, text) rename to admin_release_payout;
grant execute on function public.admin_release_payout(uuid, text) to authenticated, service_role;

drop function if exists public.release_due_payouts();
alter function public.release_due_payouts_pre288() rename to release_due_payouts;
grant execute on function public.release_due_payouts() to service_role;

drop function if exists public.service_payout_transfer_result(uuid, text, text, text);
alter function public.service_payout_transfer_result_pre288(uuid, text, text, text) rename to service_payout_transfer_result;

drop function if exists public.service_payout_transfer_event(text, text, text);
alter function public.service_payout_transfer_event_pre288(text, text, text) rename to service_payout_transfer_event;

drop function if exists public.admin_list_release_queue(text);
alter function public.admin_list_release_queue_pre288(text) rename to admin_list_release_queue;
grant execute on function public.admin_list_release_queue(text) to authenticated, service_role;

do $do$
declare
  v_def text;
begin
  v_def := pg_get_functiondef('public.payouts_choose_method()'::regprocedure);
  execute replace(v_def, 'public.payout_default_route() = ''transfer''', 'public.payout_transfers_allowed()');
  v_def := pg_get_functiondef('public.admin_mark_payout_paid_manually(uuid, text, text, integer, text)'::regprocedure);
  execute replace(v_def, 'set method = ''direct_split'', manual_paid_by = auth.uid(),', 'set manual_paid_by = auth.uid(),');
end $do$;

create or replace function public.payout_transfer_maybe_sent(p public.payouts)
returns boolean
language sql stable set search_path = public
as $$
  select p.provider_transfer_id is not null or p.attempts > p.definite_failures
      or coalesce(p.lease_until > timezone('utc', now()), false);
$$;

drop function if exists public.payout_default_route();
drop function if exists public.payout_transfer_missing();
drop trigger if exists payouts_mark_unsure on public.payouts;
drop function if exists public.payouts_mark_unsure();
alter table public.payouts drop column if exists transfer_unsure;
alter table public.booking_policy_settings drop column if exists default_payout_method;
