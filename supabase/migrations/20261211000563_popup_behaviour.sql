-- 563: how an announcement popup behaves, chosen before it is sent, and its type (H26 B and C).
-- An announcement with pop_times = null keeps the rule it was sent with: once, and never within the days between two popups.
-- Down: supabase/rollbacks/20261211000563_popup_behaviour.down.sql

alter table public.announcements
  add column pop_type text check (pop_type in ('post', 'promo', 'update', 'event', 'security')),
  add column pop_times integer check (pop_times between 0 and 10),
  add column pop_gap_minutes integer check (pop_gap_minutes between 15 and 43200),
  add column pop_stop boolean not null default true,
  add column pop_home boolean not null default false,
  add column pop_priority integer not null default 0 check (pop_priority between 0 and 2),
  add constraint announcements_pop_check check ((pop_times is null) = (pop_gap_minutes is null));
comment on column public.announcements.pop_times is 'How many times one person sees the popup. 0: until they close it. Null: sent before there was a choice.';
comment on column public.announcements.pop_type is 'Null: from the link and the category.';

-- How often each person saw each popup that has its own rule.
create table public.announcement_shows (
  user_id uuid not null references auth.users (id) on delete cascade, announcement_id uuid not null references public.announcements (id) on delete cascade,
  shows integer not null default 0, last_at timestamptz, closed_at timestamptz, primary key (user_id, announcement_id)
);
create index announcement_shows_announcement_idx on public.announcement_shows (announcement_id);
alter table public.announcement_shows enable row level security;
revoke all on public.announcement_shows from public, anon, authenticated;
create policy announcement_shows_service on public.announcement_shows for all to service_role using (true) with check (true);

-- The picture: the one staff added, else the cover of the post it opens.
create or replace function public.announcement_card(a public.announcements, p_mode text) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_image text := a.image_path; v_alt text := a.image_alt;
begin
  if v_image is null and a.link like 'blog:%' then
    select nullif(p.cover, ''), p.cover_alt into v_image, v_alt from public.posts p where p.slug = substr(a.link, 6) and public.post_out(p);
  end if;
  return jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'image', v_image, 'alt', coalesce(v_alt, ''), 'button', case when a.link = '' then '' else coalesce(nullif(a.button, ''), 'Open') end,
    'url', case when a.link = '' then null else public.announcement_url(a, p_mode) end, 'offer', a.category = 'offer',
    'type', coalesce(a.pop_type, case when a.link like 'blog:%' then 'post' when a.category = 'offer' then 'promo' else 'update' end), 'home', a.pop_home, 'gap', a.pop_gap_minutes);
end;
$$;

create or replace function public.my_announcements(p_mode text) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_uid uuid := auth.uid(); s public.announcement_people; w public.announcement_shows; a public.announcements; v_mode text := case p_mode when 'vendor' then 'vendor' else 'buyer' end; v_banner jsonb; v_popup jsonb; v_days integer; v_due boolean;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not public.feature_on('announcements_enabled') then return jsonb_build_object('banner', null, 'popup', null); end if;
  select * into s from public.announcement_people where user_id = v_uid;
  v_days := public.usage_setting('announcement_popup_days', 3);
  for a in select * from public.announcements x where ((x.status = 'live' and x.starts_at <= now() and (x.ends_at is null or x.ends_at > now())) or (x.test_user = v_uid and x.test_until > now()))
      and x.kinds && array['banner', 'popup'] and not (x.id = any (coalesce(s.closed, '{}'))) order by x.pop_priority desc, x.starts_at desc nulls first limit 20 loop
    continue when a.test_user is distinct from v_uid and (not public.audience_has(v_uid, a.audience) or (a.audience ->> 'who' = 'vendors' and v_mode = 'buyer') or (a.audience ->> 'who' = 'buyers' and v_mode = 'vendor'));
    v_due := false;
    if v_popup is null and 'popup' = any (a.kinds) then
      if a.pop_times is null then
        v_due := not (a.id = any (coalesce(s.seen, '{}'))) and (a.test_user is not distinct from v_uid or s.popup_at is null or s.popup_at < now() - make_interval(days => v_days));
      else
        -- Its own rule. Two different popups are still at least 15 minutes apart.
        select * into w from public.announcement_shows where user_id = v_uid and announcement_id = a.id;
        v_due := (a.pop_times = 0 or coalesce(w.shows, 0) < a.pop_times) and (w.last_at is null or w.last_at <= now() - make_interval(mins => a.pop_gap_minutes))
          and (a.test_user is not distinct from v_uid or s.popup_at is null or s.popup_at <= now() - interval '15 minutes');
      end if;
    end if;
    if v_due then v_popup := public.announcement_card(a, v_mode);
    elsif v_banner is null and 'banner' = any (a.kinds) then v_banner := public.announcement_card(a, v_mode); end if;
    exit when v_popup is not null and v_banner is not null;
  end loop;
  return jsonb_build_object('banner', v_banner, 'popup', v_popup);
end;
$$;

