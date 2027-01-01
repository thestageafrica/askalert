-- Account states: suspend, ban, restore, appeals, and one feature paused at a time.
-- One guard decides. It is asked by the sign-in state every API call, edge function, file and live update already passes, and by a trigger on
-- each table a paused feature writes to. So an old session, a direct call or a worker cannot go round it.
-- The switch account_enforcement starts OFF: staff can record an action, and nothing is blocked. "Preview" counts what would be blocked.
-- No amount, fee or payment is changed here. A payout of a suspended vendor waits as it is.
-- Down: supabase/rollbacks/20261211000538_account_states.down.sql

insert into public.feature_switches (key, enabled) values ('account_enforcement', false) on conflict (key) do nothing;

create table public.account_states (
  user_id uuid primary key references auth.users (id) on delete cascade,
  state text not null check (state in ('suspended', 'banned')),
  until timestamptz check (state = 'suspended' or until is null),
  reason_category text not null,
  case_id uuid not null,
  payouts_open boolean not null default false,
  set_by uuid,
  set_at timestamptz not null default now()
);

create table public.account_restrictions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  feature text not null check (feature in ('create_request', 'chat', 'upload', 'ask_direct', 'plug', 'prize', 'payouts', 'quotes', 'reviews')),
  reason_category text not null,
  until timestamptz not null,
  case_id uuid not null,
  set_by uuid,
  set_at timestamptz not null default now(),
  lifted_at timestamptz,
  lifted_by uuid
);
create unique index account_restrictions_one_open on public.account_restrictions (user_id, feature) where lifted_at is null;

-- Every action, for good. A row is also the "case" an appeal is about.
create table public.account_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  action text not null check (action in ('restrict', 'unrestrict', 'suspend', 'ban', 'restore', 'payouts_open', 'payouts_wait', 'appeal_upheld', 'appeal_overturned')),
  features text[] not null default '{}',
  reason_category text not null check (reason_category in ('abuse', 'spam', 'fake_details', 'unusual_activity', 'payment_problem', 'rules', 'linked_account', 'mistake', 'resolved', 'appeal', 'other')),
  note text not null default '' check (length(note) <= 500),
  evidence_link text not null default '' check (evidence_link = '' or evidence_link ~ '^(https://|/)\S+$' and length(evidence_link) <= 300),
  until timestamptz,
  case_id uuid,
  actor uuid,
  created_at timestamptz not null default now()
);
create index account_actions_user on public.account_actions (user_id, created_at desc);

create table public.account_appeals (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null unique,
  user_id uuid not null references auth.users (id) on delete cascade,
  body text not null check (length(btrim(body)) between 10 and 1000),
  photos text[] not null default '{}' check (cardinality(photos) <= 3),
  status text not null default 'open' check (status in ('open', 'upheld', 'overturned', 'closed')),
  created_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  answer text not null default '' check (length(answer) <= 500)
);
create index account_appeals_open on public.account_appeals (created_at) where status = 'open';
create index account_appeals_user on public.account_appeals (user_id, created_at desc);

-- What preview would have blocked: a count per person, feature and day.
create table public.account_would_block (
  day date not null default (now() at time zone 'Africa/Lagos')::date,
  user_id uuid not null references auth.users (id) on delete cascade,
  what text not null,
  times integer not null default 1,
  primary key (day, user_id, what)
);

-- One notice per WhatsApp number and case. Nothing is kept about the message.
create table public.account_whatsapp_notices (
  identity_id uuid not null references public.whatsapp_identities (id) on delete cascade,
  case_id uuid not null,
  what text not null default 'account',
  sent_at timestamptz not null default now(),
  primary key (identity_id, case_id, what)
);

