-- Rollback of 20261211000210_push_devices. Device labels cleared by the migration cannot be restored.

do $jobs$
begin
  perform cron.unschedule(jobname) from cron.job where jobname = 'purge-stale-push-subscriptions';
exception when others then
  raise notice 'pg_cron unschedule skipped: %', sqlerrm;
end;
$jobs$;

drop function if exists public.purge_stale_push_subscriptions();
drop function if exists public.remove_my_other_push_devices(text);
drop function if exists public.remove_my_push_device(uuid);
drop function if exists public.list_my_push_devices(text);
drop function if exists public.save_push_subscription(text, jsonb, text, text, text);

create or replace function public.save_push_subscription(
  p_endpoint text,
  p_keys jsonb,
  p_device_label text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid text := auth.uid()::text;
  v_endpoint text := btrim(coalesce(p_endpoint, ''));
  v_moved boolean := false;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if length(v_endpoint) < 20 or length(v_endpoint) > 2048 or v_endpoint !~ '^https://' then
    raise exception 'invalid_endpoint' using errcode = '22023';
  end if;
  if jsonb_typeof(p_keys) is distinct from 'object'
     or coalesce(p_keys->>'p256dh', '') = '' or coalesce(p_keys->>'auth', '') = '' then
    raise exception 'invalid_keys' using errcode = '22023';
  end if;

  -- The browser now belongs to the caller.
  delete from public.push_subscriptions where endpoint = v_endpoint and user_id <> v_uid;
  v_moved := found;

  insert into public.push_subscriptions (user_id, endpoint, keys, device_label, failed_count)
  values (v_uid, v_endpoint, jsonb_build_object('p256dh', p_keys->>'p256dh', 'auth', p_keys->>'auth'),
          left(p_device_label, 120), 0)
  on conflict (endpoint) do update
     set user_id = excluded.user_id,
         keys = excluded.keys,
         device_label = excluded.device_label,
         failed_count = 0;

  -- Only a yes/no: nothing about the other account is returned.
  return jsonb_build_object('ok', true, 'moved', v_moved);
end;
$$;
revoke all on function public.save_push_subscription(text, jsonb, text) from public, anon, authenticated;
grant execute on function public.save_push_subscription(text, jsonb, text) to authenticated, service_role;

drop index if exists public.push_subscriptions_user_device_uidx;
alter table public.push_subscriptions drop column if exists device_id;
alter table public.push_subscriptions drop column if exists origin_host;

notify pgrst, 'reload schema';
