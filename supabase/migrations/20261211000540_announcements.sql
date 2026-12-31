-- 540: announcements (H4): bell notice, banner, popup and WhatsApp. Off by default.
-- WhatsApp goes only to people whose 24-hour window is open at that moment. An offer also needs their "Offers and news" choice and a switch of its own.

insert into public.feature_switches (key, enabled, reason) values
  ('announcements_enabled', false, 'Built off (H4)'), ('announcements_whatsapp_promo', false, 'Built off (H4): offers on WhatsApp')
on conflict (key) do nothing;
insert into public.app_settings (key, value) values ('announcements', '{"popup_days": 3, "approval_over": 0, "batch": 200, "domains": ["askalert.com", "whatsapp.com", "wa.me"]}') on conflict (key) do nothing;
insert into public.notification_templates (event_key, mode, title_tmpl, body_tmpl, deep_link, channels)
select 'announcement', t.mode, '{{title}}', '{{body}}', '/', t.channels from public.notification_templates t where t.event_key = 'account.notice' on conflict (event_key) do nothing;

create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 1 and 80), body text not null check (length(body) between 1 and 400),
  kinds text[] not null check (cardinality(kinds) > 0 and kinds <@ array['bell', 'banner', 'popup', 'whatsapp']),
  category text not null check (category in ('service', 'offer')),
  image_path text, image_alt text not null default '' check (length(image_alt) <= 200),
  audience jsonb not null, link text not null default '' check (length(link) <= 300), button text not null default '' check (length(button) <= 24),
  starts_at timestamptz, ends_at timestamptz,
  status text not null default 'draft' check (status in ('draft', 'waiting', 'scheduled', 'live', 'paused', 'ended')),
  cursor_id uuid, sent_all boolean not null default false,
  reach_app integer, reach_whatsapp integer, in_app integer not null default 0, on_whatsapp integer not null default 0, seen integer not null default 0, clicked integer not null default 0, dismissed integer not null default 0,
  test_user uuid, test_until timestamptz,
  created_by uuid, approved_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index announcements_open_idx on public.announcements (status, starts_at) where status in ('scheduled', 'live');
