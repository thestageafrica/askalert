-- Undo 563: every popup follows the one old rule again. How often each person saw a popup is lost.

CREATE OR REPLACE FUNCTION public.my_announcements(p_mode text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid(); s public.announcement_people; a public.announcements; v_mode text := case p_mode when 'vendor' then 'vendor' else 'buyer' end; v_banner jsonb; v_popup jsonb; v_days integer;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not public.feature_on('announcements_enabled') then return jsonb_build_object('banner', null, 'popup', null); end if;
  select * into s from public.announcement_people where user_id = v_uid;
  v_days := public.usage_setting('announcement_popup_days', 3);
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
$function$;

CREATE OR REPLACE FUNCTION public.announcement_tap(p_id uuid, p_what text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.announcement_card(a announcements, p_mode text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'image', a.image_path, 'alt', a.image_alt, 'button', case when a.link = '' then '' else coalesce(nullif(a.button, ''), 'Open') end,
    'url', case when a.link = '' then null else public.announcement_url(a, p_mode) end, 'offer', a.category = 'offer');
$function$;

CREATE OR REPLACE FUNCTION public.admin_save_announcement(p_id uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.admin_announcement_act(p_id uuid, p_what text, p_reason text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.announcements; v jsonb; v_over integer; v_until interval := make_interval(days => public.usage_setting('announcement_banner_days', 7));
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
    v_over := public.usage_setting('announcement_approval_over', 0);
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
$function$;

drop table public.announcement_shows;
alter table public.announcements drop constraint announcements_pop_check, drop column pop_type, drop column pop_times, drop column pop_gap_minutes, drop column pop_stop, drop column pop_home, drop column pop_priority;

notify pgrst, 'reload schema';
