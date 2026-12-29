-- WhatsApp messages that fall in quiet hours wait for the morning instead of being dropped, and Admin sees how many messages did
-- not reach a person, by reason.
--   * A booking or chat message in quiet hours is queued with not_before at the end of those hours and "quietHeld" in its payload.
--   * One that is still waiting after whatsapp_held_max_hours is skipped with quiet_hours_too_old.
--   * Payment and safety notices are never held (the sender decides that, as before).
--   * no_template is an outcome, not a fault of the sender, so the health areas do not turn red for it.
-- Down: supabase/rollbacks/20261211000434_whatsapp_quiet_hold_and_undelivered.down.sql

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label) values
  ('whatsapp_held_max_hours', 12, 1, 72, 'chat', 'hours', 'A WhatsApp message kept for the morning is dropped after this long')
on conflict (key) do nothing;

-- The next time the clock in Lagos shows the end hour.
create function public.whatsapp_quiet_end(p_end_hour integer, p_now timestamptz default now())
returns timestamptz language sql immutable set search_path = public as $$
  select case when e > p_now then e else e + interval '1 day' end
    from (select (date_trunc('day', p_now at time zone 'Africa/Lagos') + make_interval(hours => p_end_hour)) at time zone 'Africa/Lagos' as e) x;
$$;
revoke all on function public.whatsapp_quiet_end(integer, timestamptz) from public, anon, authenticated;

create function pg_temp.patch(p_sig text, p_pairs text[]) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(p_sig::regprocedure), chr(13), ''); i integer;
begin
  for i in 1 .. array_length(p_pairs, 1) loop
    if position(p_pairs[i][1] in d) = 0 then raise exception 'patch_target_missing % %', p_sig, i; end if;
    d := replace(d, p_pairs[i][1], p_pairs[i][2]);
  end loop;
  execute d;
end;
$$;