create index announcements_list_idx on public.announcements (created_at desc);
-- One small row for each person, not one for each event.
create table public.announcement_people (
  user_id uuid primary key references auth.users (id) on delete cascade,
  seen uuid[] not null default '{}', closed uuid[] not null default '{}', clicked uuid[] not null default '{}', popup_at timestamptz, whatsapp_day date
);
do $$
declare t text;
begin
  foreach t in array array['announcements', 'announcement_people'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('create policy %I on public.%I for all to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end;
$$;

-- ── Pictures that staff put in announcements, emails and posts ───────────────

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('content-media', 'content-media', true, 307200, array['image/webp', 'image/jpeg', 'image/png']) on conflict (id) do nothing;
-- <what>/<uuid>.<type>. Only staff who may write that kind of content; nobody replaces a picture that is already there.
create function public.can_upload_content(p_name text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select p_name ~ '^(announcement|mail|blog)/[0-9a-f-]{36}\.(webp|jpg|png)$' and public.has_admin_role(case split_part(p_name, '/', 1)
    when 'announcement' then array['admin_super', 'admin_operations'] when 'mail' then array['admin_super', 'admin_operations', 'admin_support'] else array['admin_super', 'content_writer'] end);
$$;
create policy content_media_insert on storage.objects for insert to authenticated with check (bucket_id = 'content-media' and public.can_upload_content(name));

-- ── Where a link may go ──────────────────────────────────────────────────────

create function public.announcement_route(p_link text, p_mode text) returns text language sql immutable set search_path to 'public' as $$
  select case
    when p_link ~ '^blog:[a-z0-9-]{1,80}$' then case p_mode when 'vendor' then '/vendor/blog/' else '/app/blog/' end || '?post=' || substr(p_link, 6)
    else (select case p_mode when 'vendor' then r.vendor else r.buyer end from (values
      ('home', '/app/', '/vendor/'), ('new_request', '/app/new/', '/app/new/'), ('requests', '/app/requests/', '/vendor/leads/'), ('plug', '/app/plug/', '/vendor/plug/'), ('prize_draw', '/app/prize-draw/', '/vendor/prize-draw/'),
      ('club', '/app/club/', '/vendor/club/'), ('plan', '/app/plan/', '/vendor/plan/'), ('credits', '/app/credits/', '/vendor/credits/'), ('saved', '/app/saved/', '/vendor/'), ('account', '/app/account/', '/vendor/account/'),
      ('settings', '/app/notifications/settings/', '/vendor/notifications/settings/'), ('help', '/app/help/', '/app/help/'), ('channel', '/channel/', '/channel/'), ('blog', '/app/blog/', '/vendor/blog/')) r (key, buyer, vendor) where r.key = p_link) end;
$$;
create function public.announcement_link_ok(p_link text) returns boolean language sql immutable set search_path to 'public' as $$
  select p_link = '' or public.announcement_route(p_link, 'buyer') is not null
    -- A real host name over https: no user name in front, no bare number, no port.
    or (p_link ~ '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(/\S*)?$' and p_link !~ '[<>"''\\]' and p_link !~ '^https://[^/]*@');
$$;
create function public.announcement_known_site(p_link text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.app_settings s, jsonb_array_elements_text(s.value -> 'domains') d
    where s.key = 'announcements' and (split_part(p_link, '/', 3) = d or split_part(p_link, '/', 3) like '%.' || d));
$$;

-- ── Who gets it ──────────────────────────────────────────────────────────────

create function public.audience_clean(p jsonb) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_who text := coalesce(p ->> 'who', ''); v jsonb; k text; n integer;
begin
  if v_who not in ('everyone', 'buyers', 'vendors', 'club', 'people', 'staff') then raise exception 'audience_invalid' using errcode = '22023'; end if;
  v := jsonb_build_object('who', v_who);
  if v_who = 'people' then
    if jsonb_typeof(p -> 'people') is distinct from 'array' or jsonb_array_length(p -> 'people') not between 1 and 500 then raise exception 'people_invalid' using errcode = '22023'; end if;
    v := v || jsonb_build_object('people', (select jsonb_agg(distinct x::uuid) from jsonb_array_elements_text(p -> 'people') x));
  end if;
  foreach k in array array['area', 'category', 'plan'] loop
    if coalesce(p ->> k, '') <> '' then
      if length(p ->> k) > 80 then raise exception 'audience_invalid' using errcode = '22023'; end if;
      v := v || jsonb_build_object(k, p ->> k);
    end if;
  end loop;
  foreach k in array array['joined_days', 'inactive_days', 'active_days'] loop
    if coalesce(p ->> k, '') <> '' then
      n := (p ->> k)::integer;
      if n not between 1 and 365 then raise exception 'audience_invalid' using errcode = '22023'; end if;
      v := v || jsonb_build_object(k, n);
    end if;
  end loop;
  return v;
end;
$$;

-- One rule for the estimate, the sending and what a person sees.
create function public.audience_has(p_user uuid, a jsonb) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.profiles p join auth.users u on u.id = p.id
    where p.id = p_user and p.deleted_at is null and p.deletion_requested_at is null and public.account_state(p.id) = 'active'
      and case a ->> 'who'
        when 'everyone' then true
        when 'buyers' then exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'buyer' and r.status = 'active')
        when 'vendors' then exists (select 1 from public.vendor_profiles v where v.user_id = p.id and v.status::text = 'approved')
        when 'club' then exists (select 1 from public.club_members m where m.user_id = p.id)
        when 'staff' then exists (select 1 from public.user_roles r where r.user_id = p.id and r.role like 'admin\_%' and r.status = 'active')
        when 'people' then a -> 'people' ? p.id::text else false end
      and (a ->> 'joined_days' is null or p.created_at > now() - make_interval(days => (a ->> 'joined_days')::integer))
      and (a ->> 'inactive_days' is null or coalesce(u.last_sign_in_at, u.created_at) < now() - make_interval(days => (a ->> 'inactive_days')::integer))
      and (a ->> 'active_days' is null or u.last_sign_in_at > now() - make_interval(days => (a ->> 'active_days')::integer))
      and (a ->> 'plan' is null or exists (select 1 from public.subscriptions s where s.user_id = p.id and s.status = 'active' and s.plan_id = a ->> 'plan'))
      and (a ->> 'area' is null or exists (select 1 from public.vendor_profiles v where v.user_id = p.id and a ->> 'area' = any (v.area_slugs)) or exists (select 1 from public.requests q where q.buyer_user_id = p.id and q.area_slug = a ->> 'area'))
      and (a ->> 'category' is null or exists (select 1 from public.vendor_profiles v where v.user_id = p.id and a ->> 'category' = any (v.category_slugs)) or exists (select 1 from public.requests q where q.buyer_user_id = p.id and q.category_slug = a ->> 'category')));
$$;

create function public.whatsapp_window_is_open(p_user uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.whatsapp_identities i where i.user_id = p_user and i.opted_out_at is null and not i.blocked and not i.unreachable and i.last_inbound_at > timezone('utc', now()) - interval '24 hours');
$$;
create function public.accepts_offers_on_whatsapp(p_user uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.whatsapp_marketing_consents c where c.user_id = p_user and c.opted_in);
$$;
-- Email: the person's own switch, and until they touch it, the box they ticked or left empty at sign-up. Off when neither says yes.
create function public.accepts_offers_by_email(p_user uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select case
    when exists (select 1 from public.notification_channel_prefs n where n.user_id = p_user and (not n.email_on or n.email_groups ->> 'offers' = 'false')) then false
    when exists (select 1 from public.notification_channel_prefs n where n.user_id = p_user and n.email_groups ->> 'offers' = 'true') then true
    else coalesce((select c.granted from public.consents c where c.user_id = p_user and c.type = 'marketing' order by coalesce(c.granted_at, c.created_at) desc limit 1), false) end;
$$;

-- The choice in Notification settings: off until the person turns it on. The same answer for buyer and vendor mode.
create function public.my_offers() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  return jsonb_build_object('email', public.accepts_offers_by_email(auth.uid()), 'whatsapp', public.accepts_offers_on_whatsapp(auth.uid()));
end;
$$;
create function public.set_my_offers(p_channel text, p_on boolean) returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_channel = 'whatsapp' then perform public.set_whatsapp_marketing_optin(coalesce(p_on, false));
  elsif p_channel = 'email' then
    insert into public.notification_channel_prefs (user_id, mode, email_groups) select auth.uid(), m, jsonb_build_object('offers', coalesce(p_on, false)) from unnest(array['buyer', 'vendor']) m
    on conflict (user_id, mode) do update set email_groups = public.notification_channel_prefs.email_groups || excluded.email_groups, updated_at = timezone('utc', now());
  else raise exception 'invalid_channel' using errcode = '22023'; end if;
  return public.my_offers();
end;
$$;
-- The link in an email turns this group off for both modes.
select public.migration_patch('540', 'public.service_set_notification_pref(uuid,text,text,text,boolean)', array[
  $o$p_group not in ('quotes', 'booking', 'messages', 'reminders')$o$, $n$p_group not in ('quotes', 'booking', 'messages', 'reminders', 'offers')$n$,
  $o$  insert into public.notification_channel_prefs (user_id, mode) values (p_user_id, p_mode)$o$, $n$  if p_group = 'offers' and p_channel = 'email' then
    insert into public.notification_channel_prefs (user_id, mode, email_groups) select p_user_id, m, jsonb_build_object('offers', coalesce(p_on, false)) from unnest(array['buyer', 'vendor']) m
    on conflict (user_id, mode) do update set email_groups = public.notification_channel_prefs.email_groups || excluded.email_groups, updated_at = timezone('utc', now());
    return jsonb_build_object('ok', true);
  end if;
  insert into public.notification_channel_prefs (user_id, mode) values (p_user_id, p_mode)$n$]);

-- ── Sending ──────────────────────────────────────────────────────────────────

create function public.announcement_mode(p_user uuid, a jsonb) returns text language sql stable security definer set search_path to 'public' as $$
  select case when a ->> 'who' = 'vendors' or (a ->> 'who' <> 'buyers' and exists (select 1 from public.vendor_profiles v where v.user_id = p_user and v.status::text = 'approved')) then 'vendor' else 'buyer' end;
$$;
create function public.announcement_url(a public.announcements, p_mode text) returns text language sql stable set search_path to 'public' as $$
  select case when a.link = '' then case p_mode when 'vendor' then '/vendor/notifications/' else '/app/notifications/' end
    when a.link like 'https://%' then '/leaving/?a=' || a.id
    else public.announcement_route(a.link, p_mode) || case when public.announcement_route(a.link, p_mode) like '%?%' then '&' else '?' end || 'an=' || a.id end;
$$;
create function public.announcement_bell(a public.announcements, p_user uuid, p_key text) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_mode text := public.announcement_mode(p_user, a.audience);
begin
  perform public.notify(p_user::text, v_mode, 'announcement', jsonb_build_object('title', a.title, 'body', a.body), public.announcement_url(a, v_mode), p_key);
end;
$$;
create function public.announcement_words(a public.announcements, p_user uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select '*' || a.title || '*' || E'\n' || a.body
    || case when a.link = '' then '' when a.link like 'https://%' then E'\n' || a.link else E'\nhttps://www.askalert.com' || public.announcement_route(a.link, public.announcement_mode(p_user, a.audience)) end
    || case when a.category = 'offer' then E'\n\nReply STOP to stop these messages.' else '' end;
$$;
create function public.announcement_may_whatsapp(a public.announcements, p_user uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.whatsapp_window_is_open(p_user) and (a.category = 'service' or (public.feature_on('announcements_whatsapp_promo') and public.accepts_offers_on_whatsapp(p_user)))
    and not exists (select 1 from public.announcement_people s where s.user_id = p_user and s.whatsapp_day = (now() at time zone 'Africa/Lagos')::date);
$$;

-- Every two minutes: a small batch, in order of the ID, so nobody is looked at twice.
create function public.announcement_run() returns integer language plpgsql security definer set search_path to 'public' as $$
declare a public.announcements; u uuid; v_last uuid; v_done integer; v_looked integer; v_batch integer; v_bell integer; v_wa integer; n integer := 0;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'service_role_only' using errcode = '42501'; end if;
  if not public.feature_on('announcements_enabled') or not pg_try_advisory_xact_lock(hashtext('announcement_run')) then return 0; end if;
  update public.announcements set status = 'live', updated_at = now() where status = 'scheduled' and starts_at <= now();
  update public.announcements set status = 'ended', updated_at = now() where status = 'live' and ((ends_at is not null and ends_at <= now()) or (sent_all and not kinds && array['banner', 'popup']));
  select least(greatest(coalesce((value ->> 'batch')::integer, 200), 10), 1000) into v_batch from public.app_settings where key = 'announcements';
  select * into a from public.announcements where status = 'live' and not sent_all and kinds && array['bell', 'whatsapp'] order by starts_at limit 1 for update;
  if a.id is null then return 0; end if;
  v_last := a.cursor_id; v_done := 0; v_looked := 0; v_bell := 0; v_wa := 0;
  for u in select p.id from public.profiles p where (a.cursor_id is null or p.id > a.cursor_id) and (a.audience ->> 'who' <> 'people' or p.id in (select x::uuid from jsonb_array_elements_text(a.audience -> 'people') x)) order by p.id limit 2000 loop
    exit when v_done >= v_batch;
    v_last := u; v_looked := v_looked + 1;
    continue when not public.audience_has(u, a.audience);
    v_done := v_done + 1;
    begin
      if 'bell' = any (a.kinds) then perform public.announcement_bell(a, u, 'announcement:' || a.id || ':' || u); v_bell := v_bell + 1; end if;
      if 'whatsapp' = any (a.kinds) and public.announcement_may_whatsapp(a, u) then
        if public.club_whatsapp_in_window(u, public.announcement_words(a, u), 'announcement:' || a.id || ':' || u, null) then
          insert into public.announcement_people (user_id, whatsapp_day) values (u, (now() at time zone 'Africa/Lagos')::date) on conflict (user_id) do update set whatsapp_day = excluded.whatsapp_day;
          v_wa := v_wa + 1;
        end if;
      end if;
    exception when others then perform public.ops_alert('announcement_run', sqlstate);
    end;
  end loop;
  n := v_done;
  update public.announcements set cursor_id = v_last, sent_all = v_done < v_batch and v_looked < 2000, in_app = in_app + v_bell, on_whatsapp = on_whatsapp + v_wa, updated_at = now() where id = a.id;
  return n;
end;
$$;

-- ── What a person sees in the app ────────────────────────────────────────────

create function public.announcement_card(a public.announcements, p_mode text) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'image', a.image_path, 'alt', a.image_alt, 'button', case when a.link = '' then '' else coalesce(nullif(a.button, ''), 'Open') end,
    'url', case when a.link = '' then null else public.announcement_url(a, p_mode) end, 'offer', a.category = 'offer');
$$;
create function public.my_announcements(p_mode text) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_uid uuid := auth.uid(); s public.announcement_people; a public.announcements; v_mode text := case p_mode when 'vendor' then 'vendor' else 'buyer' end; v_banner jsonb; v_popup jsonb; v_days integer;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not public.feature_on('announcements_enabled') then return jsonb_build_object('banner', null, 'popup', null); end if;
  select * into s from public.announcement_people where user_id = v_uid;
  v_days := coalesce((select (value ->> 'popup_days')::integer from public.app_settings where key = 'announcements'), 3);
  for a in select * from public.announcements x where ((x.status = 'live' and x.starts_at <= now() and (x.ends_at is null or x.ends_at > now())) or (x.test_user = v_uid and x.test_until > now()))
      and x.kinds && array['banner', 'popup'] and not (x.id = any (coalesce(s.closed, '{}'))) order by x.starts_at desc nulls first limit 20 loop
    continue when a.test_user is distinct from v_uid and (not public.audience_has(v_uid, a.audience) or (a.audience ->> 'who' = 'vendors' and v_mode = 'buyer') or (a.audience ->> 'who' = 'buyers' and v_mode = 'vendor'));
    if v_popup is null and 'popup' = any (a.kinds) and not (a.id = any (coalesce(s.seen, '{}'))) and (a.test_user is not distinct from v_uid or s.popup_at is null or s.popup_at < now() - make_interval(days => v_days)) then
      v_popup := public.announcement_card(a, v_mode);
    elsif v_banner is null and 'banner' = any (a.kinds) then
      v_banner := public.announcement_card(a, v_mode);
    end if;
    exit when v_popup is not null and v_banner is not null;
  end loop;
  return jsonb_build_object('banner', v_banner, 'popup', v_popup);
end;
$$;

-- Counted once for each person. The lists keep the last 60.
create function public.announcement_tap(p_id uuid, p_what text) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_uid uuid := auth.uid(); s public.announcement_people; a public.announcements;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_what is null or p_what not in ('popup', 'seen', 'clicked', 'closed') then raise exception 'action_invalid' using errcode = '22023'; end if;
  select * into a from public.announcements where id = p_id;
  if a.id is null or a.status in ('draft', 'waiting', 'scheduled') and a.test_user is distinct from v_uid then return; end if;
  insert into public.announcement_people (user_id) values (v_uid) on conflict do nothing;
  select * into s from public.announcement_people where user_id = v_uid for update;
  update public.announcement_people set popup_at = case when p_what = 'popup' then now() else popup_at end,
    seen = case when p_id = any (s.seen) then s.seen else (array[p_id] || s.seen)[1:60] end,
    clicked = case when p_what = 'clicked' and not p_id = any (s.clicked) then (array[p_id] || s.clicked)[1:60] else s.clicked end,
    closed = case when p_what in ('closed', 'clicked') and not p_id = any (s.closed) then (array[p_id] || s.closed)[1:60] else s.closed end
   where user_id = v_uid;
  if a.status in ('draft', 'waiting', 'scheduled') then return; end if;
  update public.announcements set seen = seen + (not p_id = any (s.seen))::integer, clicked = clicked + (p_what = 'clicked' and not p_id = any (s.clicked))::integer,
    dismissed = dismissed + (p_what = 'closed' and not p_id = any (s.closed))::integer where id = p_id;
end;
$$;

-- The page in between for a link to another site. Nothing but links that staff wrote can be opened through it.
create function public.announcement_leaving(p_id uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare a public.announcements;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into a from public.announcements where id = p_id and link like 'https://%' and (status in ('live', 'paused', 'ended') or test_user = auth.uid());
  if a.id is null then return jsonb_build_object('found', false); end if;
  return jsonb_build_object('found', true, 'url', a.link, 'site', split_part(a.link, '/', 3), 'known', public.announcement_known_site(a.link));
end;
$$;

-- ── Staff ────────────────────────────────────────────────────────────────────

create function public.announcement_staff(p_write boolean) returns void language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(case when p_write then array['admin_super', 'admin_operations'] else array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly'] end) then raise exception 'not_authorised' using errcode = '42501'; end if;
end;
$$;
create function public.announcement_log(p_action text, p_id uuid, p_more jsonb) returns void language sql security definer set search_path to 'public' as $$
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'announcement_' || p_action, 'announcements', p_id, p_more);
$$;

create function public.audience_reach(a jsonb, p_offer boolean) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('app', count(*), 'whatsapp', count(*) filter (where public.whatsapp_window_is_open(p.id) and (not p_offer or public.accepts_offers_on_whatsapp(p.id))))
    from public.profiles p where (a ->> 'who' <> 'people' or p.id in (select x::uuid from jsonb_array_elements_text(coalesce(a -> 'people', '[]')) x)) and public.audience_has(p.id, a);
$$;
create function public.admin_announcement_reach(p_audience jsonb, p_category text) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.announcement_staff(false);
  return public.audience_reach(public.audience_clean(p_audience), p_category = 'offer') || jsonb_build_object('promo_on', public.feature_on('announcements_whatsapp_promo'));
end;
$$;

-- For the audience picker, also used by Mail (541).
create function public.admin_audience_options() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then raise exception 'not_authorised' using errcode = '42501'; end if;
  return jsonb_build_object('categories', coalesce((select jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name) order by c.name) from public.categories c where c.redirect_slug is null), '[]'::jsonb),
    'areas', coalesce((select jsonb_agg(jsonb_build_object('slug', a.slug, 'name', a.name) order by a.name) from public.areas a), '[]'::jsonb),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('slug', p.id, 'name', p.name || ' (' || p.audience || ')') order by p.audience, p.sort_order) from public.plans p where not p.disabled), '[]'::jsonb));
