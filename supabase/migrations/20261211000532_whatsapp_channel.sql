-- The WhatsApp Channel and Community links. They are settings, so a lost Channel is replaced in Admin and every printed address keeps working:
-- askalert.com/channel and askalert.com/community read them. The switch channel_enabled starts OFF, and both links start empty. While it is off
-- nothing shows and nothing is sent. Clicks are a number per day and place: no person, no address, no device.
-- Down: supabase/rollbacks/20261211000532_whatsapp_channel.down.sql

insert into public.feature_switches (key, enabled) values ('channel_enabled', false) on conflict (key) do nothing;

create table public.channel_settings (
  id boolean primary key default true check (id),
  channel_link text not null default '' check (channel_link = '' or channel_link ~ '^https://(www\.)?whatsapp\.com/channel/[A-Za-z0-9_-]+/?$' and length(channel_link) <= 200),
  community_link text not null default '' check (community_link = '' or community_link ~ '^https://chat\.whatsapp\.com/[A-Za-z0-9_-]+/?$' and length(community_link) <= 200),
  invite_text text not null default E'Want news and tips from AskAlert? Follow our WhatsApp Channel: askalert.com/channel?src=welcome\nIt is updates only. For help, just message us here.'
    check (length(invite_text) between 20 and 500),
  updated_at timestamptz not null default now()
);
insert into public.channel_settings (id) values (true);

-- Who changed what, when and why. Nobody edits it.
create table public.channel_changes (
  id bigint generated always as identity primary key,
  setting text not null check (setting in ('channel_enabled', 'channel_link', 'community_link', 'invite_text')),
  old_value text not null,
  new_value text not null,
  reason text not null,
  changed_by uuid,
  changed_at timestamptz not null default now()
);

create table public.channel_clicks (
  day date not null,
  source text not null check (source in ('welcome', 'signup', 'home', 'vendor_approved', 'website', 'flyer', 'other')),
  clicks integer not null default 0 check (clicks between 0 and 5000),
  primary key (day, source)
);

-- One row for each place a person was invited in, or closed. A closed card never comes back, on any phone.
create table public.channel_invites (
  user_id uuid not null references auth.users (id) on delete cascade,
  place text not null check (place in ('welcome', 'home', 'vendor_approved', 'approval_message')),
  created_at timestamptz not null default now(),
  primary key (user_id, place)
);
-- The one WhatsApp invitation, for a number with no account too.
alter table public.whatsapp_identities add column channel_invited_at timestamptz;

alter table public.channel_settings enable row level security;
alter table public.channel_changes enable row level security;
alter table public.channel_clicks enable row level security;
alter table public.channel_invites enable row level security;
revoke all on public.channel_settings, public.channel_changes, public.channel_clicks, public.channel_invites from public, anon, authenticated;
create policy channel_settings_service on public.channel_settings for all to service_role using (true) with check (true);
create policy channel_changes_service on public.channel_changes for all to service_role using (true) with check (true);
create policy channel_clicks_service on public.channel_clicks for all to service_role using (true) with check (true);
create policy channel_invites_service on public.channel_invites for all to service_role using (true) with check (true);

create function public.channel_on() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.feature_on('channel_enabled') and exists (select 1 from public.channel_settings where channel_link <> '');
$$;

-- The switch cannot go on without a link, from whichever screen it is turned.
create function public.channel_switch_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.key = 'channel_enabled' and new.enabled and not exists (select 1 from public.channel_settings where channel_link <> '') then
    raise exception 'channel_link_required' using errcode = '22023';
  end if;
  if new.key = 'channel_enabled' and tg_op = 'UPDATE' and new.enabled is distinct from old.enabled then
    insert into public.channel_changes (setting, old_value, new_value, reason, changed_by)
    values ('channel_enabled', case when old.enabled then 'on' else 'off' end, case when new.enabled then 'on' else 'off' end, coalesce(new.reason, ''), new.updated_by);
  end if;
  return new;
end;
$$;
create trigger channel_switch_guard before insert or update on public.feature_switches for each row execute function public.channel_switch_guard();

