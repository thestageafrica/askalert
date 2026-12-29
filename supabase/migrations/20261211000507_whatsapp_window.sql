-- The WhatsApp window: a person can be written to for 24 hours after their last message to AskAlert. The app shows how long is left and asks
-- them to open it again. All of it is behind the switch window_prompt_enabled, which starts OFF. No message is sent by anything here.
-- Down: supabase/rollbacks/20261211000507_whatsapp_window.down.sql

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('507', p_sig, p_pairs);
$$;

insert into public.feature_switches (key, enabled) values ('window_prompt_enabled', false) on conflict (key) do nothing;
insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label, app_reads) values
  ('window_gap_1_hours', 12, 1, 168, 'window', 'hours', 'Ask again after "Not now" (first times)', false),
  ('window_dismiss_steps', 3, 1, 10, 'window', 'count', '"Not now" taps before the wait gets longer', false),
  ('window_gap_2_days', 3, 1, 30, 'window', 'days', 'Ask again after that many "Not now" taps', false),
  ('window_gap_3_days', 7, 1, 60, 'window', 'days', 'Ask again after every later "Not now"', false),
  ('window_stop_days', 14, 1, 90, 'window', 'days', 'Stop asking this long after the first "Not now"', false),
  ('window_ending_hours', 3, 1, 12, 'window', 'hours', 'Say "ending soon" when less than this is left', false)
on conflict (key) do nothing;

-- A message that Meta delivers late no longer moves the time back.
select pg_temp.patch('public.whatsapp_identity_ensure(text, text, text, timestamptz, text, text, text)', array[
  $a$last_inbound_at = p_inbound_at,$a$, $b$last_inbound_at = greatest(last_inbound_at, p_inbound_at),$b$]);

-- Who can get an answer. The reply mode and the allowlist are secrets of the job runner, so it tells the database: the mode and account ids,
-- never a number. One row. Older than two hours counts as "nobody".
create table public.whatsapp_reply_reach (
  id boolean primary key default true check (id),
  mode text not null check (mode in ('off', 'shadow', 'allowlist', 'live')),
  user_ids uuid[] not null default '{}',
  checked_at timestamptz not null default now()
);
alter table public.whatsapp_reply_reach enable row level security;
create policy whatsapp_reply_reach_service on public.whatsapp_reply_reach for all to service_role using (true) with check (true);
revoke all on public.whatsapp_reply_reach from public, anon, authenticated;
grant all on public.whatsapp_reply_reach to service_role;

create function public.record_whatsapp_reach(p_mode text, p_keys text[])
returns void language plpgsql security definer set search_path = public as $$
declare v_ids uuid[] := '{}';
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'not_authorised' using errcode = '42501'; end if;
  if p_mode is null or p_mode not in ('off', 'shadow', 'allowlist', 'live') then raise exception 'invalid_value' using errcode = '22023'; end if;
  if p_mode = 'allowlist' then
    select coalesce(array_agg(distinct u), '{}') into v_ids from (
      select user_id as u from public.verified_phones where released_at is null and phone_e164 = any (p_keys)
      union select user_id from public.whatsapp_identities where user_id is not null and (phone_e164 = any (p_keys)
        -- An allowlist entry that is a WhatsApp user ID arrives as this key (usernameAccountKey in packages/core).
        or '+999' || lpad((('x' || substr(bsuid_hash, 1, 15))::bit(60)::bigint % 1000000000000)::text, 12, '0') = any (p_keys))) x;
  end if;
  insert into public.whatsapp_reply_reach (id, mode, user_ids, checked_at) values (true, p_mode, v_ids, now())
  on conflict (id) do update set mode = excluded.mode, user_ids = excluded.user_ids, checked_at = excluded.checked_at;
end;
$$;
revoke all on function public.record_whatsapp_reach(text, text[]) from public, anon, authenticated;
grant execute on function public.record_whatsapp_reach(text, text[]) to service_role;

create function public.whatsapp_can_reply_to(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.whatsapp_reply_reach r
                  where r.checked_at > now() - interval '2 hours' and (r.mode = 'live' or r.mode = 'allowlist' and p_user = any (r.user_ids)));
$$;
revoke all on function public.whatsapp_can_reply_to(uuid) from public, anon, authenticated;

-- What a person did with the pull-up. No message text and no number.
create table public.whatsapp_window_taps (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  side text not null check (side in ('buyer', 'vendor')),
  action text not null check (action in ('dismissed', 'opened')),
  created_at timestamptz not null default now()
);
create index whatsapp_window_taps_user_idx on public.whatsapp_window_taps (user_id, side, created_at desc);
create index whatsapp_window_taps_day_idx on public.whatsapp_window_taps (created_at);
alter table public.whatsapp_window_taps enable row level security;
create policy whatsapp_window_taps_service on public.whatsapp_window_taps for all to service_role using (true) with check (true);
revoke all on public.whatsapp_window_taps from public, anon, authenticated;
grant all on public.whatsapp_window_taps to service_role;

