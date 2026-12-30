-- Prompt D, Part 4: staff match a waiting request by hand, off. The trigger is the watchdog that already looks for stuck requests.
-- The lead is the normal lead with a label in the app and the push. Nothing new is sent on WhatsApp and there is no new template.

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('513', p_sig, p_pairs);
$$;

insert into public.feature_switches (key, enabled) values ('manual_match_enabled', false) on conflict (key) do nothing;
insert into public.price_settings (key, value_minor, min_minor, max_minor, unit, grp, label) values
  ('match_stale_hours', 24, 1, 336, 'hours', 'supply', 'Match by hand: tell staff when a request has waited'),
  ('match_buyer_prompt_hours', 24, 1, 336, 'hours', 'supply', 'Match by hand: show the buyer the button after'),
  ('match_deadline_hours', 12, 1, 336, 'hours', 'supply', 'Match by hand: staff should match within'),
  ('match_max_vendors', 5, 1, 20, 'count', 'supply', 'Match by hand: most vendors at one time'),
  ('match_counts_allowance', 2, 1, 2, 'choice', 'supply', 'Match by hand: does the lead count against the vendor’s allowance?'),
  ('reserve_lead_days', 7, 1, 60, 'days', 'supply', 'A lead kept for a prospect ends after')
on conflict (key) do nothing;

insert into public.notification_templates (event_key, mode, title_tmpl, body_tmpl, deep_link, channels) values
  ('match.offer', 'buyer', 'Not hearing back?', 'Ask our team to match you with a vendor. Open your request to ask.', '/app/requests/', '["in_app", "push"]'::jsonb),
  ('staff.match_waiting', 'buyer', 'A request needs a match', 'Open Requests in the AskAlert admin app.', '/app/notifications/', '["in_app", "push"]'::jsonb)
on conflict (event_key) do nothing;
insert into public.push_event_allowlist (event_type, mode, key, throttle_minutes) values
  ('match.offer', 'buyer', 'buyer_match_offer', 0), ('staff.match_waiting', 'buyer', 'staff_match_waiting', 60)
on conflict do nothing;

/** One row for each request that staff were told about, that the buyer asked about, or that staff matched. */
create table public.manual_matches (
  request_id uuid primary key references public.requests (id) on delete cascade,
  opened_at timestamptz not null default timezone('utc', now()),
  due_at timestamptz not null,
  late_alert_at timestamptz,
  offered_at timestamptz,
  asked_at timestamptz,
  buyer_note text check (char_length(buyer_note) <= 300),
  first_match_at timestamptz,
  matched_by uuid
);
create table public.lead_reservations (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete cascade,
  prospect_id uuid not null references public.prospects (id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'sent', 'expired', 'cancelled')),
  reason text not null check (char_length(reason) between 5 and 500),
  created_by uuid not null,
  created_at timestamptz not null default timezone('utc', now()),
  expires_at timestamptz not null,
  ended_at timestamptz
);
create unique index lead_reservations_one_open on public.lead_reservations (request_id, prospect_id) where status = 'open';
alter table public.vendor_leads add column matched_by_team boolean not null default false;