-- "popup_closed" is Not now on a popup: with its own rule it may come back, without one it ends, as before.
create or replace function public.announcement_tap(p_id uuid, p_what text) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_uid uuid := auth.uid(); s public.announcement_people; w public.announcement_shows; a public.announcements; v_what text := p_what; v_own boolean; v_done boolean; v_first boolean;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if v_what is null or v_what not in ('popup', 'seen', 'clicked', 'closed', 'popup_closed') then raise exception 'action_invalid' using errcode = '22023'; end if;
  select * into a from public.announcements where id = p_id;
  if a.id is null or a.status in ('draft', 'waiting', 'scheduled') and a.test_user is distinct from v_uid then return; end if;
  v_own := a.pop_times is not null;
  if v_what = 'popup_closed' and (not v_own or a.pop_times = 0) then v_what := 'closed'; end if;
  insert into public.announcement_people (user_id) values (v_uid) on conflict do nothing;
  select * into s from public.announcement_people where user_id = v_uid for update;
  if v_own then
    insert into public.announcement_shows (user_id, announcement_id) values (v_uid, p_id) on conflict do nothing;
    select * into w from public.announcement_shows where user_id = v_uid and announcement_id = p_id;
    -- Two tabs at once are one showing.
    update public.announcement_shows set shows = shows + (v_what = 'popup' and (last_at is null or last_at < now() - interval '1 minute'))::integer, last_at = case when v_what = 'popup' then now() else last_at end,
      closed_at = case when v_what in ('closed', 'popup_closed') then coalesce(closed_at, now()) else closed_at end where user_id = v_uid and announcement_id = p_id;
  end if;
  v_done := v_what = 'closed' or v_what = 'clicked' and (not v_own or a.pop_stop);
  v_first := v_what in ('closed', 'popup_closed') and not p_id = any (s.closed) and w.closed_at is null;
  update public.announcement_people set popup_at = case when v_what = 'popup' then now() else popup_at end,
    seen = case when p_id = any (s.seen) then s.seen else (array[p_id] || s.seen)[1:60] end,
    clicked = case when v_what = 'clicked' and not p_id = any (s.clicked) then (array[p_id] || s.clicked)[1:60] else s.clicked end,
    closed = case when v_done and not p_id = any (s.closed) then (array[p_id] || s.closed)[1:60] else s.closed end
   where user_id = v_uid;
  if a.status in ('draft', 'waiting', 'scheduled') then return; end if;
  update public.announcements set seen = seen + (not p_id = any (s.seen))::integer, clicked = clicked + (v_what = 'clicked' and not p_id = any (s.clicked))::integer, dismissed = dismissed + v_first::integer where id = p_id;
end;
$$;

select public.migration_patch('563', 'public.admin_save_announcement(uuid,jsonb)', array[
$o$v_size bigint;$o$, $n$v_size bigint; v_pop boolean := p -> 'kinds' ? 'popup'; v_times integer; v_gap integer;$n$,
$o$  if v_image is not null then$o$, $n$  if v_pop then
    if coalesce(p ->> 'pop_type', 'post') not in ('post', 'promo', 'update', 'event', 'security') or coalesce(p ->> 'pop_times', '0') !~ '^(\d|10)$' or coalesce(p ->> 'pop_priority', '0') !~ '^[0-2]$'
       or coalesce(p ->> 'pop_gap_minutes', '1440') !~ '^\d{2,5}$' or coalesce(p ->> 'pop_gap_minutes', '1440')::integer not between 15 and 43200 then raise exception 'popup_invalid' using errcode = '22023'; end if;
    v_times := (p ->> 'pop_times')::integer;
    v_gap := case when v_times is not null then coalesce((p ->> 'pop_gap_minutes')::integer, 1440) end;
  end if;
  if v_image is not null then$n$,
$o$starts_at, ends_at, created_by)$o$, $n$starts_at, ends_at, created_by, pop_type, pop_times, pop_gap_minutes, pop_stop, pop_home, pop_priority)$n$,
$o$(nullif(p ->> 'ends_at', ''))::timestamptz, auth.uid())$o$, $n$(nullif(p ->> 'ends_at', ''))::timestamptz, auth.uid(),
    case when v_pop then p ->> 'pop_type' end, v_times, v_gap, coalesce(v_pop and (p ->> 'pop_stop')::boolean, true), coalesce(v_pop and (p ->> 'pop_home')::boolean, false), case when v_pop then coalesce((p ->> 'pop_priority')::integer, 0) else 0 end)$n$,
$o$ends_at = excluded.ends_at, status = 'draft',$o$, $n$ends_at = excluded.ends_at, pop_type = excluded.pop_type, pop_times = excluded.pop_times, pop_gap_minutes = excluded.pop_gap_minutes, pop_stop = excluded.pop_stop,
    pop_home = excluded.pop_home, pop_priority = excluded.pop_priority, status = 'draft',$n$,
$o$'audience', public.audience_clean(p -> 'audience') - 'people'));$o$, $n$'audience', public.audience_clean(p -> 'audience') - 'people', 'popup', case when v_pop then jsonb_build_object('times', v_times, 'gap_minutes', v_gap) end));$n$]);
-- A test starts from nothing: the staff member sees it at once.
select public.migration_patch('563', 'public.admin_announcement_act(uuid,text,text)', array[
$o$    if 'bell' = any (a.kinds) then perform$o$, $n$    delete from public.announcement_shows where user_id = auth.uid() and announcement_id = a.id;
    if 'bell' = any (a.kinds) then perform$n$]);

notify pgrst, 'reload schema';
