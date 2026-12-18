-- Push subscriptions: an endpoint identifies one browser, so it belongs to whoever signed in last.
--
-- Why "Turn on notifications" failed with 42501: the table has row level security and grants to `authenticated`, but the
-- only policies were service_role and an anon demo user. A signed-in buyer had no policy at all, so every insert from the
-- browser was refused, whoever else had used the browser before.
--
-- Now:
--   * a signed-in user can read only their own rows, and can no longer insert, update or delete directly;
--   * save_push_subscription(endpoint, keys, label) saves the endpoint for the caller. If another account had the same
--     endpoint (same browser, other sign-in), that row moves to the caller: it is deleted and re-created for them. It
--     never returns or touches anything of another user's other endpoints;
--   * remove_push_subscription(endpoint) deletes the caller's own row for that endpoint (used on sign-out);
--   * one row per endpoint.
-- Rollback: supabase/rollbacks/20261211000103_push_subscription_owner.down.sql

-- One row per endpoint: keep the newest if an endpoint was saved twice under different accounts.
delete from public.push_subscriptions p
 using public.push_subscriptions q
 where p.endpoint = q.endpoint
   and (p.created_at, p.id) < (q.created_at, q.id);

create unique index if not exists push_subscriptions_endpoint_key
  on public.push_subscriptions (endpoint);

drop policy if exists push_subscriptions_own_select on public.push_subscriptions;
create policy push_subscriptions_own_select on public.push_subscriptions
  for select to authenticated
  using (user_id = auth.uid()::text);

revoke insert, update, delete on table public.push_subscriptions from authenticated;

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

create or replace function public.remove_push_subscription(p_endpoint text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid text := auth.uid()::text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  delete from public.push_subscriptions where endpoint = btrim(coalesce(p_endpoint, '')) and user_id = v_uid;
  return found;
end;
$$;

revoke all on function public.save_push_subscription(text, jsonb, text) from public, anon;
revoke all on function public.remove_push_subscription(text) from public, anon;
grant execute on function public.save_push_subscription(text, jsonb, text) to authenticated, service_role;
grant execute on function public.remove_push_subscription(text) to authenticated, service_role;
