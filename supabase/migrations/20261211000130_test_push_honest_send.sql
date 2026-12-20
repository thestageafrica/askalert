-- The "Send a test" push button told the person "sent" without sending anything.
--
-- Why: notification_send_test (migration 110) wrote the in-app notice, then tried to call send-push from inside the database
-- with pg_net, using the database settings app.supabase_url and app.cron_secret. Those settings are not set on the hosted
-- project (real notices reach send-push from the process-jobs Edge Function, which reads the secrets from its own
-- environment), the call sat inside "exception when others then null", and the function returned {ok:true} regardless.
-- So: a notice, no delivery, and a green message.
--
-- Now the send happens in the Edge Function send-test-push, which waits for send-push's real answer. The database part is
-- notification_test_push_begin(user, mode), service role only. It decides, in this order, and writes nothing unless it says ok:
--   1. push is switched off for this mode          -> {ok:false, reason:'push_off'}        (quiet hours are NOT checked: the
--      person asked for this test, so it is sent at any hour)
--   2. the person has no push subscription at all   -> {ok:false, reason:'no_subscription'}
--   3. one test in the last 30 seconds              -> {ok:false, reason:'too_soon', retry_after_seconds}
--   4. ten tests in the last hour                   -> {ok:false, reason:'hourly_limit', retry_after_seconds}
--   5. otherwise it records the attempt, writes the in-app notice (event push_test) and returns
--      {ok:true, notification_id, subscription_count}.
-- The attempt log (notification_test_pushes) holds a user id and a time, nothing else, and is trimmed to one day.
-- notification_send_test is no longer callable from the browser (it cannot report the truth).
-- Subscriptions: one row per endpoint is already enforced by push_subscriptions_endpoint_key (migration 103).
-- Down: supabase/rollbacks/20261211000130_test_push_honest_send.down.sql

create table if not exists public.notification_test_pushes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  created_at timestamptz not null default timezone('utc', clock_timestamp())
);
create index if not exists notification_test_pushes_user_created_idx
  on public.notification_test_pushes (user_id, created_at desc);
alter table public.notification_test_pushes enable row level security;
drop policy if exists notification_test_pushes_service_all on public.notification_test_pushes;
create policy notification_test_pushes_service_all on public.notification_test_pushes
  for all to service_role using (true) with check (true);
revoke all on table public.notification_test_pushes from public, anon, authenticated;
grant select, insert, update, delete on table public.notification_test_pushes to service_role;

create or replace function public.notification_test_push_begin(p_user_id uuid, p_mode text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := timezone('utc', clock_timestamp());
  v_push boolean;
  v_subs integer;
  v_last timestamptz;
  v_recent integer;
  v_oldest timestamptz;
  v_id uuid;
begin
  if p_user_id is null then
    raise exception 'invalid_user' using errcode = '22023';
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'invalid_mode' using errcode = '22023';
  end if;
  -- Two taps at once must not both pass the limit.
  perform pg_advisory_xact_lock(hashtextextended('push_test:' || p_user_id::text, 0));

  select push_on into v_push from public.notification_channel_prefs where user_id = p_user_id and mode = p_mode;
  if coalesce(v_push, true) = false then
    return jsonb_build_object('ok', false, 'reason', 'push_off');
  end if;

  select count(*) into v_subs from public.push_subscriptions where user_id = p_user_id::text;
  if v_subs = 0 then
    return jsonb_build_object('ok', false, 'reason', 'no_subscription');
  end if;

  select max(created_at) into v_last from public.notification_test_pushes
   where user_id = p_user_id and created_at > v_now - interval '30 seconds';
  if v_last is not null then
    return jsonb_build_object('ok', false, 'reason', 'too_soon',
      'retry_after_seconds', greatest(1, ceil(extract(epoch from (v_last + interval '30 seconds' - v_now)))::integer));
  end if;

  select count(*), min(created_at) into v_recent, v_oldest from public.notification_test_pushes
   where user_id = p_user_id and created_at > v_now - interval '1 hour';
  if v_recent >= 10 then
    return jsonb_build_object('ok', false, 'reason', 'hourly_limit',
      'retry_after_seconds', greatest(1, ceil(extract(epoch from (v_oldest + interval '1 hour' - v_now)))::integer));
  end if;

  delete from public.notification_test_pushes where user_id = p_user_id and created_at < v_now - interval '1 day';
  insert into public.notification_test_pushes (user_id, created_at) values (p_user_id, v_now);

  insert into public.notifications (user_id, event_type, title, body, url, mode)
  values (p_user_id::text, 'push_test', 'Test notification', 'Push notifications are working on this device.',
          case when p_mode = 'vendor' then '/vendor/notifications/' else '/app/notifications/' end, p_mode)
  returning id into v_id;

  return jsonb_build_object('ok', true, 'notification_id', v_id, 'subscription_count', v_subs);
end;
$$;
revoke all on function public.notification_test_push_begin(uuid, text) from public, anon, authenticated;
grant execute on function public.notification_test_push_begin(uuid, text) to service_role;

-- The old function reported success it never checked. Not callable from the browser any more.
revoke execute on function public.notification_send_test(text) from public, anon, authenticated;
