-- Push registrations are per browser and can be seen and removed by their owner.
--   * Stored: web origin host, a browser-and-system label (no versions, no IP) and a random per-browser id.
--   * One registration per person and browser id: saving again replaces the old one.
--   * The list a person reads holds no endpoint and no key. 404/410 rows are already removed by send-push; rows with no
--     successful push for 60 days are removed daily.
-- Down: supabase/rollbacks/20261211000210_push_devices.down.sql

alter table public.push_subscriptions add column if not exists origin_host text;
alter table public.push_subscriptions add column if not exists device_id text;
-- Older rows hold a user-agent string in device_label, with versions. It is cleared.
update public.push_subscriptions set device_label = null where device_label is not null and device_label !~ '^(Chrome|Edge|Firefox|Safari|Samsung Internet|Opera|Browser) on (Android|iPhone|iPad|Windows|macOS|Linux|ChromeOS|device)$';
create unique index if not exists push_subscriptions_user_device_uidx
  on public.push_subscriptions (user_id, device_id) where device_id is not null;

drop function if exists public.save_push_subscription(text, jsonb, text);
create or replace function public.save_push_subscription(
  p_endpoint text,
  p_keys jsonb,
  p_device_label text default null,
  p_origin_host text default null,
  p_device_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid text := auth.uid()::text;
  v_endpoint text := btrim(coalesce(p_endpoint, ''));
  v_label text := case when p_device_label ~ '^(Chrome|Edge|Firefox|Safari|Samsung Internet|Opera|Browser) on (Android|iPhone|iPad|Windows|macOS|Linux|ChromeOS|device)$' then p_device_label end;
  v_origin text := case when lower(p_origin_host) ~ '^[a-z0-9.-]{1,100}(:[0-9]{1,5})?$' then lower(p_origin_host) end;
  v_device text := case when p_device_id ~* '^[0-9a-f-]{36}$' then lower(p_device_id) end;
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
  -- The same browser saved before: the new registration replaces it.
  delete from public.push_subscriptions where user_id = v_uid and device_id = v_device and endpoint <> v_endpoint;

  insert into public.push_subscriptions (user_id, endpoint, keys, device_label, origin_host, device_id, failed_count)
  values (v_uid, v_endpoint, jsonb_build_object('p256dh', p_keys->>'p256dh', 'auth', p_keys->>'auth'),
          v_label, v_origin, v_device, 0)
  on conflict (endpoint) do update
     set user_id = excluded.user_id,
         keys = excluded.keys,
         device_label = excluded.device_label,
         origin_host = excluded.origin_host,
         device_id = excluded.device_id,
         failed_count = 0;

  -- Only a yes/no: nothing about the other account is returned.
  return jsonb_build_object('ok', true, 'moved', v_moved);
end;
$$;
revoke all on function public.save_push_subscription(text, jsonb, text, text, text) from public, anon, authenticated;
grant execute on function public.save_push_subscription(text, jsonb, text, text, text) to authenticated, service_role;

create or replace function public.list_my_push_devices(p_device_id text default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'label', s.device_label, 'origin', s.origin_host, 'created_at', s.created_at,
           'last_success_at', s.last_success_at, 'this_device', coalesce(s.device_id = lower(p_device_id), false)
         ) order by s.created_at desc), '[]'::jsonb)
    from public.push_subscriptions s
   where s.user_id = auth.uid()::text;
$$;
revoke all on function public.list_my_push_devices(text) from public, anon, authenticated;
grant execute on function public.list_my_push_devices(text) to authenticated, service_role;

create or replace function public.remove_my_push_device(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  delete from public.push_subscriptions where id = p_id and user_id = auth.uid()::text;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'removed', v_n);
end;
$$;
revoke all on function public.remove_my_push_device(uuid) from public, anon, authenticated;
grant execute on function public.remove_my_push_device(uuid) to authenticated, service_role;

create or replace function public.remove_my_other_push_devices(p_device_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  -- Without a row for this browser, "all other" would mean all of them.
  if not exists (select 1 from public.push_subscriptions where user_id = auth.uid()::text and device_id = lower(p_device_id)) then
    return jsonb_build_object('ok', false, 'reason', 'unknown_device', 'removed', 0);
  end if;
  delete from public.push_subscriptions where user_id = auth.uid()::text and device_id is distinct from lower(p_device_id);
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'removed', v_n);
end;
$$;
revoke all on function public.remove_my_other_push_devices(text) from public, anon, authenticated;
grant execute on function public.remove_my_other_push_devices(text) to authenticated, service_role;

create or replace function public.purge_stale_push_subscriptions()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  delete from public.push_subscriptions
   where coalesce(last_success_at, created_at) < now() - interval '60 days';
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.purge_stale_push_subscriptions() from public, anon, authenticated;
grant execute on function public.purge_stale_push_subscriptions() to service_role;

do $jobs$
begin
  perform cron.unschedule(jobname) from cron.job where jobname = 'purge-stale-push-subscriptions';
  perform cron.schedule('purge-stale-push-subscriptions', '17 3 * * *', 'select public.purge_stale_push_subscriptions();');
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end;
$jobs$;

notify pgrst, 'reload schema';