-- Chat messages.
select pg_temp.patch('public.conversation_notify_relay_pre41(uuid,uuid,text,text,boolean)', array[
  [$a$  v_hour integer;
$a$, $b$  v_hour integer;
  v_hold timestamptz;
$b$],
  -- The hour was read two hours early (the clock was moved to UTC and then back again): 21:00 to 07:00 held from 23:00 to 09:00.
  [$a$extract(hour from timezone('Africa/Lagos', timezone('utc', now())))$a$, $b$extract(hour from now() at time zone 'Africa/Lagos')$b$],
  [$a$        v_quiet := v_hour >= v_qh_start and v_hour < v_qh_end;
      end if;$a$, $b$        v_quiet := v_hour >= v_qh_start and v_hour < v_qh_end;
      end if;
      -- The admin switch: with WhatsApp quiet hours off, nobody is held.
      v_quiet := v_quiet and coalesce((select (s.value #>> '{}')::boolean from public.app_settings s
                                        where s.key = 'quiet_hours_whatsapp' and jsonb_typeof(s.value) = 'boolean'), true);
      if v_quiet then v_hold := public.whatsapp_quiet_end(v_qh_end); end if;$b$],
  [$a$  if v_wa_identity is not null and not v_quiet then$a$, $b$  if v_wa_identity is not null then$b$],
  [$a$timezone('utc', now()) - interval '23 hours 55 minutes'$a$, $b$timezone('utc', coalesce(v_hold, now())) - interval '23 hours 55 minutes'$b$],
  [$a$        insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)$a$,
   $b$        insert into public.whatsapp_outbox (identity_id, idempotency_key, not_before, payload, status)$b$],
  [$a$          v_key,
          jsonb_build_object($a$, $b$          v_key,
          timezone('utc', v_hold),
          jsonb_build_object($b$],
  [$a$ || case when v_window_only then '{"serviceWindowOnly": true}'::jsonb else '{}'::jsonb end,$a$,
   $b$ || case when v_window_only then '{"serviceWindowOnly": true}'::jsonb else '{}'::jsonb end
            || case when v_hold is not null then '{"quietHeld": true}'::jsonb else '{}'::jsonb end,$b$],
  [$a$case when v_wa_ok then 'queued' else$a$, $b$case when v_wa_ok and v_hold is not null then 'held_quiet_hours' when v_wa_ok then 'queued' else$b$],
  [$a$        v_wa_reason := 'template';$a$, $b$        v_wa_reason := 'template';
        update public.whatsapp_outbox set not_before = timezone('utc', v_hold), payload = payload || '{"quietHeld": true}'::jsonb
         where v_hold is not null and idempotency_key = 'relay:media-template:' || substr(v_key, 13) and status = 'queued';$b$],
  [$a$  elsif v_quiet then
    v_wa_reason := 'quiet_hours';
$a$, '']
]);

-- The writer is told their message is in the app chat when WhatsApp keeps it for the morning.
select pg_temp.patch('public.whatsapp_relay_inbound(uuid,text,text,uuid)', array[
  [$a$    when coalesce((v_sent->'notify'->'whatsapp'->>'ok')::boolean, false) then 'whatsapp'$a$,
   $b$    when v_sent->'notify'->'whatsapp'->>'reason' = 'held_quiet_hours' then 'app'
    when coalesce((v_sent->'notify'->'whatsapp'->>'ok')::boolean, false) then 'whatsapp'$b$]
]);

-- The sender's claim drops what waited too long, and tells the writer of a chat message that it is in the app.
select pg_temp.patch('public.claim_whatsapp_outbox(integer,integer,text)', array[
  [$a$begin
  return query$a$, $b$declare
  v_old record;
begin
  for v_old in
    update public.whatsapp_outbox o set status = 'skipped', error_code = 'quiet_hours_too_old', updated_at = timezone('utc', now())
     where o.id in (select h.id from public.whatsapp_outbox h
                     where h.status = 'queued' and h.payload ? 'quietHeld'
                       and h.created_at < timezone('utc', now()) - make_interval(hours => public.usage_setting('whatsapp_held_max_hours', 12))
                     limit 100 for update skip locked)
    returning o.idempotency_key as k
  loop
    if v_old.k ~ '^relay:[0-9a-f-]{36}$' then perform public.whatsapp_relay_skipped_notice(v_old.k, 'quiet_hours_too_old'); end if;
  end loop;
  return query$b$]
]);

-- no_template is counted on its own, below.
select pg_temp.patch('public.health_rows()', array[
  [$a$select count(*) filter (where status = 'failed'), count(*) filter (where status in ('sent', 'failed')), max(updated_at) filter (where status = 'sent')
    into n_a, n_b, v_good from public.whatsapp_outbox where updated_at > v_day;$a$,
   $b$select count(*) filter (where status = 'failed'), count(*) filter (where status in ('sent', 'failed')), max(updated_at) filter (where status = 'sent')
    into n_a, n_b, v_good from public.whatsapp_outbox where updated_at > v_day and error_code is distinct from 'no_template';$b$]
]);
select pg_temp.patch('public.admin_loop_health()', array[
  [$a$   where status = 'failed'
     and updated_at > timezone('utc', now()) - interval '24 hours';
  select count(*)::int into v_outbox_sending$a$, $b$   where status = 'failed' and error_code is distinct from 'no_template'
     and updated_at > timezone('utc', now()) - interval '24 hours';
  select count(*)::int into v_outbox_sending$b$]
]);

-- How many WhatsApp messages did not reach a person, by reason. Counts only: no person, number or text.
create function public.admin_whatsapp_undelivered(p_days integer default 7)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'waiting', (select count(*) from public.whatsapp_outbox where status = 'queued' and payload ? 'quietHeld'),
    'reasons', (select coalesce(jsonb_agg(jsonb_build_object('reason', reason, 'count', n) order by n desc, reason), '[]'::jsonb) from (
      select reason, count(*) as n from (
        select case
          when status = 'shadow' then 'shadow_mode'
          when error_code in ('no_template', 'skipped_no_template') then 'no_template'
          when error_code in ('window_closed_service_only', '131047') then 'window_closed'
          when error_code in ('not_allowlisted', 'opted_out', 'quiet_hours_too_old', 'chat_blocked') then error_code
          when error_code in ('blocked', 'unreachable', 'number_removed', '131026') then 'number_unavailable'
          when error_code ~* 'allowance|entitlement|plan|credit|budget|limit' then 'allowance_used'
          when status = 'failed' then 'send_failed'
          else 'other' end as reason
          from public.whatsapp_outbox
         where status in ('failed', 'skipped', 'shadow')
           and updated_at > timezone('utc', now()) - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 30))) x
       group by reason) y));
end;
$$;
revoke all on function public.admin_whatsapp_undelivered(integer) from public, anon;
grant execute on function public.admin_whatsapp_undelivered(integer) to authenticated;