create function public.admin_save_channel_setting(p_key text, p_value text, p_reason text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
  v_value text := btrim(coalesce(p_value, ''));
  s public.channel_settings;
  v_old text;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if length(v_reason) < 10 then raise exception 'reason_required' using errcode = '22023'; end if;
  if p_key is null or p_key not in ('channel_link', 'community_link', 'invite_text') then raise exception 'setting_unknown' using errcode = '22023'; end if;
  select * into s from public.channel_settings for update;
  v_old := to_jsonb(s) ->> p_key;
  if p_key = 'channel_link' then
    if v_value <> '' and (length(v_value) > 200 or v_value !~ '^https://(www\.)?whatsapp\.com/channel/[A-Za-z0-9_-]+/?$') then raise exception 'channel_link_invalid' using errcode = '22023'; end if;
    if v_value = '' and public.feature_on('channel_enabled') then raise exception 'switch_off_first' using errcode = '22023'; end if;
  elsif p_key = 'community_link' then
    if v_value <> '' and (length(v_value) > 200 or v_value !~ '^https://chat\.whatsapp\.com/[A-Za-z0-9_-]+/?$') then raise exception 'community_link_invalid' using errcode = '22023'; end if;
  -- Our own address, never the WhatsApp one: it would stop working with the Channel.
  elsif length(v_value) not between 20 and 500 or v_value ~* 'whatsapp\.com' or position('askalert.com/channel' in v_value) = 0 then
    raise exception 'invite_text_invalid' using errcode = '22023';
  end if;
  if v_value = v_old then return jsonb_build_object('ok', true, 'changed', false); end if;
  update public.channel_settings set channel_link = case when p_key = 'channel_link' then v_value else channel_link end,
    community_link = case when p_key = 'community_link' then v_value else community_link end,
    invite_text = case when p_key = 'invite_text' then v_value else invite_text end, updated_at = now();
  insert into public.channel_changes (setting, old_value, new_value, reason, changed_by) values (p_key, v_old, v_value, v_reason, auth.uid());
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'channel_setting_changed', 'channel_settings', null, jsonb_build_object('key', p_key));
  return jsonb_build_object('ok', true, 'changed', true);
end;
$$;

create function public.admin_channel_settings() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return (select jsonb_build_object('enabled', public.feature_on('channel_enabled'), 'channel_link', s.channel_link, 'community_link', s.community_link, 'invite_text', s.invite_text,
      'can_edit', public.has_admin_role(array['admin_super']),
      'history', (select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'setting', h.setting, 'old', h.old_value, 'new', h.new_value, 'reason', h.reason, 'at', h.changed_at,
                    'by', coalesce(nullif(p.display_name, ''), 'Staff')) order by h.id desc), '[]'::jsonb)
                    from (select * from public.channel_changes order by id desc limit 50) h left join public.profiles p on p.id = h.changed_by),
      'clicks', (select coalesce(jsonb_agg(jsonb_build_object('day', c.day, 'source', c.source, 'clicks', c.clicks) order by c.day desc, c.source), '[]'::jsonb)
                   from public.channel_clicks c where c.day > (now() at time zone 'Africa/Lagos')::date - 30))
    from public.channel_settings s);
end;
$$;

-- Signed-out: the public links and nothing else. While the switch is off no link leaves the database.
create function public.channel_public() returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('on', public.feature_on('channel_enabled'), 'channel', nullif(case when public.feature_on('channel_enabled') then s.channel_link end, ''),
                            'community', nullif(case when public.feature_on('channel_enabled') then s.community_link end, ''))
    from public.channel_settings s;
$$;