end;
$$;
create function public.mask_email(p text) returns text language sql immutable set search_path to 'public' as $$
  select case when p like '%@%' then left(p, 1) || '•••@' || split_part(p, '@', 2) else '' end;
$$;
-- People by name, ID, email or the end of a phone number, or a pasted list of IDs. The email comes back masked, the number never.
create function public.admin_pick_people(p_query text, p_codes text[] default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_q text := btrim(coalesce(p_query, '')); v_ids uuid[]; c text; v_id uuid; v_missing text[] := '{}';
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then raise exception 'not_authorised' using errcode = '42501'; end if;
  if p_codes is not null then
    if cardinality(p_codes) > 500 then raise exception 'people_invalid' using errcode = '22023'; end if;
    v_ids := '{}';
    foreach c in array p_codes loop
      c := upper(btrim(c)); v_id := null;
      continue when c = '';
      if c ~ '^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$' then select id into v_id from public.profiles where id = c::uuid;
      else v_id := coalesce(public.person_of_code(c), (select id from public.profiles where public_code = c), (select user_id from public.vendor_profiles where public_code = c)); end if;
      if v_id is null then v_missing := v_missing || left(c, 40); else v_ids := v_ids || v_id; end if;
    end loop;
  else
    if length(v_q) < 3 then return jsonb_build_object('people', '[]'::jsonb, 'missing', '[]'::jsonb); end if;
    select array_agg(id) into v_ids from (select p.id from public.profiles p left join auth.users u on u.id = p.id
      where p.deleted_at is null and (p.id = public.person_of_code(v_q) or p.public_code = upper(v_q) or exists (select 1 from public.vendor_profiles v where v.user_id = p.id and v.public_code = upper(v_q))
        or p.display_name ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%' or lower(u.email) = lower(v_q) or (v_q ~ '^[0-9]{4,}$' and p.phone_e164 like '%' || v_q)) order by p.created_at desc limit 10) x;
  end if;
  return jsonb_build_object('missing', to_jsonb(v_missing), 'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.display_name, ''), 'No name'), 'code', coalesce(p.user_code, p.public_code, ''), 'email', public.mask_email(u.email)))
    from public.profiles p left join auth.users u on u.id = p.id where p.id = any (v_ids)), '[]'::jsonb));
end;
$$;

create function public.admin_announcements(p_status text default null, p_limit integer default 50) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.announcement_staff(false);
  return jsonb_build_object('on', public.feature_on('announcements_enabled'), 'promo_on', public.feature_on('announcements_whatsapp_promo'), 'can_write', public.has_admin_role(array['admin_super', 'admin_operations']), 'can_set', public.has_admin_role(array['admin_super']),
    'me', auth.uid(), 'settings', (select value from public.app_settings where key = 'announcements'),
    'counts', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from public.announcements group by 1) c),
    'rows', coalesce((select jsonb_agg(q.x) from (select to_jsonb(a) - 'cursor_id' - 'test_user' - 'test_until' - 'created_by' || jsonb_build_object('mine', a.created_by = auth.uid()) as x
        from public.announcements a where p_status is null or a.status = p_status order by a.created_at desc limit least(greatest(coalesce(p_limit, 50), 1), 100)) q), '[]'::jsonb));