alter table public.manual_matches enable row level security;
alter table public.lead_reservations enable row level security;
create policy manual_matches_staff on public.manual_matches for select to authenticated using (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']));
create policy lead_reservations_staff on public.lead_reservations for select to authenticated using (public.has_admin_role(array['admin_super', 'admin_operations']));
revoke all on public.manual_matches, public.lead_reservations from public, anon, authenticated;

-- The lead itself. Only the label, the free allowance and the daily number differ, and only while staff are matching.
select pg_temp.patch('public.request_deliver_match_lead_pre41(uuid)', array[
  $a$   where l.vendor_profile_id = v_match.vendor_profile_id
     and l.created_at >= date_trunc('day', timezone('utc', now()));
  if v_sent_today >= v_daily_cap then$a$,
  $b$   where l.vendor_profile_id = v_match.vendor_profile_id
     and (not l.matched_by_team or public.usage_setting('match_counts_allowance', 2) = 2)
     and l.created_at >= date_trunc('day', timezone('utc', now()));
  if v_sent_today >= v_daily_cap and coalesce(current_setting('askalert.team_match', true), '') <> 'on' then$b$,
  $a$    'vendor_lead',
    'New lead',$a$,
  $b$    'vendor_lead',
    case when current_setting('askalert.team_match', true) = 'on' then 'Matched by the AskAlert team' else 'New lead' end,$b$,
  $a$      'lead_id', v_lead_id,
      'channel', 'in_app'
    )
  );$a$,
  $b$      'lead_id', v_lead_id,
      'channel', 'in_app'
    ) || case when current_setting('askalert.team_match', true) = 'on' then jsonb_build_object('team_match', true) else '{}'::jsonb end
  );$b$,
  $a$  if v_wa_live and v_identity is not null and v_match.vendor_user_id is not null then
    v_ent := public.consume_entitlement($a$,
  $b$  if current_setting('askalert.team_match', true) = 'on' and public.usage_setting('match_counts_allowance', 2) = 1 then
    v_wa_allowed := true;
    v_ent := jsonb_build_object('outcome', 'allow', 'reason', 'team_match');
  elsif v_wa_live and v_identity is not null and v_match.vendor_user_id is not null then
    v_ent := public.consume_entitlement($b$]);

select pg_temp.patch('public.push_event_enqueue()', array[
  $a$  v_ref := case when new.dedupe_key like$a$,
  $b$  -- A lead that staff matched says so in its push.
  if new.event_type = 'vendor_lead' and new.data ->> 'team_match' = 'true' then v_key := 'vendor_team_lead'; end if;
  v_ref := case when new.dedupe_key like$b$]);
select pg_temp.patch('public.notification_group_for_pre374(text)', array[
  $a$    when 'vendor_offer' then 'quotes' when 'updated_quote' then 'quotes'$a$, $b$    when 'match.offer' then 'quotes'
    when 'vendor_offer' then 'quotes' when 'updated_quote' then 'quotes'$b$]);
select pg_temp.patch('public.vendor_list_leads_pre84()', array[
  $a$        'lead_ref', l.lead_ref,$a$, $b$        'lead_ref', l.lead_ref,
        'matched_by_team', l.matched_by_team,$b$]);
select pg_temp.patch('public.vendor_get_lead_pre84(uuid)', array[
  $a$  return v_row || jsonb_build_object('buyer_brief', v_brief);$a$,
  $b$  return v_row || jsonb_build_object('buyer_brief', v_brief, 'matched_by_team', (select l.matched_by_team from public.vendor_leads l where l.id = p_lead_id));$b$]);

/** Why has nobody answered with a price? One plain cause, worked out now. */
create function public.supply_why(p_request uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from public.vendor_leads l where l.request_id = r.id) then 'no_reply'
    when not exists (select 1 from public.vendor_profiles v where v.status = 'approved' and r.category_slug = any (v.category_slugs)) then 'no_vendor'
    when not exists (select 1 from public.vendor_profiles v where v.status = 'approved' and r.category_slug = any (v.category_slugs) and public.vendor_covers_request_area(v.area_slugs, r.area_slug)) then 'no_area'
    when not exists (select 1 from public.vendor_profiles v where v.status = 'approved' and r.category_slug = any (v.category_slugs) and public.vendor_covers_request_area(v.area_slugs, r.area_slug)
                        and public.supply_offers_service(v.id, r.id)) then 'no_service'
    else 'not_sent' end
    from public.requests r where r.id = p_request;