do $$
declare t text;
begin
  foreach t in array array['account_states', 'account_restrictions', 'account_actions', 'account_appeals', 'account_would_block', 'account_whatsapp_notices'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('create policy %I on public.%I for all to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end;
$$;

-- ── What applies now ─────────────────────────────────────────────────────────

create function public.account_mode() returns text language sql stable security definer set search_path to 'public' as $$
  select case when public.feature_on('account_enforcement') then 'on'
              when (select value from public.app_settings where key = 'account.enforcement_preview') = 'true'::jsonb then 'preview' else 'off' end;
$$;

-- What staff have decided, whether or not the switch is on. A suspension that has run out is over by itself.
create function public.account_state(p_user uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select coalesce((select state from public.account_states where user_id = p_user and (until is null or until > now())), 'active');
$$;

create function public.account_is_blocked(p_user uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.account_states where user_id = p_user and (until is null or until > now())) and public.feature_on('account_enforcement');
$$;

create function public.account_feature_until(p_user uuid, p_feature text) returns timestamptz language sql stable security definer set search_path to 'public' as $$
  select until from public.account_restrictions where user_id = p_user and feature = p_feature and lifted_at is null and until > now();
$$;

create function public.account_feature_word(p_feature text) returns text language sql immutable set search_path to 'public' as $$
  select case p_feature when 'create_request' then 'Sending requests' when 'chat' then 'Chat messages' when 'upload' then 'Photos and voice notes'
    when 'ask_direct' then 'Asking one vendor' when 'plug' then 'Plug Track' when 'prize' then 'The Prize Draw' when 'payouts' then 'Payouts'
    when 'quotes' then 'Sending quotes' when 'reviews' then 'Reviews' else 'This feature' end;
$$;

create function public.account_reason_word(p_reason text) returns text language sql immutable set search_path to 'public' as $$
  select case p_reason when 'abuse' then 'reports of abuse' when 'spam' then 'too many unwanted messages' when 'fake_details' then 'details that do not check out'
    when 'unusual_activity' then 'unusual activity on your account' when 'payment_problem' then 'a problem with a payment'
    when 'rules' then 'our rules were not followed' when 'linked_account' then 'a link to an account we closed' else 'a check by our team' end;
$$;

-- The one guard. True means go on. It refuses only when the switch is on; in preview it counts.
create function public.account_allows(p_user uuid, p_feature text) returns boolean language plpgsql security definer set search_path to 'public' as $$
declare v_what text; v_mode text;
begin
  if p_user is null then return true; end if;
  v_what := nullif(public.account_state(p_user), 'active');
  if v_what is null and public.account_feature_until(p_user, p_feature) is not null then v_what := 'restricted'; end if;
  if v_what is null then return true; end if;
  v_mode := public.account_mode();
  if v_mode = 'preview' then
    insert into public.account_would_block (user_id, what) values (p_user, p_feature)
    on conflict (day, user_id, what) do update set times = public.account_would_block.times + 1;
  end if;
  return v_mode <> 'on';
end;
$$;

create function public.account_guard(p_user uuid, p_feature text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if public.account_allows(p_user, p_feature) then return; end if;
  if public.account_state(p_user) <> 'active' then raise exception 'account_paused' using errcode = '42501'; end if;
  raise exception 'feature_paused' using errcode = '42501',
    detail = jsonb_build_object('feature', p_feature, 'until', public.account_feature_until(p_user, p_feature))::text;
end;
$$;

-- Each table a paused feature writes to asks the guard. The argument names the feature, the column (or rule) that holds the person.
create function public.account_guard_row() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_user uuid; v_row jsonb := to_jsonb(new);
begin
  case tg_argv[1]
    when 'message' then
      if new.sender_role not in ('buyer', 'vendor') then return new; end if;
      select coalesce(cp.user_id, vp.user_id) into v_user from public.conversations c
        join public.conversation_participants cp on cp.conversation_id = c.id and cp.role = new.sender_role
        left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
       where c.id = new.conversation_id and c.kind = 'buyer_vendor' limit 1;
    when 'request' then
      select buyer_user_id into v_user from public.requests where id = (v_row ->> 'request_id')::uuid;
    when 'vendor' then
      select user_id into v_user from public.vendor_profiles where id = (v_row ->> 'vendor_profile_id')::uuid;
    else v_user := nullif(v_row ->> tg_argv[1], '')::uuid;
  end case;
  perform public.account_guard(v_user, tg_argv[0]);
  return new;
end;
$$;
create trigger account_guard before insert on public.requests for each row execute function public.account_guard_row('create_request', 'buyer_user_id');
create trigger account_guard before insert on public.messages for each row execute function public.account_guard_row('chat', 'message');
create trigger account_guard before insert on public.chat_attachments for each row execute function public.account_guard_row('upload', 'uploader_user_id');
create trigger account_guard before insert on public.message_media for each row execute function public.account_guard_row('upload', 'uploaded_by');
create trigger account_guard before insert on public.vendor_portfolio for each row execute function public.account_guard_row('upload', 'vendor');
create trigger account_guard before insert on public.request_direct_vendors for each row execute function public.account_guard_row('ask_direct', 'request');
create trigger account_guard before insert on public.quotes for each row execute function public.account_guard_row('quotes', 'vendor');
create trigger account_guard before insert on public.reviews for each row execute function public.account_guard_row('reviews', 'buyer_user_id');

-- A payout waits: its amount, fee and date stay as they are. Staff may open the payouts of a suspended vendor without giving the account back.
create function public.account_payouts_wait(p_vendor uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.feature_on('account_enforcement') and exists (
    select 1 from public.vendor_profiles vp left join public.account_states s on s.user_id = vp.user_id and (s.until is null or s.until > now())
     where vp.id = p_vendor and (s.user_id is not null and not s.payouts_open or s.user_id is null and public.account_feature_until(vp.user_id, 'payouts') is not null));
$$;
create function public.account_payout_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.status = 'processing' and old.status = 'pending' and public.account_payouts_wait(new.vendor_profile_id) then
    raise exception 'vendor_suspended' using errcode = 'AA002';
  end if;
  return new;
end;
$$;
create trigger account_payout_guard before update of status on public.payouts for each row execute function public.account_payout_guard();

-- A vendor whose account is stopped gets no leads and is not found.
create function public.account_vendor_open(p_user uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select not public.account_is_blocked(p_user);
$$;

-- ── Sign-in and API ──────────────────────────────────────────────────────────

select public.migration_patch('538', 'public.second_step_state(uuid, uuid, text, boolean)', array[
  $o$as frozen)$o$, $n$as frozen, public.account_is_blocked(p_user_id) as stopped)$n$,
  $o$'ok', not frozen and ($o$, $n$'ok', not frozen and not stopped and ($n$,
  $o$when frozen then 'frozen'$o$, $n$when frozen then 'frozen' when stopped then 'account'$n$]);
select public.migration_patch('538', 'public.request_second_step()', array[
  $o$'/rpc/admin_accept_invitation') then$o$, $n$'/rpc/admin_accept_invitation', '/rpc/my_account_state', '/rpc/my_appeal_send') then$n$]);

-- The person's own view, in plain words. It works while everything else is closed, so it shows nothing but the case.
create function public.my_account_state() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_uid uuid := auth.uid(); s public.account_states; v_on boolean := public.feature_on('account_enforcement');
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if v_on then select * into s from public.account_states where user_id = v_uid and (until is null or until > now()); end if;
  return jsonb_build_object('state', coalesce(s.state, 'active'), 'case_id', s.case_id, 'reason', case when s.user_id is not null then public.account_reason_word(s.reason_category) end,
    'since', s.set_at, 'until', s.until,
    'appeal', (select jsonb_build_object('status', a.status, 'sent_at', a.created_at, 'decided_at', a.decided_at, 'answer', a.answer) from public.account_appeals a where a.case_id = s.case_id),
    'restrictions', case when v_on then coalesce((select jsonb_agg(jsonb_build_object('feature', r.feature, 'name', public.account_feature_word(r.feature), 'until', r.until, 'case_id', r.case_id,
         'reason', public.account_reason_word(r.reason_category),
         'appeal', (select jsonb_build_object('status', a.status, 'sent_at', a.created_at, 'decided_at', a.decided_at, 'answer', a.answer) from public.account_appeals a where a.case_id = r.case_id)) order by r.set_at)
       from public.account_restrictions r where r.user_id = v_uid and r.lifted_at is null and r.until > now()), '[]'::jsonb) else '[]'::jsonb end);
end;
$$;

create function public.my_appeal_send(p_case uuid, p_body text, p_photos text[] default '{}') returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_uid uuid := auth.uid(); v_body text := btrim(coalesce(p_body, '')); v_photos text[] := coalesce(p_photos, '{}'); v_id uuid; p text;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not exists (select 1 from public.account_states where user_id = v_uid and case_id = p_case and (until is null or until > now()))
     and not exists (select 1 from public.account_restrictions where user_id = v_uid and case_id = p_case and lifted_at is null and until > now()) then
    raise exception 'case_closed' using errcode = '22023';
  end if;
  if length(v_body) not between 10 and 1000 then raise exception 'appeal_length' using errcode = '22023'; end if;
  if cardinality(v_photos) > 3 then raise exception 'appeal_photos' using errcode = '22023'; end if;
  foreach p in array v_photos loop
    if p !~ ('^' || v_uid::text || '/[0-9a-f-]{36}\.(jpg|png|webp)$') then raise exception 'appeal_photos' using errcode = '22023'; end if;
  end loop;
  insert into public.account_appeals (case_id, user_id, body, photos) values (p_case, v_uid, v_body, v_photos) on conflict (case_id) do nothing returning id into v_id;
  if v_id is null then raise exception 'appeal_exists' using errcode = '22023'; end if;
  perform public.notify_admins(p_type => 'system', p_title => 'A new appeal', p_body => 'Someone asked us to look again at an action on their account.', p_deep_link => '/appeals/',
    p_dedupe_key => 'appeal:' || v_id::text, p_audience => 'role', p_audience_role => 'admin_support');
  return jsonb_build_object('ok', true);
end;
$$;

-- Photos of an appeal: a private box. The person writes in their own folder while a case is open; staff who answer appeals read.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('appeal-photos', 'appeal-photos', false, 3145728, array['image/jpeg', 'image/png', 'image/webp']) on conflict (id) do nothing;
create function public.appeal_photo_ok(p_name text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null and split_part(p_name, '/', 1) = auth.uid()::text and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp)$'
     and (exists (select 1 from public.account_states where user_id = auth.uid() and (until is null or until > now()))
          or exists (select 1 from public.account_restrictions where user_id = auth.uid() and lifted_at is null and until > now()))
     and (select count(*) from storage.objects o where o.bucket_id = 'appeal-photos' and o.name like auth.uid()::text || '/%') < 12;
$$;
create policy appeal_photos_send on storage.objects for insert to authenticated with check (bucket_id = 'appeal-photos' and public.appeal_photo_ok(name));
create policy appeal_photos_staff on storage.objects for select to authenticated using (bucket_id = 'appeal-photos' and public.has_admin_role(array['admin_super', 'admin_support', 'admin_operations']));
drop policy if exists second_step_required on storage.objects;
create policy second_step_required on storage.objects as restrictive for all to authenticated
  using (public.second_step_ok()) with check (public.second_step_ok() or bucket_id = 'appeal-photos');

-- ── Staff ────────────────────────────────────────────────────────────────────

-- Who may do what. Support: restrict up to 30 days, suspend up to 7, restore, and appeals, never a ban.
create function public.account_staff_check(p_user uuid, p_action text, p_until timestamptz) returns void language plpgsql stable security definer set search_path to 'public' as $$
declare v_super boolean := public.has_admin_role(array['admin_super']);
begin
  if not v_super and not public.has_admin_role(array['admin_support']) then raise exception 'not_authorised' using errcode = '42501'; end if;
  if p_user = auth.uid() then raise exception 'not_yourself' using errcode = '22023'; end if;
  if exists (select 1 from public.user_roles where user_id = p_user and status = 'active' and role like 'admin\_%') then raise exception 'staff_account' using errcode = '22023'; end if;
  if v_super then return; end if;
  if p_action in ('ban', 'payouts') or public.account_state(p_user) = 'banned' then raise exception 'super_admin_required' using errcode = '42501'; end if;
  if p_action = 'suspend' and (p_until is null or p_until > now() + interval '7 days 1 hour') or p_action = 'restrict' and p_until > now() + interval '30 days 1 hour' then
    raise exception 'too_long_for_role' using errcode = '42501';
  end if;
end;
$$;

create function public.account_tell(p_user uuid, p_title text, p_body text, p_key text) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_mode text := case when exists (select 1 from public.vendor_profiles where user_id = p_user) then 'vendor' else 'buyer' end;
begin
  -- While the switch is off nothing has changed for the person, so nothing is said.
  if not public.feature_on('account_enforcement') then return; end if;
  perform public.notify(p_user::text, v_mode, 'account.notice', jsonb_build_object('title', p_title, 'body', p_body), case v_mode when 'vendor' then '/vendor/account/' else '/app/account/' end, p_key);
  insert into public.plan_notices (user_id, mode, kind, dedupe_key, title, body, path, email_status)
  values (p_user, v_mode, 'account', p_key, p_title, p_body, case v_mode when 'vendor' then '/vendor/account/' else '/app/account/' end, 'queued') on conflict (dedupe_key) do nothing;
  -- The answer to an appeal also goes to WhatsApp, only inside the 24 hours after the person's own message.
  if p_key like 'appeal_done:%' then perform public.club_whatsapp_in_window(p_user, p_title || '. ' || p_body, p_key, null); end if;
end;
$$;

create function public.account_act(p_user uuid, p_action text, p_features text[], p_reason text, p_note text, p_link text, p_until timestamptz, p_actor uuid) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid; f text; v_day text := to_char(p_until at time zone 'Africa/Lagos', 'FMDD FMMonth YYYY');
begin
  perform pg_advisory_xact_lock(hashtext('account:' || p_user::text));
  insert into public.account_actions (user_id, action, features, reason_category, note, evidence_link, until, actor)
  values (p_user, p_action, coalesce(p_features, '{}'), p_reason, left(btrim(coalesce(p_note, '')), 500), coalesce(p_link, ''), p_until, p_actor) returning id into v_id;
  update public.account_actions set case_id = case when p_action in ('restrict', 'suspend', 'ban') then v_id end where id = v_id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(p_actor::text, 'system'), 'account_' || p_action, 'account_actions', p_user, jsonb_build_object('action_id', v_id, 'reason', p_reason, 'until', p_until, 'features', coalesce(p_features, '{}')));
  if p_action = 'restrict' then
    foreach f in array p_features loop
      update public.account_restrictions set lifted_at = now(), lifted_by = p_actor where user_id = p_user and feature = f and lifted_at is null;
      insert into public.account_restrictions (user_id, feature, reason_category, until, case_id, set_by) values (p_user, f, p_reason, p_until, v_id, p_actor);
    end loop;
    perform public.account_tell(p_user, 'A feature is paused on your account',
      (select string_agg(public.account_feature_word(x), ', ') from unnest(p_features) x) || ' paused until ' || v_day || '. You can ask us to look again.', 'account:' || v_id);
  elsif p_action in ('suspend', 'ban') then
    insert into public.account_states (user_id, state, until, reason_category, case_id, set_by) values (p_user, case p_action when 'ban' then 'banned' else 'suspended' end, p_until, p_reason, v_id, p_actor)
    on conflict (user_id) do update set state = excluded.state, until = excluded.until, reason_category = excluded.reason_category, case_id = excluded.case_id, payouts_open = false, set_by = excluded.set_by, set_at = now();
    perform public.account_tell(p_user, case p_action when 'ban' then 'Your account is closed' else 'Your account is suspended' end,
      'Reason: ' || public.account_reason_word(p_reason) || '. ' || case when p_until is null then '' else 'Until ' || v_day || '. ' end || 'Sign in to ask us to look again.', 'account:' || v_id);
    -- Every open session ends now. A token already in use is refused by the guard until it runs out.
    if public.feature_on('account_enforcement') then perform public.account_revoke_access(p_user); end if;
  elsif p_action = 'restore' then
    delete from public.account_states where user_id = p_user;
    update public.account_restrictions set lifted_at = now(), lifted_by = p_actor where user_id = p_user and lifted_at is null;
    update public.account_appeals set status = 'closed', decided_by = p_actor, decided_at = now() where user_id = p_user and status = 'open';
    perform public.account_tell(p_user, 'Your account is back', 'You can use every part of AskAlert again.', 'account:' || v_id);
  end if;
  return v_id;
end;
$$;

create function public.admin_account_action(p_user_id uuid, p_action text, p_reason text, p_note text default '', p_days integer default null, p_features text[] default '{}', p_link text default '')
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_until timestamptz := case when p_days is not null then now() + make_interval(days => p_days) end; v_features text[] := coalesce(p_features, '{}'); v_id uuid;
begin
  perform public.account_staff_check(null, 'any', null);
  if p_action is null or p_action not in ('restrict', 'suspend', 'ban', 'restore') then raise exception 'action_invalid' using errcode = '22023'; end if;
  perform public.account_staff_check(p_user_id, p_action, v_until);
  if not exists (select 1 from auth.users where id = p_user_id) then raise exception 'person_not_found' using errcode = '22023'; end if;
  if p_reason is null or p_reason not in ('abuse', 'spam', 'fake_details', 'unusual_activity', 'payment_problem', 'rules', 'linked_account', 'mistake', 'resolved', 'other')
     or (p_action = 'restore') <> (p_reason in ('mistake', 'resolved')) and p_reason <> 'other' then raise exception 'reason_invalid' using errcode = '22023'; end if;
  if p_reason = 'other' and length(btrim(coalesce(p_note, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  if p_days is not null and p_days not between 1 and 365 then raise exception 'days_invalid' using errcode = '22023'; end if;
  if p_action = 'restrict' and (p_days is null or cardinality(v_features) = 0) then raise exception 'choose_features' using errcode = '22023'; end if;
  if p_action = 'restrict' and exists (select 1 from unnest(v_features) x where x not in ('create_request', 'chat', 'upload', 'ask_direct', 'plug', 'prize', 'payouts', 'quotes', 'reviews')) then
    raise exception 'choose_features' using errcode = '22023';
  end if;
  if p_action = 'restore' and public.account_state(p_user_id) = 'active'
     and not exists (select 1 from public.account_restrictions where user_id = p_user_id and lifted_at is null and until > now()) then raise exception 'nothing_to_restore' using errcode = '22023'; end if;
  v_id := public.account_act(p_user_id, p_action, case when p_action = 'restrict' then v_features end, p_reason, p_note, p_link,
    case when p_action in ('restrict', 'suspend') then v_until end, auth.uid());
  return jsonb_build_object('ok', true, 'case_id', v_id, 'enforced', public.feature_on('account_enforcement'));
end;
$$;

create function public.admin_lift_restriction(p_restriction uuid, p_note text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare r public.account_restrictions;
begin
  perform public.account_staff_check(null, 'any', null);
  select * into r from public.account_restrictions where id = p_restriction and lifted_at is null for update;
  if r.id is null then raise exception 'restriction_not_found' using errcode = '22023'; end if;
  perform public.account_staff_check(r.user_id, 'unrestrict', null);
  if length(btrim(coalesce(p_note, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  perform public.account_act(r.user_id, 'unrestrict', array[r.feature], 'resolved', p_note, '', null, auth.uid());
  update public.account_restrictions set lifted_at = now(), lifted_by = auth.uid() where id = r.id;
  if not exists (select 1 from public.account_restrictions where case_id = r.case_id and lifted_at is null) then
    update public.account_appeals set status = 'closed', decided_by = auth.uid(), decided_at = now() where case_id = r.case_id and status = 'open';
  end if;
  perform public.account_tell(r.user_id, 'A feature is back', public.account_feature_word(r.feature) || ' is open on your account again.', 'account_lift:' || r.id);
  return jsonb_build_object('ok', true);
end;
$$;

-- A stopped vendor's payouts wait until a super admin says they may go. It moves no money itself: the usual payout steps still decide.
create function public.admin_account_payouts(p_user_id uuid, p_open boolean, p_note text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.account_staff_check(p_user_id, 'payouts', null);
  if length(btrim(coalesce(p_note, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  update public.account_states set payouts_open = coalesce(p_open, false) where user_id = p_user_id;
  if not found then raise exception 'nothing_to_restore' using errcode = '22023'; end if;
  perform public.account_act(p_user_id, case when p_open then 'payouts_open' else 'payouts_wait' end, '{}', 'other', p_note, '', null, auth.uid());
  return jsonb_build_object('ok', true);
end;
$$;

create function public.admin_account_view(p_user_id uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare s public.account_states; v_vendor uuid; v_super boolean := public.has_admin_role(array['admin_super']);
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_finance', 'admin_readonly']) then raise exception 'not_authorised' using errcode = '42501'; end if;
  select * into s from public.account_states where user_id = p_user_id and (until is null or until > now());
  select id into v_vendor from public.vendor_profiles where user_id = p_user_id;
  return jsonb_build_object('mode', public.account_mode(), 'state', coalesce(s.state, 'active'), 'until', s.until, 'since', s.set_at, 'reason', s.reason_category, 'payouts_open', coalesce(s.payouts_open, false),
    'can_act', v_super or public.has_admin_role(array['admin_support']), 'can_ban', v_super,
    'staff', exists (select 1 from public.user_roles where user_id = p_user_id and status = 'active' and role like 'admin\_%'),
    'restrictions', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'feature', r.feature, 'until', r.until, 'reason', r.reason_category, 'by', public.account_actor(r.set_by)) order by r.set_at desc)
       from public.account_restrictions r where r.user_id = p_user_id and r.lifted_at is null and r.until > now()), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(h.x) from (select jsonb_build_object('id', a.id, 'action', a.action, 'features', a.features, 'reason', a.reason_category, 'note', a.note, 'link', a.evidence_link,
         'until', a.until, 'at', a.created_at, 'by', public.account_actor(a.actor)) x from public.account_actions a where a.user_id = p_user_id order by a.created_at desc limit 50) h), '[]'::jsonb),
    'appeal', (select jsonb_build_object('id', a.id, 'at', a.created_at) from public.account_appeals a where a.user_id = p_user_id and a.status = 'open' order by a.created_at limit 1),
    'would_block', coalesce((select sum(times) from public.account_would_block where user_id = p_user_id and day > current_date - 30), 0),
    -- What staff must finish by hand while the account is stopped.
    'open_bookings', coalesce((select jsonb_agg(b.x) from (select jsonb_build_object('id', b.id, 'status', b.status, 'side', case when b.buyer_user_id = p_user_id then 'buyer' else 'vendor' end, 'at', b.created_at) x
       from public.bookings b where (b.buyer_user_id = p_user_id or b.vendor_profile_id = v_vendor) and b.status::text not in ('completed', 'cancelled', 'expired', 'refunded') order by b.created_at desc limit 20) b), '[]'::jsonb),
    'waiting_payouts', (select jsonb_build_object('count', count(*), 'amount_minor', coalesce(sum(amount_minor), 0)) from public.payouts where vendor_profile_id = v_vendor and status = 'pending'),
    'open_refunds', (select count(*) from public.refunds r join public.payments p on p.id = r.payment_id join public.bookings b on b.id = p.booking_id
       where (b.buyer_user_id = p_user_id or b.vendor_profile_id = v_vendor) and r.status in ('pending', 'processing')));
end;
$$;

create function public.account_actor(p_actor uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select case when p_actor is null then 'AskAlert' else coalesce((select case role when 'admin_super' then 'Super admin' when 'admin_support' then 'Support' when 'admin_operations' then 'Operations' else 'Staff' end
    from public.user_roles where user_id = p_actor and role like 'admin\_%' order by role = 'admin_super' desc limit 1), 'Staff') end;
$$;

create function public.admin_appeals(p_status text default 'open') returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_finance', 'admin_readonly']) then raise exception 'not_authorised' using errcode = '42501'; end if;
  return jsonb_build_object('open', (select count(*) from public.account_appeals where status = 'open'),
    'can_decide', public.has_admin_role(array['admin_super', 'admin_support']), 'can_overturn_ban', public.has_admin_role(array['admin_super']),
    'rows', coalesce((select jsonb_agg(q.x) from (
      select jsonb_build_object('id', a.id, 'user_id', a.user_id, 'body', a.body, 'photos', a.photos, 'status', a.status, 'sent_at', a.created_at, 'decided_at', a.decided_at, 'answer', a.answer,
        'by', case when a.decided_at is not null then public.account_actor(a.decided_by) end,
        'action', c.action, 'features', c.features, 'reason', c.reason_category, 'note', c.note, 'until', c.until, 'actioned_at', c.created_at,
        'earlier', (select count(*) from public.account_actions h where h.user_id = a.user_id and h.action in ('restrict', 'suspend', 'ban') and h.id <> c.id)) x
        from public.account_appeals a join public.account_actions c on c.id = a.case_id
       where case when p_status = 'open' then a.status = 'open' else a.status <> 'open' end
       order by case when p_status = 'open' then a.created_at end, a.decided_at desc limit 50) q), '[]'::jsonb));
end;
$$;

create function public.admin_decide_appeal(p_appeal uuid, p_overturn boolean, p_answer text, p_note text default '') returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare a public.account_appeals; c public.account_actions; v_answer text := left(btrim(coalesce(p_answer, '')), 500);
begin
  perform public.account_staff_check(null, 'any', null);
  select * into a from public.account_appeals where id = p_appeal for update;
  if a.id is null then raise exception 'appeal_not_found' using errcode = '22023'; end if;
  select * into c from public.account_actions where id = a.case_id;
  perform public.account_staff_check(a.user_id, case when c.action = 'ban' then 'ban' else 'restore' end, null);
  if a.status <> 'open' then raise exception 'appeal_closed' using errcode = '22023'; end if;
  if length(v_answer) < 10 then raise exception 'answer_required' using errcode = '22023'; end if;
  update public.account_appeals set status = case when p_overturn then 'overturned' else 'upheld' end, decided_by = auth.uid(), decided_at = now(), answer = v_answer where id = a.id;
  if p_overturn then
    if c.action = 'restrict' then
      update public.account_restrictions set lifted_at = now(), lifted_by = auth.uid() where case_id = a.case_id and lifted_at is null;
    else
      delete from public.account_states where user_id = a.user_id and case_id = a.case_id;
    end if;
  end if;
  perform public.account_act(a.user_id, case when p_overturn then 'appeal_overturned' else 'appeal_upheld' end, c.features, 'appeal', p_note, '', null, auth.uid());
  perform public.account_tell(a.user_id, case when p_overturn then 'We changed our decision' else 'We looked at your appeal' end, v_answer, 'appeal_done:' || a.id);
  return jsonb_build_object('ok', true);
end;
$$;

create function public.admin_account_mode() returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_finance', 'admin_readonly']) then raise exception 'not_authorised' using errcode = '42501'; end if;
  return jsonb_build_object('mode', public.account_mode(), 'would_block', coalesce((select jsonb_agg(jsonb_build_object('what', w.what, 'times', w.times, 'people', w.people)) from
    (select what, sum(times) as times, count(distinct user_id) as people from public.account_would_block where day > current_date - 30 group by what order by 2 desc) w), '[]'::jsonb));
end;
$$;

create function public.admin_set_account_preview(p_preview boolean, p_reason text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super']) then raise exception 'super_admin_required' using errcode = '42501'; end if;
  if p_preview is null or length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  insert into public.app_settings (key, value) values ('account.enforcement_preview', to_jsonb(p_preview))
  on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'account_preview_changed', 'app_settings', null, jsonb_build_object('on', p_preview, 'reason', left(btrim(p_reason), 200)));
  return public.admin_account_mode();
end;
$$;

-- ── Where the state is read ──────────────────────────────────────────────────

select public.migration_patch('538', 'public.ask_vendor_open(uuid, uuid)', array[
  $o$v.status = 'approved'$o$, $n$v.status = 'approved' and public.account_vendor_open(v.user_id)$n$]);
select public.migration_patch('538', 'public.direct_vendor_open(uuid, uuid)', array[
  $o$v.status = 'approved'$o$, $n$v.status = 'approved' and public.account_vendor_open(v.user_id)$n$]);
select public.migration_patch('538', 'public.request_run_matching(uuid)', array[
  $o$     where vp.status = 'approved'
       and v_r.category_slug$o$, $n$     where vp.status = 'approved' and public.account_vendor_open(vp.user_id)
       and v_r.category_slug$n$]);
select public.migration_patch('538', 'public.create_vendor_lead(uuid, uuid, text, jsonb, uuid, uuid, timestamp with time zone)', array[
  $o$vp.status::text = 'approved'$o$, $n$vp.status::text = 'approved' and public.account_vendor_open(vp.user_id)$n$]);
select public.migration_patch('538', 'public.supply_hard_stops(uuid, uuid)', array[
  $o$case when vp.status = 'suspended' then$o$, $n$case when vp.status = 'suspended' or not public.account_vendor_open(vp.user_id) then$n$]);
select public.migration_patch('538', 'public.plug_caller(text)', array[
  $o$  return v_uid;$o$, $n$  perform public.account_guard(v_uid, 'plug');
  return v_uid;$n$]);
-- The account check can write a row in preview, and the API refuses a write from a function marked as read-only.
alter function public.plug_caller(text) volatile;
alter function public.my_plug_banner(text) volatile;
select public.migration_patch('538', 'public.plug_attach(uuid, plug_codes, text, text, uuid)', array[
  $o$p_code.user_id = p_user then return 'invalid'$o$, $n$p_code.user_id = p_user or not public.account_allows(p_user, 'plug') or not public.account_allows(p_code.user_id, 'plug') then return 'invalid'$n$]);
-- A paused person keeps the tickets they have. They get no new one until the pause ends.
select public.migration_patch('538', 'public.prize_refresh(uuid, uuid, boolean)', array[
  $o$  if p_final or not v_ok then return; end if;$o$, $n$  if p_final or not v_ok or not public.account_allows(p_user, 'prize') then return; end if;$n$]);
select public.migration_patch('538', 'public.my_prize_free_entry(uuid, boolean, integer)', array[
  $o$  if not public.prize_eligible(v_uid, c) then$o$, $n$  perform public.account_guard(v_uid, 'prize');
  if not public.prize_eligible(v_uid, c) then$n$]);
select public.migration_patch('538', 'public.whatsapp_relay_inbound(uuid, text, text, uuid)', array[
  $o$'chat_sender_paused') then sqlerrm$o$, $n$'chat_sender_paused', 'feature_paused', 'account_paused') then sqlerrm$n$]);

-- A WhatsApp message from a stopped account: one notice for each case, then silence. No request, no relay. STOP and signing in still work.
create function public.account_whatsapp_check(p_identity uuid) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_user uuid; s public.account_states;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service_role_only' using errcode = '42501'; end if;
  if not public.feature_on('account_enforcement') then return null; end if;
  select coalesce(wi.user_id, (select vp.user_id from public.vendor_whatsapp_links l join public.vendor_profiles vp on vp.id = l.vendor_profile_id where l.identity_id = wi.id and vp.user_id is not null limit 1))
    into v_user from public.whatsapp_identities wi where wi.id = p_identity;
  select * into s from public.account_states where user_id = v_user and (until is null or until > now());
  if s.user_id is null then return null; end if;
  insert into public.account_whatsapp_notices (identity_id, case_id) values (p_identity, s.case_id) on conflict do nothing;
  if not found then return jsonb_build_object('state', s.state); end if;
  return jsonb_build_object('state', s.state, 'notice', case when s.state = 'banned' then 'Your AskAlert account is closed, so we cannot help here. To ask us to look again, sign in to AskAlert in the app.'
    else 'Your AskAlert account is suspended' || case when s.until is null then '' else ' until ' || to_char(s.until at time zone 'Africa/Lagos', 'FMDD FMMonth YYYY') end
      || ', so this message was not passed on. To ask us to look again, sign in to AskAlert in the app.' end);
end;
$$;

insert into public.notification_templates (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values ('account.notice', null, '{{title}}', '{{body}}', '/app/account/', '["in_app","push","email"]'::jsonb, null) on conflict do nothing;

-- News about the person's own account goes out with the plan emails: day or night, and no setting turns it off.
alter table public.plan_notices drop constraint plan_notices_kind_check;
alter table public.plan_notices add constraint plan_notices_kind_check check (kind in ('reminder', 'nudge', 'receipt', 'recruiter', 'account'));
select public.migration_patch('538', 'public.plan_claim_emails(integer)', array[$o$kind = 'receipt' or$o$, $n$kind in ('receipt', 'account') or$n$]);

-- Preview counts are for a trial, not for ever.
create function public.account_cleanup() returns integer language plpgsql security definer set search_path to 'public' as $$
declare n integer;
begin
  delete from public.account_would_block where day < current_date - 90;
  get diagnostics n = row_count;
  return n;
end;
$$;
do $$
begin
  perform cron.schedule('askalert-account-cleanup', '20 3 * * 0', $job$select public.account_cleanup();$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['account_mode()', 'account_state(uuid)', 'account_is_blocked(uuid)', 'account_feature_until(uuid, text)', 'account_feature_word(text)', 'account_reason_word(text)', 'account_allows(uuid, text)',
    'account_guard(uuid, text)', 'account_guard_row()', 'account_payouts_wait(uuid)', 'account_payout_guard()', 'account_vendor_open(uuid)', 'account_staff_check(uuid, text, timestamptz)', 'account_tell(uuid, text, text, text)',
    'account_act(uuid, text, text[], text, text, text, timestamptz, uuid)', 'account_actor(uuid)', 'account_whatsapp_check(uuid)', 'account_cleanup()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['my_account_state()', 'my_appeal_send(uuid, text, text[])', 'appeal_photo_ok(text)', 'admin_account_action(uuid, text, text, text, integer, text[], text)', 'admin_lift_restriction(uuid, text)',
    'admin_account_payouts(uuid, boolean, text)', 'admin_account_view(uuid)', 'admin_appeals(text)', 'admin_decide_appeal(uuid, boolean, text, text)', 'admin_account_mode()', 'admin_set_account_preview(boolean, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end;
$$;