-- "Don't remind me", for one side of the app.
create table public.whatsapp_window_mutes (
  user_id uuid not null references auth.users (id) on delete cascade,
  side text not null check (side in ('buyer', 'vendor')),
  created_at timestamptz not null default now(),
  primary key (user_id, side)
);
alter table public.whatsapp_window_mutes enable row level security;
create policy whatsapp_window_mutes_service on public.whatsapp_window_mutes for all to service_role using (true) with check (true);
revoke all on public.whatsapp_window_mutes from public, anon, authenticated;
grant all on public.whatsapp_window_mutes to service_role;

-- The signal an open screen listens to. It holds only the person's own account id and the time of their last message.
create table public.whatsapp_window_signals (
  user_id uuid primary key references auth.users (id) on delete cascade,
  last_message_at timestamptz not null
);
alter table public.whatsapp_window_signals enable row level security;
create policy whatsapp_window_signals_own on public.whatsapp_window_signals for select to authenticated using (user_id = auth.uid());
create policy second_step_required on public.whatsapp_window_signals as restrictive for all to authenticated using (public.second_step_ok()) with check (public.second_step_ok());
revoke all on public.whatsapp_window_signals from public, anon, authenticated;
grant select on public.whatsapp_window_signals to authenticated;
grant all on public.whatsapp_window_signals to service_role;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.whatsapp_window_signals;
  end if;
end;
$$;

create function public.whatsapp_window_signal()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.user_id is not null and new.last_inbound_at is not null and public.feature_on('window_prompt_enabled') then
    insert into public.whatsapp_window_signals as s (user_id, last_message_at) values (new.user_id, new.last_inbound_at)
    on conflict (user_id) do update set last_message_at = greatest(s.last_message_at, excluded.last_message_at);
  end if;
  return null;
-- A person's message is never lost because of this.
exception when others then
  perform public.ops_alert('whatsapp_window_signal', sqlstate);
  return null;
end;
$$;
revoke all on function public.whatsapp_window_signal() from public, anon, authenticated;
create trigger whatsapp_window_signal after insert or update of last_inbound_at, user_id on public.whatsapp_identities for each row execute function public.whatsapp_window_signal();