$$;
create function public.supply_why_counts(p_category text, p_service text, p_area text, p_week date) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(why, n), '{}'::jsonb) from (
    select public.supply_why(w.request_id) as why, count(*) as n from public.supply_waiting() w
     where w.category_slug = p_category and coalesce(w.service_slug, '') = coalesce(p_service, '') and w.area_slug = p_area and date_trunc('week', w.created_at)::date = p_week group by 1) x;
$$;
select pg_temp.patch('public.admin_demand_board(integer, text, text)', array[
  $a$'bands', x.bands,$a$, $b$'bands', x.bands, 'why', public.supply_why_counts(x.category_slug, x.service_slug, x.area_slug, x.week),$b$]);

/** The normal lead, with the label. */
create function public.supply_send_team_lead(p_request uuid, p_vendor uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_res jsonb;
begin
  perform set_config('askalert.team_match', 'on', true);
  v_res := public.supply_send_lead(p_request, p_vendor, jsonb_build_array(jsonb_build_object('code', 'approved'), jsonb_build_object('code', 'team_match')));
  perform set_config('askalert.team_match', '', true);
  if (v_res ->> 'ok')::boolean then
    update public.vendor_leads set matched_by_team = true where request_id = p_request and vendor_profile_id = p_vendor;
  end if;
  return v_res;
end;
$$;

/** Tells the people who can match, in the admin app, by push and by email. Never on WhatsApp. No person or request text in any of it. */
create function public.manual_match_tell_staff(p_title text, p_body text, p_key text, p_request uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  perform public.notify_admins('watchdog_alert', p_title, p_body, case when p_request is not null then 'request' end, p_request::text,
    case when p_request is null then '/requests/?tab=match' else '/requests/detail/?id=' || p_request::text end, 'manual-match:' || p_key, 'all', 'warn');
  for r in select distinct ur.user_id, u.email from public.user_roles ur join auth.users u on u.id = ur.user_id
            where ur.status = 'active' and ur.role in ('admin_super', 'admin_operations', 'admin_support') loop
    perform public.notify(r.user_id::text, 'buyer', 'staff.match_waiting', '{}'::jsonb, null, 'manual-match:' || p_key || ':' || r.user_id);
    if r.email is not null then
      insert into public.desk_escalation_emails (dedupe_key, to_email, subject, body) values ('manual-match:' || p_key || ':' || r.user_id, r.email, p_title, p_body) on conflict (dedupe_key) do nothing;
    end if;
  end loop;
end;
$$;

/** Run by the watchdog. New stale requests, the buyer's button, and matches that are late. */
create function public.manual_match_watch() returns integer
language plpgsql security definer set search_path = public as $$
declare v_now timestamptz := timezone('utc', now()); v_new integer; v_late integer; r record;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  if not public.feature_on('manual_match_enabled') then return 0; end if;
  insert into public.manual_matches (request_id, due_at)
  select w.request_id, v_now + make_interval(hours => public.usage_setting('match_deadline_hours', 12)) from public.supply_waiting() w
   where w.last_try < v_now - make_interval(hours => public.usage_setting('match_stale_hours', 24)) on conflict (request_id) do nothing;
  get diagnostics v_new = row_count;
  if v_new > 0 then
    perform public.manual_match_tell_staff(case when v_new = 1 then 'A request needs a match' else v_new || ' requests need a match' end,
      'Nobody has sent a price. Open Requests, Needs a match.', 'new:' || to_char(v_now, 'YYYYMMDDHH24MI'));
  end if;
  update public.manual_matches m set late_alert_at = v_now where m.late_alert_at is null and m.first_match_at is null and m.due_at < v_now
     and exists (select 1 from public.supply_waiting() w where w.request_id = m.request_id);
  get diagnostics v_late = row_count;
  if v_late > 0 then
    perform public.manual_match_tell_staff(case when v_late = 1 then 'A match is late' else v_late || ' matches are late' end, 'They passed the time set for staff. Open Requests, Needs a match.', 'late:' || to_char(v_now, 'YYYYMMDDHH24MI'));
  end if;
  for r in select w.request_id, q.buyer_user_id from public.supply_waiting() w join public.requests q on q.id = w.request_id left join public.manual_matches m on m.request_id = w.request_id
            where q.buyer_user_id is not null and m.asked_at is null and m.offered_at is null and w.last_try < v_now - make_interval(hours => public.usage_setting('match_buyer_prompt_hours', 24)) limit 200 loop
    insert into public.manual_matches (request_id, due_at, offered_at) values (r.request_id, v_now + make_interval(hours => public.usage_setting('match_deadline_hours', 12)), v_now)
    on conflict (request_id) do update set offered_at = excluded.offered_at;
    perform public.notify(r.buyer_user_id::text, 'buyer', 'match.offer', '{}'::jsonb, '/app/request/open/?id=' || r.request_id, 'match-offer:' || r.request_id);
  end loop;
  return v_new;
end;
$$;
select pg_temp.patch('public.watchdog_run_detectors()', array[
  $a$  v_counts := v_counts || jsonb_build_object('lifecycle_stuck', v_n);$a$,
  $b$  v_counts := v_counts || jsonb_build_object('lifecycle_stuck', v_n);
  begin
    v_counts := v_counts || jsonb_build_object('manual_match', public.manual_match_watch());
  exception when others then
    perform public.ops_alert('manual_match_watch', sqlstate);
  end;$b$]);

-- The buyer -----------------------------------------------------------------------------------------------------------------
create function public.buyer_match_state(p_request uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m public.manual_matches; v_last timestamptz;
begin
  if auth.uid() is null or not exists (select 1 from public.requests where id = p_request and buyer_user_id = auth.uid()) then raise exception 'not_authorised' using errcode = '42501'; end if;
  if not public.feature_on('manual_match_enabled') then return jsonb_build_object('state', 'hidden'); end if;
  select w.last_try into v_last from public.supply_waiting() w where w.request_id = p_request;
  select * into m from public.manual_matches where request_id = p_request;
  return jsonb_build_object('state', case when v_last is null then 'hidden' when m.asked_at is not null and (m.first_match_at is null or m.first_match_at < m.asked_at) then 'asked'
    when v_last < timezone('utc', now()) - make_interval(hours => public.usage_setting('match_buyer_prompt_hours', 24)) then 'offer' else 'hidden' end);
end;
$$;

create function public.buyer_ask_match(p_request uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_state text;
begin
  v_state := public.buyer_match_state(p_request) ->> 'state';
  if v_state = 'asked' then return jsonb_build_object('state', 'asked'); end if;
  if v_state <> 'offer' then raise exception 'not_open' using errcode = '22023'; end if;
  if char_length(v_note) > 300 then raise exception 'text_too_long' using errcode = '22023'; end if;
  insert into public.manual_matches (request_id, due_at, asked_at, buyer_note)
  values (p_request, timezone('utc', now()) + make_interval(hours => public.usage_setting('match_deadline_hours', 12)), timezone('utc', now()), v_note)
  on conflict (request_id) do update set asked_at = excluded.asked_at, buyer_note = excluded.buyer_note;
  perform public.manual_match_tell_staff('A buyer asked for a match', 'They come first in Requests, Needs a match.', 'asked:' || p_request, p_request);
  return jsonb_build_object('state', 'asked');
end;
$$;

-- Staff ---------------------------------------------------------------------------------------------------------------------
create function public.admin_match_queue() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.supply_staff(array['admin_super', 'admin_operations', 'admin_support']);
  return jsonb_build_object('on', public.feature_on('manual_match_enabled'), 'rows', coalesce((
    select jsonb_agg(jsonb_build_object('id', w.request_id, 'ref', q.request_ref, 'category', w.category_slug, 'service', w.service_slug, 'area', w.area_slug, 'band', w.band,
        'hours', floor(extract(epoch from timezone('utc', now()) - w.created_at) / 3600)::integer, 'vendors', w.vendors, 'why', public.supply_why(w.request_id),
        'asked', m.asked_at is not null and (m.first_match_at is null or m.first_match_at < m.asked_at), 'late', m.first_match_at is null and m.due_at < timezone('utc', now()), 'matched_at', m.first_match_at)
      order by (m.asked_at is not null and (m.first_match_at is null or m.first_match_at < m.asked_at)) desc, w.created_at)
      from (select * from public.supply_waiting() s where s.last_try < timezone('utc', now()) - make_interval(hours => public.usage_setting('match_stale_hours', 24))
                or exists (select 1 from public.manual_matches x where x.request_id = s.request_id and x.asked_at is not null and x.first_match_at is null)
             order by s.created_at limit 200) w
      join public.requests q on q.id = w.request_id left join public.manual_matches m on m.request_id = w.request_id), '[]'::jsonb));
end;
$$;

/** Every vendor who could be asked, and each reason the automatic matcher did not. "hard" reasons cannot be set aside. */
create function public.supply_reasons(p_request uuid, p_vendor uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r public.requests; v public.vendor_profiles; v_hard text[]; v_soft text[] := '{}'; v_status text; v_sent integer; v_qh jsonb; v_from integer; v_to integer;
  v_hour integer := extract(hour from timezone('Africa/Lagos', now()))::integer;
begin
  select * into r from public.requests where id = p_request;
  select * into v from public.vendor_profiles where id = p_vendor;
  v_hard := public.supply_hard_stops(p_vendor, p_request);
  if exists (select 1 from public.request_vendor_exclusions x where x.request_id = p_request and x.vendor_profile_id = p_vendor) then v_hard := v_hard || 'buyer_left'::text; end if;
  if exists (select 1 from public.vendor_leads l where l.request_id = p_request and l.vendor_profile_id = p_vendor) then v_hard := v_hard || 'already_sent'::text; end if;
  if not r.category_slug = any (v.category_slugs) then v_soft := v_soft || 'other_category'::text;
  elsif not public.supply_offers_service(p_vendor, p_request) then v_soft := v_soft || 'service'::text; end if;
  if not public.vendor_covers_request_area(v.area_slugs, r.area_slug) then v_soft := v_soft || 'area'::text; end if;
  if exists (select 1 from public.vendor_services vs join public.services s on s.id = vs.service_id join public.request_items i on i.service_slug = s.slug
              where vs.vendor_profile_id = p_vendor and i.request_id = p_request and vs.status = 'paused') then v_soft := v_soft || 'paused'::text; end if;
  if not public.vendor_open_today(v.weekly_hours, v.blackout_dates) then v_soft := v_soft || 'not_open_today'::text; end if;
  select count(*) into v_sent from public.vendor_leads l where l.vendor_profile_id = p_vendor and l.created_at >= date_trunc('day', timezone('utc', now()))
     and (not l.matched_by_team or public.usage_setting('match_counts_allowance', 2) = 2);
  if v_sent >= greatest(coalesce((public.request_outreach_settings() ->> 'dailyLeadCap')::integer, 20), 1) then v_soft := v_soft || 'allowance'::text; end if;
  if exists (select 1 from public.vendor_leads l where l.vendor_profile_id = p_vendor and l.status = 'declined' and l.created_at > timezone('utc', now()) - interval '7 days') then v_soft := v_soft || 'declined_lately'::text; end if;
  select quiet_hours into v_qh from public.notification_preferences where user_id = v.user_id::text;
  v_from := coalesce(nullif(v_qh ->> 'startHour', '')::integer, 21);
  v_to := coalesce(nullif(v_qh ->> 'endHour', '')::integer, 7);
  if (case when v_from > v_to then v_hour >= v_from or v_hour < v_to else v_hour >= v_from and v_hour < v_to end) then v_soft := v_soft || 'quiet_hours'::text; end if;
  if exists (select 1 from public.vendor_whatsapp_links l where l.vendor_profile_id = p_vendor and l.alerts_paused) then v_soft := v_soft || 'alerts_paused'::text; end if;
  return jsonb_build_object('hard', to_jsonb(v_hard), 'soft', to_jsonb(v_soft));
end;
$$;

create function public.admin_match_candidates(p_request uuid, p_related text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r public.requests; m public.manual_matches; v_rows jsonb;
begin
  perform public.supply_staff(array['admin_super', 'admin_operations', 'admin_support']);
  select * into r from public.requests where id = p_request;
  if r.id is null then raise exception 'no_request' using errcode = 'P0002'; end if;
  select * into m from public.manual_matches where request_id = p_request;
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) || x.why order by jsonb_array_length(x.why -> 'hard'), jsonb_array_length(x.why -> 'soft'), x.name), '[]'::jsonb) into v_rows
    from (select v.id, coalesce(nullif(btrim(v.business_name), ''), v.display_name, 'Vendor') as name, public.supply_reasons(p_request, v.id) as why
            from public.vendor_profiles v where v.status::text <> 'draft' and (r.category_slug = any (v.category_slugs) or p_related = any (v.category_slugs))
           order by (v.status = 'approved') desc, public.vendor_covers_request_area(v.area_slugs, r.area_slug) desc, v.created_at limit 100) x;
  return jsonb_build_object('on', public.feature_on('manual_match_enabled'), 'open', exists (select 1 from public.supply_waiting() w where w.request_id = p_request), 'max', public.usage_setting('match_max_vendors', 5),
    'why', public.supply_why(p_request), 'asked_at', m.asked_at, 'note', m.buyer_note, 'due_at', m.due_at, 'matched_at', m.first_match_at, 'vendors', v_rows,
    'reservations', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'prospect', p.ref, 'status', l.status, 'expires_at', l.expires_at) order by l.created_at desc)
                                from public.lead_reservations l join public.prospects p on p.id = l.prospect_id where l.request_id = p_request), '[]'::jsonb));
