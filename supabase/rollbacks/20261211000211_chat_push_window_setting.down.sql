-- Rollback of 20261211000211_chat_push_window_setting: the claim function of migration 200, then the setting.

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
             (x.status = 'sent' and x.updated_at > timezone('utc', now()) - make_interval(mins => m.throttle_minutes))
             or (x.status = 'queued' and (x.created_at, x.id::text) < (m.created_at, m.id::text)
                 and x.created_at > timezone('utc', now()) - interval '12 hours')
           ))
    ) order by m.created_at), '[]'::jsonb)
    into v_rows
    from marked m;
  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

drop function if exists public.set_chat_push_throttle_seconds(integer);
delete from public.app_settings where key = 'chat_push_throttle_seconds';

notify pgrst, 'reload schema';
