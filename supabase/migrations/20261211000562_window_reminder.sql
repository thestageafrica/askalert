-- 562: a short reminder before the 24-hour WhatsApp window closes (H26 A). Switch whatsapp_window_reminder_enabled, off.
-- Free-form, inside the window, never a template. Only to people with something open. The same outbox, allowlist, STOP and window checks as every message.
-- Meta charges for messages inside the window since 1 October 2026, after 1,000 free ones a month for each number. Nothing about money in the app changes.
-- Down: supabase/rollbacks/20261211000562_window_reminder.down.sql

insert into public.feature_switches (key, enabled, reason) values ('whatsapp_window_reminder_enabled', false, 'Built off (H26): each reminder can cost a WhatsApp message') on conflict (key) do nothing;
insert into public.app_settings (key, value) values ('whatsapp_window_reminder', '{"offsets": [120, 60]}') on conflict (key) do nothing;
insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label, app_reads) values
  ('window_reminder_max', 3, 1, 30, 'window', 'count', 'Stop reminding after this many "Keep chat open" taps with no message in between', false) on conflict (key) do nothing;

-- One row for each reminder. No number and no words.
create table public.whatsapp_window_reminders (
  id uuid primary key default gen_random_uuid(),
  identity_id uuid not null references public.whatsapp_identities (id) on delete cascade, user_id uuid not null references auth.users (id) on delete cascade,
  side text not null check (side in ('buyer', 'vendor')), window_start timestamptz not null, minutes integer not null,
  created_at timestamptz not null default now(), tapped_at timestamptz, stopped_at timestamptz,
  unique (identity_id, window_start, minutes)
);
create index whatsapp_window_reminders_day_idx on public.whatsapp_window_reminders (created_at);
-- How many taps in a row, and the time of the last one. A message after it starts the count again.
create table public.whatsapp_window_streaks (
  identity_id uuid primary key references public.whatsapp_identities (id) on delete cascade, taps integer not null default 0, last_tap_inbound timestamptz not null
);
do $$
declare t text;
begin
  foreach t in array array['whatsapp_window_reminders', 'whatsapp_window_streaks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('create policy %I on public.%I for all to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end;
$$;

-- Something worth an open window: an open request, a booking under way, or a chat with something unread. Null when there is nothing, or when they said no.
create function public.whatsapp_window_reason(p_user uuid, p_identity uuid) returns text language plpgsql stable security definer set search_path to 'public' as $$
declare v_vendor uuid; s text;
begin
  select id into v_vendor from public.vendor_profiles where user_id = p_user and status::text = 'approved';
  foreach s in array array['vendor', 'buyer'] loop
    continue when s = 'vendor' and (v_vendor is null or exists (select 1 from public.vendor_whatsapp_links l where l.vendor_profile_id = v_vendor and l.alerts_paused));
    continue when exists (select 1 from public.whatsapp_window_mutes m where m.user_id = p_user and m.side = s)
      or not coalesce((select c.whatsapp_on from public.notification_channel_prefs c where c.user_id = p_user and c.mode = s), true);
    if s = 'buyer' and exists (select 1 from public.requests r where (r.buyer_user_id = p_user or r.whatsapp_identity_id = p_identity)
         and r.status::text not in ('cancelled', 'closed', 'expired', 'draft') and r.lifecycle::text not in ('DRAFT', 'COMPLETED', 'CLOSED', 'EXPIRED', 'CANCELLED')) then return s; end if;
    if exists (select 1 from public.bookings b where (case s when 'buyer' then b.buyer_user_id = p_user else b.vendor_profile_id = v_vendor end) and b.current_stage not in ('done', 'cancelled', 'expired')) then return s; end if;
    if exists (select 1 from public.conversation_participants p join public.messages m on m.conversation_id = p.conversation_id
         left join public.conversation_reads r on r.conversation_id = p.conversation_id and r.user_id = p_user and r.role = s
        where p.role = s and (case s when 'buyer' then p.user_id = p_user else p.vendor_profile_id = v_vendor end)
          and m.sender_role <> s and m.seq > coalesce(r.last_read_seq, 0) and m.created_at > now() - interval '14 days' and public.moderation_can_see(m.conversation_id, m.sender_role, m.status)) then return s; end if;
  end loop;
  return null;
end;
$$;

-- "2 hours", "1 hour", "45 minutes", "1 hour 30 minutes".
create function public.whatsapp_window_span(p_minutes integer) returns text language sql immutable set search_path to 'public' as $$
  select concat_ws(' ', case when p_minutes >= 60 then p_minutes / 60 || case when p_minutes / 60 = 1 then ' hour' else ' hours' end end, case when p_minutes % 60 > 0 then p_minutes % 60 || ' minutes' end);
$$;

create function public.whatsapp_window_remind() returns integer language plpgsql security definer set search_path to 'public' as $$
declare i record; v_offsets integer[]; v_left integer; v_offset integer; v_side text; v_id uuid; q jsonb; h integer := extract(hour from now() at time zone 'Africa/Lagos'); n integer := 0;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'service_role_only' using errcode = '42501'; end if;
  if not public.feature_on('whatsapp_window_reminder_enabled') or not pg_try_advisory_xact_lock(hashtext('whatsapp_window_remind')) then return 0; end if;
  delete from public.whatsapp_window_reminders where created_at < now() - interval '90 days';
  select array(select x::integer from jsonb_array_elements_text(value -> 'offsets') x) into v_offsets from public.app_settings where key = 'whatsapp_window_reminder';
  if coalesce(cardinality(v_offsets), 0) = 0 then return 0; end if;
  for i in select w.id, w.user_id, w.last_inbound_at from public.whatsapp_identities w
      join public.verified_phones v on v.phone_e164 = w.phone_e164 and v.user_id = w.user_id and v.released_at is null
     where w.opted_out_at is null and not coalesce(w.blocked, false) and not coalesce(w.unreachable, false)
       and w.last_inbound_at > now() - interval '23 hours 55 minutes' and w.last_inbound_at <= now() - interval '24 hours' + make_interval(mins => (select max(x) from unnest(v_offsets) x))
     order by w.last_inbound_at limit 500 loop
    begin
      v_left := ceil(extract(epoch from i.last_inbound_at + interval '24 hours' - now()) / 60);
      -- One at a time: the nearest time that has come. A missed earlier one is not sent late.
      select min(x) into v_offset from unnest(v_offsets) x where x >= v_left;
      continue when v_offset is null or exists (select 1 from public.whatsapp_window_reminders r where r.identity_id = i.id and r.window_start = i.last_inbound_at and r.minutes <= v_offset);
      q := public.quiet_hours_for(i.user_id);
      continue when case when (q ->> 'startHour')::integer < (q ->> 'endHour')::integer then h >= (q ->> 'startHour')::integer and h < (q ->> 'endHour')::integer
                         when (q ->> 'startHour')::integer > (q ->> 'endHour')::integer then h >= (q ->> 'startHour')::integer or h < (q ->> 'endHour')::integer else false end;
      continue when not public.whatsapp_can_reply_to(i.user_id);
      continue when exists (select 1 from public.whatsapp_window_streaks s where s.identity_id = i.id and s.last_tap_inbound >= i.last_inbound_at and s.taps >= public.usage_setting('window_reminder_max', 3));
      v_side := public.whatsapp_window_reason(i.user_id, i.id);
      continue when v_side is null;
      insert into public.whatsapp_window_reminders (identity_id, user_id, side, window_start, minutes) values (i.id, i.user_id, v_side, i.last_inbound_at, v_offset) on conflict do nothing returning id into v_id;
      continue when v_id is null;
      insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status) values (i.id, 'window-reminder:' || v_id, jsonb_build_object('channel', 'whatsapp', 'kind', 'buttons', 'serviceWindowOnly', true,
        'body', 'WhatsApp is about to switch off. In ' || public.whatsapp_window_span(v_left) || ' AskAlert can no longer message you here. One tap gives you a new 24 hours of '
          || case v_side when 'vendor' then 'leads and job updates.' else 'updates on your request.' end,
        'buttons', jsonb_build_array(jsonb_build_object('id', 'window:keep', 'title', 'Keep chat open'), jsonb_build_object('id', 'window:stop', 'title', 'Stop reminders'))), 'queued');
      n := n + 1;
    exception when others then perform public.ops_alert('whatsapp_window_remind', sqlstate);
    end;
  end loop;
  return n;