end;
$$;

create function public.admin_send_match(p_request uuid, p_vendors uuid[], p_reason text, p_widen boolean default false, p_related text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_reason text; v_ids uuid[]; v_id uuid; v_why jsonb; v_res jsonb; v_out jsonb := '[]'::jsonb; v_sent integer := 0;
begin
  perform public.supply_staff(array['admin_super', 'admin_operations', 'admin_support']);
  if not public.feature_on('manual_match_enabled') then raise exception 'switched_off' using errcode = '22023'; end if;
  v_reason := public.request_admin_reason(p_reason, true);
  v_ids := array(select distinct x from unnest(p_vendors) x where x is not null);
  if cardinality(v_ids) = 0 then raise exception 'pick_vendor' using errcode = '22023'; end if;
  if cardinality(v_ids) > public.usage_setting('match_max_vendors', 5) then raise exception 'too_many_vendors' using errcode = '22023'; end if;
  perform 1 from public.requests where id = p_request for update;
  if not found then raise exception 'no_request' using errcode = 'P0002'; end if;
  -- Every vendor is checked before any lead goes out: one that is not allowed stops the whole match.
  foreach v_id in array v_ids loop
    if not exists (select 1 from public.vendor_profiles where id = v_id) then raise exception 'no_vendor' using errcode = 'P0002'; end if;
    v_why := public.supply_reasons(p_request, v_id);
    if jsonb_array_length(v_why -> 'hard') > 0 then raise exception 'not_allowed: %', v_why -> 'hard' ->> 0 using errcode = '22023'; end if;
    if v_why -> 'soft' ? 'area' and not coalesce(p_widen, false) then raise exception 'widen_needed' using errcode = '22023'; end if;
    if v_why -> 'soft' ? 'other_category' and not exists (select 1 from public.vendor_profiles where id = v_id and p_related = any (category_slugs)) then raise exception 'related_needed' using errcode = '22023'; end if;
    if v_why -> 'soft' ? 'service' and p_related is null then raise exception 'related_needed' using errcode = '22023'; end if;
  end loop;
  foreach v_id in array v_ids loop
    v_res := public.supply_send_team_lead(p_request, v_id);
    if (v_res ->> 'ok')::boolean then v_sent := v_sent + 1; else v_out := v_out || jsonb_build_array(jsonb_build_object('id', v_id, 'reason', v_res ->> 'reason')); end if;
  end loop;
  if v_sent > 0 then
    insert into public.manual_matches (request_id, due_at, first_match_at, matched_by) values (p_request, timezone('utc', now()), timezone('utc', now()), auth.uid())
    on conflict (request_id) do update set first_match_at = coalesce(public.manual_matches.first_match_at, excluded.first_match_at), matched_by = coalesce(public.manual_matches.matched_by, excluded.matched_by);
  end if;
  perform public.request_admin_record(p_request, 'admin_action', case when v_sent > 0 then 'done' else 'not_live' end, v_reason,
    jsonb_build_object('action', 'manual_match', 'vendors', to_jsonb(v_ids), 'sent', v_sent, 'widened', coalesce(p_widen, false), 'related', p_related));
  return jsonb_build_object('ok', v_sent > 0, 'sent', v_sent, 'not_sent', v_out);
end;
$$;

/** Nobody to ask yet: keep this request for a prospect. They see nothing until their account is approved. */
create function public.admin_reserve_lead(p_request uuid, p_prospect text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_reason text; p public.prospects;
begin
  perform public.supply_staff(array['admin_super', 'admin_operations']);
  if not public.feature_on('manual_match_enabled') then raise exception 'switched_off' using errcode = '22023'; end if;
  v_reason := public.request_admin_reason(p_reason, true);
  select * into p from public.prospects where ref = upper(btrim(p_prospect));
  if p.id is null then raise exception 'prospect_unknown' using errcode = 'P0002'; end if;
  if p.do_not_contact or p.consent = 'refused' then raise exception 'do_not_contact' using errcode = '22023'; end if;
  if not exists (select 1 from public.supply_waiting() w where w.request_id = p_request) then raise exception 'not_open' using errcode = '22023'; end if;
  if exists (select 1 from public.lead_reservations where request_id = p_request and prospect_id = p.id and status = 'open') then raise exception 'already_reserved' using errcode = '22023'; end if;
  insert into public.lead_reservations (request_id, prospect_id, reason, created_by, expires_at)
  values (p_request, p.id, v_reason, auth.uid(), timezone('utc', now()) + make_interval(days => public.usage_setting('reserve_lead_days', 7)));
  perform public.request_admin_record(p_request, 'admin_action', 'done', v_reason, jsonb_build_object('action', 'lead_reserved', 'prospect', p.ref));
  return jsonb_build_object('ok', true);
end;
$$;

create function public.lead_reservations_run() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; v_res jsonb; v_sent integer := 0; v_ended integer := 0; v_to text;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  for r in select l.id, l.request_id, l.expires_at, v.id as vendor, v.status::text as vendor_status, q.lifecycle::text as lifecycle, q.status::text as status,
                  exists (select 1 from public.missions m join public.bookings b on b.mission_id = m.id where m.request_id = q.id) as booked
             from public.lead_reservations l join public.requests q on q.id = l.request_id join public.prospects p on p.id = l.prospect_id left join public.vendor_profiles v on v.id = p.vendor_profile_id
            where l.status = 'open' limit 500 loop
    v_to := null;
    if r.booked or r.status <> 'active' or r.lifecycle in ('BOOKED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'EXPIRED', 'CANCELLED') then v_to := 'cancelled';
    elsif r.expires_at <= timezone('utc', now()) then v_to := 'expired';
    elsif r.vendor_status = 'approved' and public.feature_on('manual_match_enabled') then
      v_res := public.supply_send_team_lead(r.request_id, r.vendor);
      if (v_res ->> 'ok')::boolean or v_res ->> 'reason' = 'already_sent' then v_to := 'sent'; v_sent := v_sent + 1;
      elsif v_res ->> 'reason' = 'not_open' then v_to := 'cancelled'; end if;
    end if;
    if v_to is not null then
      update public.lead_reservations set status = v_to, ended_at = timezone('utc', now()) where id = r.id;
      if v_to <> 'sent' then v_ended := v_ended + 1; end if;
    end if;
  end loop;
  return jsonb_build_object('sent', v_sent, 'ended', v_ended);
end;
$$;
select pg_temp.patch('public.supply_demand_run()', array[
  $a$  delete from public.supply_rematches where queued_at$a$, $b$  perform public.lead_reservations_run();
  delete from public.supply_rematches where queued_at$b$]);

create function public.admin_match_stats(p_days integer default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_from timestamptz := timezone('utc', now()) - make_interval(days => greatest(least(coalesce(p_days, 30), 365), 1));
begin
  perform public.supply_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  return (select jsonb_build_object('opened', count(*), 'asked', count(*) filter (where asked_at is not null), 'matched', count(*) filter (where first_match_at is not null),
      'hours_to_match', round((percentile_cont(0.5) within group (order by extract(epoch from first_match_at - opened_at) / 3600) filter (where first_match_at is not null))::numeric, 1),
      'got_price', count(*) filter (where first_match_at is not null and exists (select 1 from public.quotes q join public.vendor_leads l on l.id = q.lead_id where l.request_id = m.request_id and l.matched_by_team and q.status <> 'draft')),
      'why', (select coalesce(jsonb_object_agg(x.why, x.n), '{}'::jsonb) from (select public.supply_why(w.request_id) as why, count(*) as n from public.supply_waiting() w where w.vendors = 0 group by 1) x))
    from public.manual_matches m where m.opened_at >= v_from);
end;
$$;

-- The menu number on Requests: people waiting for a match. While the switch is off it stays the count of new requests.
select pg_temp.patch('public.admin_menu_counts()', array[
  $a$      '/supply', (select count(*) from public.recruit_tasks t where t.status = 'open' and t.owner is null));$a$,
  $b$      '/supply', (select count(*) from public.recruit_tasks t where t.status = 'open' and t.owner is null));
    if public.feature_on('manual_match_enabled') and public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
      v_tabs := v_tabs || jsonb_build_object('match', (select count(*) from public.manual_matches m join public.supply_waiting() w on w.request_id = m.request_id where m.first_match_at is null));
    end if;$b$,
  $a$from jsonb_each(v_tabs - 'inbox') e)$a$, $b$from jsonb_each(v_tabs - 'inbox' - 'match') e)$b$]);

revoke all on function public.supply_why(uuid), public.supply_why_counts(text, text, text, date), public.supply_send_team_lead(uuid, uuid), public.manual_match_tell_staff(text, text, text, uuid), public.manual_match_watch(),
  public.supply_reasons(uuid, uuid), public.lead_reservations_run() from public, anon, authenticated;
grant execute on function public.manual_match_watch(), public.lead_reservations_run() to service_role;
revoke all on function public.buyer_match_state(uuid), public.buyer_ask_match(uuid, text), public.admin_match_queue(), public.admin_match_candidates(uuid, text), public.admin_send_match(uuid, uuid[], text, boolean, text),
  public.admin_reserve_lead(uuid, text, text), public.admin_match_stats(integer) from public, anon;
grant execute on function public.buyer_match_state(uuid), public.buyer_ask_match(uuid, text), public.admin_match_queue(), public.admin_match_candidates(uuid, text), public.admin_send_match(uuid, uuid[], text, boolean, text),
  public.admin_reserve_lead(uuid, text, text), public.admin_match_stats(integer) to authenticated;
notify pgrst, 'reload schema';
