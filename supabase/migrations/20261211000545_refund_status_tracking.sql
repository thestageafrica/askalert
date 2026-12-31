-- A refund that Flutterwave has finished shows Done in Admin, and a failed check says why.
-- STATUS ONLY: no amount, fee, refund rule, ledger function, switch or timer changes here.
--   * the last error of a check is kept on the attempt and shown with the time of the check
--   * a refund message with an id we do not know yet finds its attempt by our own reference
--   * in Flutterwave TEST mode a plain "completed" is the last word: no bank pays anything out there, so a "completed-…" status never comes.
--     In live mode a plain "completed" still means "accepted, not paid out yet".
--   * a refund that waits longer than refund_stale_hours (Admin, Payments) is marked
-- Down: supabase/rollbacks/20261211000545_refund_status_tracking.down.sql

alter table public.refund_attempts add column last_error text;

drop function public.service_refund_checked(uuid, boolean);
create function public.service_refund_checked(p_attempt_id uuid, p_not_found boolean, p_error text default null) returns void
language sql security definer set search_path to 'public' as $$
  update public.refund_attempts
     set checked_at = timezone('utc', now()),
         not_found_at = case when p_not_found then timezone('utc', now()) else not_found_at end,
         last_error = left(nullif(btrim(p_error), ''), 200)
   where id = p_attempt_id and state = 'sending';
$$;

create function public.service_refund_attempt_by_reference(p_reference text) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select public.refund_attempt_json(a) from public.refund_attempts a
   where a.id = substring(p_reference from 'askalert-refund-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})')::uuid and a.method = 'provider';
$$;

select public.migration_patch('545', 'public.service_refund_provider_status(uuid,text,text)', array[
  $o$  if public.refund_status_is_paid(p_status) then
    update public.refund_attempts set provider_status = left(lower(p_status), 60), checked_at = timezone('utc', now()) where id = a.id;$o$,
  $n$  if public.refund_status_is_paid(p_status)
     or (lower(coalesce(p_status, '')) = 'completed' and coalesce((select sandbox from public.payment_provider_settings where id = 'default'), false)) then
    update public.refund_attempts set provider_status = left(lower(p_status), 60), checked_at = timezone('utc', now()), last_error = null where id = a.id;$n$,
  $o$provider_status = left(lower(coalesce(p_status, '')), 60), checked_at = timezone('utc', now())
   where id = a.id;$o$,
  $n$provider_status = left(lower(coalesce(p_status, '')), 60), checked_at = timezone('utc', now()), last_error = null
   where id = a.id;$n$]);
select public.migration_patch('545', 'public.admin_refund_queue()', array[
  $o$a.provider_status, a.checked_at,$o$, $n$a.provider_status, a.checked_at, a.last_error,
           min(r.created_at) < timezone('utc', now()) - make_interval(hours => public.usage_setting('refund_stale_hours', 24)) as stale,$n$,
  $o$'check_after_minutes', s.check_after_minutes,$o$, $n$'check_after_minutes', s.check_after_minutes, 'stale_hours', public.usage_setting('refund_stale_hours', 24),$n$]);

revoke all on function public.service_refund_checked(uuid, boolean, text) from public, anon, authenticated;
revoke all on function public.service_refund_attempt_by_reference(text) from public, anon, authenticated;
grant execute on function public.service_refund_checked(uuid, boolean, text) to service_role;
grant execute on function public.service_refund_attempt_by_reference(text) to service_role;

notify pgrst, 'reload schema';