end;
$$;

-- What a tap does. The tap is the person's own message, so the window is open again already.
create function public.whatsapp_window_reminder_tap(p_identity_id uuid, p_action text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare i public.whatsapp_identities; r public.whatsapp_window_reminders;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service_role_only' using errcode = '42501'; end if;
  select * into i from public.whatsapp_identities where id = p_identity_id;
  if i.id is null or p_action not in ('keep', 'stop') then return null; end if;
  select * into r from public.whatsapp_window_reminders where identity_id = i.id order by created_at desc limit 1 for update;
  if p_action = 'stop' then
    update public.whatsapp_window_reminders set stopped_at = now() where id = r.id and stopped_at is null;
    if i.user_id is not null then
      insert into public.whatsapp_window_mutes (user_id, side) values (i.user_id, 'buyer'), (i.user_id, 'vendor') on conflict do nothing;
    end if;
    return jsonb_build_object('body', 'Done. We will not remind you again. You can turn this on again in AskAlert, under Notifications.');
  end if;
  if r.id is not null and r.tapped_at is null then
    update public.whatsapp_window_reminders set tapped_at = now() where id = r.id;
    insert into public.whatsapp_window_streaks as s (identity_id, taps, last_tap_inbound) values (i.id, 1, coalesce(i.last_inbound_at, now()))
    on conflict (identity_id) do update set taps = case when s.last_tap_inbound >= r.window_start then s.taps + 1 else 1 end, last_tap_inbound = excluded.last_tap_inbound;
  end if;
  return jsonb_build_object('body', 'Done. We will keep this chat open until ' || to_char((greatest(i.last_inbound_at, now() - interval '5 minutes') + interval '24 hours') at time zone 'Africa/Lagos', 'FMHH12:MI am') || ' tomorrow.');
end;
$$;

-- ── Staff: the counts, and the times ─────────────────────────────────────────

create function public.admin_window_reminders() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then raise exception 'not_authorised' using errcode = '42501'; end if;
  return jsonb_build_object('on', public.feature_on('whatsapp_window_reminder_enabled'), 'can_set', public.has_admin_role(array['admin_super', 'admin_operations']),
    'offsets', (select value -> 'offsets' from public.app_settings where key = 'whatsapp_window_reminder'), 'max', public.usage_setting('window_reminder_max', 3),
    'opted_out', (select count(distinct user_id) from public.whatsapp_window_mutes),
    -- Every free-form message of this month that went out, because Meta counts them together.
    'month_free_form', (select count(*) from public.whatsapp_outbox o where o.status::text = 'sent' and coalesce(o.payload ->> 'kind', 'text') <> 'template'
        and o.created_at >= date_trunc('month', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'),
    'spans', (select jsonb_agg(jsonb_build_object('days', d, 'sent', c.sent, 'tapped', c.tapped, 'stopped', c.stopped, 'not_sent', c.not_sent) order by d) from unnest(array[1, 7, 30]) d cross join lateral (
      select count(*) filter (where coalesce(o.status::text, '') not in ('failed', 'skipped', 'shadow')) as sent, count(r.tapped_at) as tapped, count(r.stopped_at) as stopped, count(*) filter (where o.status::text in ('failed', 'skipped', 'shadow')) as not_sent
        from public.whatsapp_window_reminders r left join public.whatsapp_outbox o on o.idempotency_key = 'window-reminder:' || r.id where r.created_at > now() - make_interval(days => d)) c));
end;
$$;

create function public.admin_save_window_reminders(p_offsets integer[], p_reason text) returns void language plpgsql security definer set search_path to 'public' as $$
declare v integer[]; v_old jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then raise exception 'not_authorised' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  v := array(select distinct x from unnest(p_offsets) x order by x desc);
  if cardinality(v) not between 1 and 4 or exists (select 1 from unnest(v) x where x is null or x not between 10 and 720) then raise exception 'offsets_invalid' using errcode = '22023'; end if;
  select value -> 'offsets' into v_old from public.app_settings where key = 'whatsapp_window_reminder' for update;
  update public.app_settings set value = jsonb_build_object('offsets', to_jsonb(v)) where key = 'whatsapp_window_reminder';
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'window_reminders_changed', 'app_settings', null, jsonb_build_object('old', v_old, 'new', to_jsonb(v), 'reason', left(btrim(p_reason), 300)));
end;
$$;

revoke all on function public.whatsapp_window_reason(uuid, uuid), public.whatsapp_window_span(integer), public.whatsapp_window_remind(), public.whatsapp_window_reminder_tap(uuid, text),
  public.admin_window_reminders(), public.admin_save_window_reminders(integer[], text) from public, anon, authenticated;
grant execute on function public.whatsapp_window_remind(), public.whatsapp_window_reminder_tap(uuid, text) to service_role;
grant execute on function public.admin_window_reminders(), public.admin_save_window_reminders(integer[], text) to authenticated, service_role;

do $$
begin
  perform cron.schedule('askalert-window-reminder', '*/5 * * * *', $job$select public.whatsapp_window_remind();$job$);
exception when others then raise notice 'cron is not available here';
end;
$$;
notify pgrst, 'reload schema';