-- Signed-out: one more on today's count for a place, up to 5,000 a day. Nothing about the visitor is read or kept.
create function public.channel_click(p_src text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.feature_on('channel_enabled') then return; end if;
  insert into public.channel_clicks as c (day, source, clicks)
  values ((now() at time zone 'Africa/Lagos')::date, case when p_src in ('welcome', 'signup', 'home', 'vendor_approved', 'website', 'flyer') then p_src else 'other' end, 1)
  on conflict (day, source) do update set clicks = c.clicks + 1 where c.clicks < 5000;
end;
$$;

-- Whether this person should see the invitation in a place. Never for staff, and never again once closed.
create function public.channel_card_for(p_user uuid, p_place text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.channel_on()
     and not exists (select 1 from public.channel_invites where user_id = p_user and place = p_place)
     and not exists (select 1 from public.user_roles r where r.user_id = p_user and r.status = 'active' and r.role::text like 'admin%')
     and case p_place when 'home' then exists (select 1 from public.requests q where q.buyer_user_id = p_user and q.status::text <> 'draft')
                      when 'vendor_approved' then exists (select 1 from public.vendor_profiles v where v.user_id = p_user and v.status::text = 'approved') else false end;
$$;

create function public.channel_card_close(p_place text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_place is null or p_place not in ('home', 'vendor_approved') then raise exception 'invalid_value' using errcode = '22023'; end if;
  insert into public.channel_invites (user_id, place) values (auth.uid(), p_place) on conflict do nothing;
end;
$$;

-- After somebody's request is saved on WhatsApp: the invitation text, once for a number and once for a person. Null means send nothing.
create function public.channel_whatsapp_invite(p_identity_id uuid) returns text language plpgsql security definer set search_path to 'public' as $$
declare i public.whatsapp_identities;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'not_authorised' using errcode = '42501'; end if;
  if not public.channel_on() then return null; end if;
  select * into i from public.whatsapp_identities where id = p_identity_id for update;
  if i.id is null or i.channel_invited_at is not null or i.opted_out_at is not null or coalesce(i.blocked, false) or coalesce(i.unreachable, false)
     or coalesce(i.last_inbound_at, '-infinity') <= now() - interval '24 hours' then return null; end if;
  if i.user_id is not null then
    if exists (select 1 from public.user_roles r where r.user_id = i.user_id and r.status = 'active' and r.role::text like 'admin%') then return null; end if;
    insert into public.channel_invites (user_id, place) values (i.user_id, 'welcome') on conflict do nothing;
    if not found then return null; end if;
  end if;
  update public.whatsapp_identities set channel_invited_at = now() where id = i.id;
  return (select invite_text from public.channel_settings);
end;
$$;

-- The approval notice, which is the approval email too, gets one more sentence, once for a person.
create function public.channel_approval_line(p_user uuid) returns text language plpgsql security definer set search_path to 'public' as $$
begin
  if p_user is null or not public.channel_on()
     or exists (select 1 from public.user_roles r where r.user_id = p_user and r.status = 'active' and r.role::text like 'admin%') then return ''; end if;
  insert into public.channel_invites (user_id, place) values (p_user, 'approval_message') on conflict do nothing;
  return case when found then ' For news and tips from AskAlert, follow our WhatsApp Channel: askalert.com/channel?src=vendor_approved' else '' end;
end;
$$;
select public.migration_patch('532', 'public.vendor_status_notify()', array[
  $o$'Leads are open. You can reply to them now.';$o$, $n$'Leads are open. You can reply to them now.' || public.channel_approval_line(new.user_id);$n$]);

-- The home screens already ask for the WhatsApp window. The invitation comes with that answer, so there is no second call.
alter function public.my_whatsapp_window(text) rename to my_whatsapp_window_pre532;
create function public.my_whatsapp_window(p_side text) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v jsonb := public.my_whatsapp_window_pre532(p_side);
begin
  if public.channel_on() and public.channel_card_for(auth.uid(), case p_side when 'vendor' then 'vendor_approved' else 'home' end) then
    return v || '{"channel": true}'::jsonb;
  end if;
  return v;
end;
$$;

revoke all on function public.channel_on(), public.channel_switch_guard(), public.admin_save_channel_setting(text, text, text), public.admin_channel_settings(),
  public.channel_public(), public.channel_click(text), public.channel_card_for(uuid, text), public.channel_card_close(text), public.channel_whatsapp_invite(uuid),
  public.channel_approval_line(uuid), public.my_whatsapp_window(text), public.my_whatsapp_window_pre532(text) from public, anon, authenticated;
grant execute on function public.admin_save_channel_setting(text, text, text), public.admin_channel_settings(), public.channel_card_close(text), public.my_whatsapp_window(text) to authenticated;
grant execute on function public.channel_public(), public.channel_click(text) to anon, authenticated;
grant execute on function public.channel_whatsapp_invite(uuid) to service_role;
