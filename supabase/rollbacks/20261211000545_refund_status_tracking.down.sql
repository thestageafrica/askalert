-- Undoes 20261211000545_refund_status_tracking.sql.

select public.migration_patch('545', 'public.admin_refund_queue()', array[
  $o$'check_after_minutes', s.check_after_minutes, 'stale_hours', public.usage_setting('refund_stale_hours', 24),$o$, $n$'check_after_minutes', s.check_after_minutes,$n$,
  $o$a.provider_status, a.checked_at, a.last_error,
           min(r.created_at) < timezone('utc', now()) - make_interval(hours => public.usage_setting('refund_stale_hours', 24)) as stale,$o$, $n$a.provider_status, a.checked_at,$n$]);
select public.migration_patch('545', 'public.service_refund_provider_status(uuid,text,text)', array[
  $o$provider_status = left(lower(coalesce(p_status, '')), 60), checked_at = timezone('utc', now()), last_error = null
   where id = a.id;$o$, $n$provider_status = left(lower(coalesce(p_status, '')), 60), checked_at = timezone('utc', now())
   where id = a.id;$n$,
  $o$  if public.refund_status_is_paid(p_status)
     or (lower(coalesce(p_status, '')) = 'completed' and coalesce((select sandbox from public.payment_provider_settings where id = 'default'), false)) then
    update public.refund_attempts set provider_status = left(lower(p_status), 60), checked_at = timezone('utc', now()), last_error = null where id = a.id;$o$, $n$  if public.refund_status_is_paid(p_status) then
    update public.refund_attempts set provider_status = left(lower(p_status), 60), checked_at = timezone('utc', now()) where id = a.id;$n$]);
drop function public.service_refund_checked(uuid, boolean, text);
create function public.service_refund_checked(p_attempt_id uuid, p_not_found boolean) returns void
language sql security definer set search_path to 'public' as $$
  update public.refund_attempts
     set checked_at = timezone('utc', now()),
         not_found_at = case when p_not_found then timezone('utc', now()) else not_found_at end
   where id = p_attempt_id and state = 'sending';
$$;
revoke all on function public.service_refund_checked(uuid, boolean) from public, anon, authenticated;
grant execute on function public.service_refund_checked(uuid, boolean) to service_role;
alter table public.refund_attempts drop column last_error;
drop function if exists public.service_refund_attempt_by_reference(text);
drop function if exists public.service_refund_checked(uuid, boolean, text);
notify pgrst, 'reload schema';
