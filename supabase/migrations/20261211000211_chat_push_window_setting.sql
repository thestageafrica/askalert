-- The chat push window is in seconds (default 30), set by a super admin, between 10 and 600. Still per recipient and
-- conversation, measured from the last push sent. Down: supabase/rollbacks/20261211000211_chat_push_window_setting.down.sql

insert into public.app_settings (key, value) values ('chat_push_throttle_seconds', '30'::jsonb) on conflict (key) do nothing;

create or replace function public.set_chat_push_throttle_seconds(p_seconds integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old jsonb;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_seconds is null or p_seconds < 10 or p_seconds > 600 then
    raise exception 'invalid_value' using errcode = '22023';
  end if;
  select value into v_old from public.app_settings where key = 'chat_push_throttle_seconds';
  if v_old = to_jsonb(p_seconds) then
    return;
  end if;
  insert into public.app_settings (key, value) values ('chat_push_throttle_seconds', to_jsonb(p_seconds))
  on conflict (key) do update set value = excluded.value;
  perform public.admin_write_audit('chat_push_throttle_changed', 'app_settings', 'chat_push_throttle_seconds',
    jsonb_build_object('old', v_old, 'new', p_seconds));
end;
$$;
revoke all on function public.set_chat_push_throttle_seconds(integer) from public, anon, authenticated;
grant execute on function public.set_chat_push_throttle_seconds(integer) to authenticated, service_role;

create or replace function public.claim_push_event_deliveries(p_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  with picked as (
    select d.id
      from public.push_event_deliveries d
     where d.status = 'queued'
       and (d.not_before is null or d.not_before <= timezone('utc', now())
            -- The admin switched quiet hours for push off: a row held for them is due a minute after it was held.
            or (d.reason = 'quiet_hours' and d.updated_at <= timezone('utc', now()) - interval '60 seconds'
                and exists (select 1 from public.app_settings s where s.key = 'quiet_hours_push' and s.value = 'false'::jsonb)))
       and (d.claimed_at is null or d.claimed_at < timezone('utc', now()) - interval '5 minutes')
     order by d.created_at asc
     limit greatest(1, least(coalesce(p_limit, 20), 50))
     for update skip locked
  ),
  marked as (
    update public.push_event_deliveries d
       set claimed_at = timezone('utc', now()),
           attempt_count = d.attempt_count + 1,
           updated_at = timezone('utc', now())
      from picked
     where d.id = picked.id
     returning d.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', m.id,
      'user_id', m.user_id,
      'mode', m.mode,
      'event_key', m.event_key,
      'notification_id', m.notification_id,
      'attempt_count', m.attempt_count,
      'created_at', m.created_at,
      'quiet_hours', public.notification_person_quiet_hours(m.user_id),
      -- One push per person, event key and conversation in its window. The window runs from the last push actually SENT;
      -- skipped rows never renew it. An earlier row still waiting (held for quiet hours, or retrying) covers this one.
      'throttled', m.throttle_minutes > 0 and exists (
        select 1 from public.push_event_deliveries x
         where x.user_id = m.user_id and x.event_key = m.event_key and x.id <> m.id
           and x.scope_id is not distinct from m.scope_id
           and (
             (x.status = 'sent' and x.updated_at > timezone('utc', now()) - case
               -- Chat pushes: the admin's window in seconds. Everything else keeps its minutes.
               when m.event_key in ('buyer_vendor_message', 'vendor_message') then make_interval(secs => coalesce(
                 (select (s.value #>> '{}')::integer from public.app_settings s
                   where s.key = 'chat_push_throttle_seconds' and jsonb_typeof(s.value) = 'number'), 30))
               else make_interval(mins => m.throttle_minutes) end)
             or (x.status = 'queued' and (x.created_at, x.id::text) < (m.created_at, m.id::text)
                 and x.created_at > timezone('utc', now()) - interval '12 hours')
           ))
    ) order by m.created_at), '[]'::jsonb)
    into v_rows
    from marked m;
  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

notify pgrst, 'reload schema';