-- The window of the caller, for one side of the app. Nothing about anyone else.
--   card     'none' (nothing to show), 'line' (a buyer with nothing open), 'full'
--   state    'open', 'ending', 'closed'
--   pull_up  true when the pull-up may open by itself now
create function public.my_whatsapp_window(p_side text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_phone text; i public.whatsapp_identities; v_known boolean; v_closes timestamptz; v_state text; v_reason boolean; v_muted boolean;
  v_n integer; v_first timestamptz; v_last timestamptz; v_gap interval; v_ask boolean := false;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_side is null or p_side not in ('buyer', 'vendor') then raise exception 'invalid_mode' using errcode = '22023'; end if;
  v_muted := exists (select 1 from public.whatsapp_window_mutes where user_id = v_uid and side = p_side);
  if not public.feature_on('window_prompt_enabled') then return jsonb_build_object('enabled', false, 'card', 'none', 'muted', v_muted); end if;

  -- The verified number, and only that number's own row.
  select p.phone_e164 into v_phone from public.verified_phones p where p.user_id = v_uid and p.released_at is null;
  select w.* into i from public.whatsapp_identities w where w.phone_e164 = v_phone and w.user_id = v_uid;
  v_known := i.id is not null;
  if v_phone is null or i.opted_out_at is not null or coalesce(i.blocked, false) or coalesce(i.unreachable, false)
     or not public.whatsapp_can_reply_to(v_uid)
     or not coalesce((select c.whatsapp_on from public.notification_channel_prefs c where c.user_id = v_uid and c.mode = p_side), true) then
    return jsonb_build_object('enabled', true, 'card', 'none', 'muted', v_muted);
  end if;

  if p_side = 'vendor' then
    v_reason := exists (select 1 from public.vendor_profiles v join public.vendor_whatsapp_links l on l.vendor_profile_id = v.id
                         where v.user_id = v_uid and v.status::text = 'approved' and not coalesce(l.alerts_paused, false));
    if not v_reason then return jsonb_build_object('enabled', true, 'card', 'none', 'muted', v_muted); end if;
  else
    v_reason := exists (select 1 from public.requests r where (r.buyer_user_id = v_uid or v_known and r.whatsapp_identity_id = i.id)
                           and r.status::text not in ('cancelled', 'closed', 'expired', 'draft') and r.lifecycle::text not in ('DRAFT', 'COMPLETED', 'CLOSED', 'EXPIRED', 'CANCELLED'))
             or exists (select 1 from public.bookings b where b.buyer_user_id = v_uid and b.current_stage not in ('done', 'cancelled', 'expired'));
  end if;

  v_closes := i.last_inbound_at + interval '24 hours';
  v_state := case when v_closes is null or v_closes <= now() then 'closed'
                  when v_closes <= now() + make_interval(hours => public.usage_setting('window_ending_hours', 3)) then 'ending' else 'open' end;

  if v_state = 'closed' and v_reason and not v_muted then
    -- Only what happened since the window last closed counts: a person who writes again starts afresh.
    select count(*) filter (where t.action = 'dismissed'), min(t.created_at) filter (where t.action = 'dismissed'), max(t.created_at) into v_n, v_first, v_last
      from public.whatsapp_window_taps t where t.user_id = v_uid and t.side = p_side and t.created_at > coalesce(i.last_inbound_at, '-infinity');
    v_gap := case when v_n < public.usage_setting('window_dismiss_steps', 3) then make_interval(hours => public.usage_setting('window_gap_1_hours', 12))
                  when v_n = public.usage_setting('window_dismiss_steps', 3) then make_interval(days => public.usage_setting('window_gap_2_days', 3))
                  else make_interval(days => public.usage_setting('window_gap_3_days', 7)) end;
    v_ask := (v_last is null or v_last + v_gap <= now())
         and (v_first is null or v_first + make_interval(days => public.usage_setting('window_stop_days', 14)) > now());
  end if;

  return jsonb_build_object('enabled', true, 'card', case when v_reason then 'full' else 'line' end, 'state', v_state, 'last_message_at', i.last_inbound_at,
    'closes_at', v_closes, 'server_now', now(), 'ending_hours', public.usage_setting('window_ending_hours', 3), 'pull_up', v_ask, 'muted', v_muted);
end;
$$;
revoke all on function public.my_whatsapp_window(text) from public, anon;
grant execute on function public.my_whatsapp_window(text) to authenticated;

create function public.whatsapp_window_tap(p_side text, p_action text)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_side is null or p_side not in ('buyer', 'vendor') or p_action is null or p_action not in ('dismissed', 'opened', 'mute', 'unmute') then
    raise exception 'invalid_value' using errcode = '22023';
  end if;
  if p_action = 'mute' then
    insert into public.whatsapp_window_mutes (user_id, side) values (v_uid, p_side) on conflict do nothing;
  elsif p_action = 'unmute' then
    delete from public.whatsapp_window_mutes where user_id = v_uid and side = p_side;
  elsif public.feature_on('window_prompt_enabled')
    and (select count(*) from public.whatsapp_window_taps where user_id = v_uid and created_at > now() - interval '1 day') < 100 then
    insert into public.whatsapp_window_taps (user_id, side, action) values (v_uid, p_side, p_action);
  end if;
end;
$$;
revoke all on function public.whatsapp_window_tap(text, text) from public, anon;
grant execute on function public.whatsapp_window_tap(text, text) to authenticated;

-- "Hi" from someone with an account only opens the window. The bot asks this after it has ruled out a chat that is waiting for an answer.
create function public.whatsapp_hi_opens_window(p_identity_id uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'not_authorised' using errcode = '42501'; end if;
  return public.feature_on('window_prompt_enabled') and exists (select 1 from public.whatsapp_identities where id = p_identity_id and user_id is not null);
end;
$$;
revoke all on function public.whatsapp_hi_opens_window(uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_hi_opens_window(uuid) to service_role;

-- Admin: counts only. "Open" on a day means the window was open at some time on that day in Lagos.
create function public.admin_whatsapp_window_stats(p_days integer default 14)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_days integer := least(greatest(coalesce(p_days, 14), 1), 60); v_today date := (now() at time zone 'Africa/Lagos')::date;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'enabled', public.feature_on('window_prompt_enabled'),
    'open_now', (select count(distinct w.user_id) from public.whatsapp_identities w where w.user_id is not null and w.last_inbound_at > now() - interval '24 hours'),
    'accounts', (select count(*) from public.verified_phones where released_at is null),
    'reply_mode', (select r.mode from public.whatsapp_reply_reach r where r.checked_at > now() - interval '2 hours'),
    'days', (select jsonb_agg(jsonb_build_object('day', d.day,
        'open', (select count(distinct w.user_id) from public.messages m join public.threads t on t.id = m.thread_id join public.whatsapp_identities w on w.id = t.whatsapp_identity_id
                  where m.channel = 'whatsapp' and m.direction = 'in' and w.user_id is not null
                    and coalesce(m.meta_timestamp, m.created_at) >= (d.day::timestamp at time zone 'Africa/Lagos') - interval '24 hours'
                    and coalesce(m.meta_timestamp, m.created_at) < (d.day + 1)::timestamp at time zone 'Africa/Lagos'),
        'opened', (select count(distinct x.user_id) from public.whatsapp_window_taps x where x.action = 'opened' and (x.created_at at time zone 'Africa/Lagos')::date = d.day),
        'dismissed', (select count(distinct x.user_id) from public.whatsapp_window_taps x where x.action = 'dismissed' and (x.created_at at time zone 'Africa/Lagos')::date = d.day))
        order by d.day desc)
      from (select v_today - g as day from generate_series(0, v_days - 1) g) d));
end;
$$;
revoke all on function public.admin_whatsapp_window_stats(integer) from public, anon;
grant execute on function public.admin_whatsapp_window_stats(integer) to authenticated;

notify pgrst, 'reload schema';