end;
$$;

create function public.admin_save_announcement(p_id uuid, p jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare a public.announcements; v_id uuid; v_kinds text[]; v_image text := nullif(p ->> 'image_path', ''); v_size bigint;
begin
  perform public.announcement_staff(true);
  if p_id is not null then
    select * into a from public.announcements where id = p_id for update;
    if a.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
    if a.status not in ('draft', 'waiting', 'scheduled') then raise exception 'announcement_started' using errcode = '22023'; end if;
  end if;
  v_kinds := array(select distinct x from jsonb_array_elements_text(p -> 'kinds') x);
  if cardinality(v_kinds) = 0 or not v_kinds <@ array['bell', 'banner', 'popup', 'whatsapp'] then raise exception 'kinds_invalid' using errcode = '22023'; end if;
  if length(btrim(coalesce(p ->> 'title', ''))) not between 1 and 80 or length(btrim(coalesce(p ->> 'body', ''))) not between 1 and 400 then raise exception 'text_invalid' using errcode = '22023'; end if;
  if coalesce(p ->> 'category', '') not in ('service', 'offer') then raise exception 'category_invalid' using errcode = '22023'; end if;
  if not public.announcement_link_ok(coalesce(p ->> 'link', '')) then raise exception 'link_invalid' using errcode = '22023'; end if;
  if v_image is not null then
    if length(btrim(coalesce(p ->> 'image_alt', ''))) < 3 then raise exception 'alt_required' using errcode = '22023'; end if;
    select coalesce((metadata ->> 'size')::bigint, 0) into v_size from storage.objects where bucket_id = 'content-media' and name = v_image and v_image like 'announcement/%';
    if v_size is null then raise exception 'photo_missing_file' using errcode = '22023'; end if;
    if v_size > 153600 then raise exception 'photo_too_large' using errcode = '22023'; end if;
  end if;
  insert into public.announcements as x (id, title, body, kinds, category, image_path, image_alt, audience, link, button, starts_at, ends_at, created_by)
  values (coalesce(p_id, gen_random_uuid()), btrim(p ->> 'title'), btrim(p ->> 'body'), v_kinds, p ->> 'category', v_image, btrim(coalesce(p ->> 'image_alt', '')), public.audience_clean(p -> 'audience'), coalesce(p ->> 'link', ''), btrim(coalesce(p ->> 'button', '')),
    (nullif(p ->> 'starts_at', ''))::timestamptz, (nullif(p ->> 'ends_at', ''))::timestamptz, auth.uid())
  -- A change always goes back to draft: what was approved is what goes out.
  on conflict (id) do update set title = excluded.title, body = excluded.body, kinds = excluded.kinds, category = excluded.category, image_path = excluded.image_path, image_alt = excluded.image_alt, audience = excluded.audience, link = excluded.link,
    button = excluded.button, starts_at = excluded.starts_at, ends_at = excluded.ends_at, status = 'draft', approved_by = null, updated_at = now()
  returning x.id into v_id;
  perform public.announcement_log(case when p_id is null then 'created' else 'changed' end, v_id, jsonb_build_object('kinds', to_jsonb(v_kinds), 'category', p ->> 'category', 'title', btrim(p ->> 'title'), 'body', btrim(p ->> 'body'), 'link', coalesce(p ->> 'link', ''), 'audience', public.audience_clean(p -> 'audience') - 'people'));
  return v_id;
end;
$$;

create function public.admin_announcement_act(p_id uuid, p_what text, p_reason text default '') returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare a public.announcements; v jsonb; v_over integer; v_until interval := interval '7 days';
begin
  perform public.announcement_staff(true);
  select * into a from public.announcements where id = p_id for update;
  if a.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if p_what = 'send' or p_what = 'approve' then
    if not public.feature_on('announcements_enabled') then raise exception 'announcements_off' using errcode = '22023'; end if;
    if p_what = 'send' and a.status <> 'draft' or p_what = 'approve' and a.status <> 'waiting' then raise exception 'announcement_started' using errcode = '22023'; end if;
    if p_what = 'approve' and a.created_by = auth.uid() then raise exception 'second_person_required' using errcode = '42501'; end if;
    v := public.audience_reach(a.audience, a.category = 'offer');
    if (v ->> 'app')::integer = 0 then raise exception 'nobody_reached' using errcode = '22023'; end if;
    if a.ends_at is not null and a.ends_at <= greatest(now(), coalesce(a.starts_at, now())) then raise exception 'end_invalid' using errcode = '22023'; end if;
    v_over := coalesce((select (value ->> 'approval_over')::integer from public.app_settings where key = 'announcements'), 0);
    update public.announcements set reach_app = (v ->> 'app')::integer, reach_whatsapp = (v ->> 'whatsapp')::integer, starts_at = greatest(coalesce(starts_at, now()), now()),
      ends_at = case when kinds && array['banner', 'popup'] then coalesce(ends_at, greatest(coalesce(starts_at, now()), now()) + v_until) else ends_at end,
      approved_by = case when p_what = 'approve' then auth.uid() end, updated_at = now(),
      status = case when p_what = 'send' and v_over > 0 and (v ->> 'app')::integer > v_over then 'waiting' when coalesce(starts_at, now()) > now() then 'scheduled' else 'live' end
     where id = a.id returning * into a;
    if a.status = 'waiting' then perform public.notify_admins('system', 'An announcement waits for a second person', 'It reaches ' || (v ->> 'app') || ' people.', 'announcement', a.id::text, '/announcements/', 'announcement:' || a.id, 'all', null); end if;
  elsif p_what = 'pause' and a.status in ('live', 'scheduled') then update public.announcements set status = 'paused', updated_at = now() where id = a.id returning * into a;
  elsif p_what = 'resume' and a.status = 'paused' then update public.announcements set status = case when starts_at > now() then 'scheduled' else 'live' end, updated_at = now() where id = a.id returning * into a;
  elsif p_what = 'end' and a.status in ('live', 'paused', 'scheduled', 'waiting') then update public.announcements set status = 'ended', updated_at = now() where id = a.id returning * into a;
  elsif p_what = 'delete' and a.status = 'draft' then delete from public.announcements where id = a.id;
  elsif p_what = 'test' then
    update public.announcements set test_user = auth.uid(), test_until = now() + interval '1 hour' where id = a.id returning * into a;
    update public.announcement_people set seen = array_remove(seen, a.id), closed = array_remove(closed, a.id) where user_id = auth.uid();
    if 'bell' = any (a.kinds) then perform public.announcement_bell(a, auth.uid(), 'announcement_test:' || a.id || ':' || auth.uid() || ':' || extract(epoch from now())::bigint); end if;
    v := jsonb_build_object('whatsapp', 'whatsapp' = any (a.kinds) and public.club_whatsapp_in_window(auth.uid(), 'Test. ' || public.announcement_words(a, auth.uid()), 'announcement_test:' || a.id || ':' || extract(epoch from now())::bigint, null));
  else raise exception 'action_invalid' using errcode = '22023'; end if;
  perform public.announcement_log(p_what, p_id, jsonb_build_object('reason', left(btrim(coalesce(p_reason, '')), 300), 'reach', a.reach_app, 'status', a.status));
  return jsonb_build_object('ok', true, 'status', a.status) || coalesce(v, '{}');
end;
$$;

create function public.admin_save_announcement_settings(p_popup_days integer, p_approval_over integer, p_batch integer, p_domains text[], p_reason text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super']) then raise exception 'super_admin_required' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  if p_popup_days not between 1 and 90 or p_approval_over not between 0 and 1000000 or p_batch not between 10 and 1000 or cardinality(p_domains) > 30
     or exists (select 1 from unnest(p_domains) d where d !~ '^([a-z0-9-]+\.)+[a-z]{2,24}$') then raise exception 'settings_invalid' using errcode = '22023'; end if;
  insert into public.app_settings (key, value) values ('announcements', jsonb_build_object('popup_days', p_popup_days, 'approval_over', p_approval_over, 'batch', p_batch, 'domains', to_jsonb(p_domains)))
  on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'announcement_settings', 'app_settings', null, jsonb_build_object('popup_days', p_popup_days, 'approval_over', p_approval_over, 'batch', p_batch, 'reason', left(btrim(p_reason), 300)));
  return jsonb_build_object('ok', true);
end;
$$;

do $$
begin
  perform cron.schedule('askalert-announcements', '*/2 * * * *', $job$select public.announcement_run();$job$);
exception when others then raise notice 'cron is not available here';
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['announcement_route(text, text)', 'announcement_link_ok(text)', 'announcement_known_site(text)', 'audience_clean(jsonb)', 'audience_has(uuid, jsonb)', 'whatsapp_window_is_open(uuid)', 'accepts_offers_on_whatsapp(uuid)', 'accepts_offers_by_email(uuid)',
    'announcement_mode(uuid, jsonb)', 'announcement_url(public.announcements, text)', 'announcement_bell(public.announcements, uuid, text)', 'announcement_words(public.announcements, uuid)', 'announcement_may_whatsapp(public.announcements, uuid)', 'announcement_run()',
    'announcement_card(public.announcements, text)', 'announcement_staff(boolean)', 'announcement_log(text, uuid, jsonb)', 'audience_reach(jsonb, boolean)', 'mask_email(text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['can_upload_content(text)', 'my_offers()', 'set_my_offers(text, boolean)', 'my_announcements(text)', 'announcement_tap(uuid, text)', 'announcement_leaving(uuid)', 'admin_announcement_reach(jsonb, text)', 'admin_announcements(text, integer)', 'admin_audience_options()', 'admin_pick_people(text, text[])',
    'admin_save_announcement(uuid, jsonb)', 'admin_announcement_act(uuid, text, text)', 'admin_save_announcement_settings(integer, integer, integer, text[], text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end;
$$;
