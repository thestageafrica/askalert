-- 541: Admin, Mail (H5): staff write an email to one person, a few people, or an audience. Off by default.
-- An account message goes only to people with an account and has no unsubscribe link. Offers and news go only to people who accept them.

insert into public.feature_switches (key, enabled, reason) values ('admin_mail_enabled', false, 'Built off (H5)') on conflict (key) do nothing;
-- Resend's free plan allows 100 emails a day and 3,000 a month, for every kind of email together. 40 a day leaves most of it for sign-in codes and receipts.
insert into public.app_settings (key, value) values ('admin_mail', '{"daily_cap": 40, "staff_hour": 30, "address": ""}') on conflict (key) do nothing;

create table public.mail_templates (
  id uuid primary key default gen_random_uuid(), name text not null unique check (length(name) between 2 and 60), subject text not null check (length(subject) between 1 and 120), body text not null check (length(body) between 1 and 20000),
  category text not null check (category in ('account', 'offer')), created_by uuid, updated_at timestamptz not null default now()
);
create table public.mails (
  id uuid primary key default gen_random_uuid(), subject text not null check (length(subject) between 1 and 120), body text not null check (length(body) between 1 and 20000), category text not null check (category in ('account', 'offer')),
  audience jsonb not null, is_test boolean not null default false, status text not null default 'scheduled' check (status in ('scheduled', 'sending', 'sent', 'cancelled')), starts_at timestamptz not null default now(),
  cursor_id uuid, filled boolean not null default false, planned integer not null default 0, created_by uuid, created_at timestamptz not null default now()
);
create index mails_list_idx on public.mails (created_at desc) where not is_test;
create index mails_open_idx on public.mails (starts_at) where status in ('scheduled', 'sending');
create table public.mail_recipients (
  id uuid primary key default gen_random_uuid(), mail_id uuid not null references public.mails (id) on delete cascade, user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'skipped', 'bounced')), reason text not null default '' check (length(reason) <= 60), attempts integer not null default 0,
  provider_id text, claimed_at timestamptz, sent_at timestamptz, checked_at timestamptz, created_at timestamptz not null default now(), unique (mail_id, user_id)
);
create index mail_recipients_queue_idx on public.mail_recipients (created_at) where status in ('queued', 'sending');
create index mail_recipients_person_idx on public.mail_recipients (user_id, created_at desc);
create index mail_recipients_sent_idx on public.mail_recipients (sent_at) where sent_at is not null;
create index mail_recipients_mail_idx on public.mail_recipients (mail_id, status);
do $$
declare t text;
begin
  foreach t in array array['mail_templates', 'mails', 'mail_recipients'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('create policy %I on public.%I for all to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end;
$$;

-- The same checks as in the editor, so a direct call cannot get around them. Null when the text is fine. Also used for posts (542).
create function public.rich_text_problem(p_text text, p_kind text) returns text language plpgsql immutable set search_path to 'public' as $$
declare m text[];
begin
  if p_text ~* '\m(escrow|held|holds?|holding|protected funds?|release funds?|safekeeping|paystack)\M' then return 'word_not_allowed'; end if;
  for m in select regexp_matches(p_text, '(!?)\[[^\n]*?\]\(([^()\s]*)\)', 'g') loop
    if m[1] = '!' then
      if m[2] !~ ('^' || p_kind || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$') then return 'image_not_ours'; end if;
    elsif m[2] !~* '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}([/?#][^\s<>"''\\]*)?$' and (m[2] !~ '^/[A-Za-z0-9._~/?=&#%-]*$' or m[2] like '//%') then return 'link_invalid';
    end if;
  end loop;
  if p_kind = 'mail' then
    for m in select regexp_matches(p_text, '\{([a-z_]{2,30})\}', 'g') loop
      if m[1] not in ('first_name', 'user_id') then return 'field_unknown'; end if;
    end loop;
  end if;
  return null;
end;
$$;

create function public.mail_staff() returns void language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then raise exception 'not_authorised' using errcode = '42501'; end if;
end;
$$;
create function public.mail_setting(p_key text, p_default integer) returns integer language sql stable security definer set search_path to 'public' as $$
  select coalesce((select (value ->> p_key)::integer from public.app_settings where key = 'admin_mail'), p_default);
$$;
create function public.mail_sent_today() returns integer language sql stable security definer set search_path to 'public' as $$
  select count(*)::integer from public.mail_recipients where sent_at >= (date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos');
$$;
-- Why a person gets nothing. Null when they may get it. An account message reaches a stopped account too: that is often what it is about.
create function public.mail_blocked(p_user uuid, p_category text) returns text language sql stable security definer set search_path to 'public' as $$
  select case
    when not exists (select 1 from public.profiles p join auth.users u on u.id = p.id where p.id = p_user and p.deleted_at is null and coalesce(u.email, '') like '%@%') then 'no_email'
    when p_category = 'offer' and public.account_state(p_user) <> 'active' then 'account_stopped'
    when p_category = 'offer' and not public.accepts_offers_by_email(p_user) then 'no_offers' end;
$$;

create function public.admin_mail_home(p_status text default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then raise exception 'not_authorised' using errcode = '42501'; end if;
  return jsonb_build_object('on', public.feature_on('admin_mail_enabled'), 'can_write', public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']), 'can_offer', public.has_admin_role(array['admin_super', 'admin_operations']), 'super', public.has_admin_role(array['admin_super']),
    'settings', (select value from public.app_settings where key = 'admin_mail'), 'sent_today', public.mail_sent_today(), 'queued', (select count(*) from public.mail_recipients where status in ('queued', 'sending')),
    'templates', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'subject', t.subject, 'body', t.body, 'category', t.category) order by t.name) from public.mail_templates t), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(q.x) from (select jsonb_build_object('id', m.id, 'subject', m.subject, 'category', m.category, 'who', m.audience ->> 'who', 'status', m.status, 'starts_at', m.starts_at, 'at', m.created_at, 'by', public.account_actor(m.created_by),
        'counts', (select coalesce(jsonb_object_agg(c.status, c.n), '{}') from (select r.status, count(*) n from public.mail_recipients r where r.mail_id = m.id group by 1) c)) as x
        from public.mails m where not m.is_test and (p_status is null or m.status = p_status) order by m.created_at desc limit 50) q), '[]'::jsonb));
end;
$$;

create function public.admin_mail_reach(p_audience jsonb, p_category text) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare a jsonb := public.audience_clean(p_audience); n integer; k integer;
begin
  perform public.mail_staff();
  if a ->> 'who' = 'people' then
    select count(*), count(*) filter (where public.mail_blocked(x::uuid, p_category) is null) into k, n from jsonb_array_elements_text(a -> 'people') x;
  else
    if not public.has_admin_role(array['admin_super']) then raise exception 'super_admin_required' using errcode = '42501'; end if;
    select count(*), count(*) filter (where public.mail_blocked(p.id, p_category) is null) into k, n from public.profiles p where public.audience_has(p.id, a);
  end if;
  return jsonb_build_object('chosen', k, 'gets', n, 'left_today', greatest(public.mail_setting('daily_cap', 40) - public.mail_sent_today(), 0));
end;
$$;

create function public.admin_mail_send(p jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_uid uuid := auth.uid(); v_test boolean := coalesce((p ->> 'test')::boolean, false); a jsonb; v_id uuid; v_problem text; v_category text := p ->> 'category'; n integer := 0; v_start timestamptz := greatest(coalesce(nullif(p ->> 'starts_at', '')::timestamptz, now()), now()); v_hour integer;
begin
  perform public.mail_staff();
  if not public.feature_on('admin_mail_enabled') then raise exception 'mail_off' using errcode = '22023'; end if;
  if v_category is null or v_category not in ('account', 'offer') then raise exception 'category_invalid' using errcode = '22023'; end if;
  if v_category = 'offer' and not public.has_admin_role(array['admin_super', 'admin_operations']) then raise exception 'not_authorised' using errcode = '42501'; end if;
  if length(btrim(coalesce(p ->> 'subject', ''))) not between 1 and 120 or p ->> 'subject' ~ '[\r\n]' or length(btrim(coalesce(p ->> 'body', ''))) not between 1 and 20000 then raise exception 'text_invalid' using errcode = '22023'; end if;
  v_problem := coalesce(public.rich_text_problem(p ->> 'body', 'mail'), public.rich_text_problem(p ->> 'subject', 'mail'));
  if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
  if (select count(*) from regexp_matches(p ->> 'body', '!\[', 'g')) > 1 then raise exception 'one_picture' using errcode = '22023'; end if;
  a := case when v_test then jsonb_build_object('who', 'people', 'people', jsonb_build_array(v_uid)) else public.audience_clean(p -> 'audience') end;
  perform pg_advisory_xact_lock(hashtext('mail:' || v_uid));
  if a ->> 'who' = 'people' then
    n := jsonb_array_length(a -> 'people');
    if n > 20 and not public.has_admin_role(array['admin_super']) then raise exception 'too_many_for_role' using errcode = '42501'; end if;
  elsif not public.has_admin_role(array['admin_super']) then raise exception 'super_admin_required' using errcode = '42501'; end if;
  -- Emails that one staff member may start in an hour. A super admin's audience is held back by the daily cap instead.
  select count(*) into v_hour from public.mail_recipients r join public.mails m on m.id = r.mail_id where m.created_by = v_uid and m.created_at > now() - interval '1 hour';
  if not public.has_admin_role(array['admin_super']) and v_hour + n > public.mail_setting('staff_hour', 30) then raise exception 'staff_limit' using errcode = '22023'; end if;
  insert into public.mails (subject, body, category, audience, is_test, starts_at, created_by, filled) values (case when v_test then left('[Test] ' || btrim(p ->> 'subject'), 120) else btrim(p ->> 'subject') end, btrim(p ->> 'body'), v_category, a, v_test, case when v_test then now() else v_start end, v_uid, a ->> 'who' = 'people') returning id into v_id;
  if a ->> 'who' = 'people' then
    insert into public.mail_recipients (mail_id, user_id, status, reason) select v_id, x.id, case when x.why is null then 'queued' else 'skipped' end, coalesce(x.why, '')
      from (select u::uuid as id, case when v_test then null else public.mail_blocked(u::uuid, v_category) end as why from jsonb_array_elements_text(a -> 'people') u) x where exists (select 1 from auth.users z where z.id = x.id);
    get diagnostics n = row_count;
    update public.mails set planned = n where id = v_id;
  end if;
  -- The audit row keeps a copy of the exact words that went out.
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (v_uid::text, case when v_test then 'mail_test' else 'mail_sent' end, 'mails', v_id, jsonb_build_object('subject', btrim(p ->> 'subject'), 'body', btrim(p ->> 'body'), 'category', v_category, 'audience', a, 'people', n, 'starts_at', v_start));
  return jsonb_build_object('id', v_id, 'people', n);
end;
$$;

create function public.admin_mail_open(p_id uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then raise exception 'not_authorised' using errcode = '42501'; end if;
  return (select jsonb_build_object('id', m.id, 'subject', m.subject, 'body', m.body, 'category', m.category, 'audience', m.audience - 'people', 'status', m.status, 'starts_at', m.starts_at, 'at', m.created_at, 'by', public.account_actor(m.created_by),
    'people', coalesce((select jsonb_agg(q.x) from (select jsonb_build_object('user_id', r.user_id, 'name', coalesce(nullif(p.display_name, ''), 'No name'), 'code', coalesce(p.user_code, p.public_code, ''), 'email', public.mask_email(u.email), 'status', r.status, 'reason', r.reason, 'at', r.sent_at) as x
      from public.mail_recipients r join auth.users u on u.id = r.user_id left join public.profiles p on p.id = r.user_id where r.mail_id = m.id order by (r.status in ('failed', 'bounced')) desc, r.created_at limit 200) q), '[]'::jsonb)) from public.mails m where m.id = p_id);
end;
$$;
create function public.admin_mail_history(p_user uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then raise exception 'not_authorised' using errcode = '42501'; end if;
  return jsonb_build_object('on', public.feature_on('admin_mail_enabled'), 'can_write', public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']), 'rows', coalesce((select jsonb_agg(q.x) from (select jsonb_build_object('id', m.id, 'subject', m.subject, 'category', m.category, 'status', r.status, 'reason', r.reason, 'at', coalesce(r.sent_at, r.created_at), 'by', public.account_actor(m.created_by)) as x
    from public.mail_recipients r join public.mails m on m.id = r.mail_id where r.user_id = p_user and not m.is_test order by r.created_at desc limit 20) q), '[]'::jsonb));
end;
$$;

create function public.admin_mail_cancel(p_id uuid, p_reason text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare n integer;
begin
  perform public.mail_staff();
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  update public.mails set status = 'cancelled', filled = true where id = p_id and status in ('scheduled', 'sending') and (created_by = auth.uid() or public.has_admin_role(array['admin_super', 'admin_operations']));
  if not found then raise exception 'mail_closed' using errcode = '22023'; end if;
  update public.mail_recipients set status = 'skipped', reason = 'cancelled' where mail_id = p_id and status = 'queued';
  get diagnostics n = row_count;
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'mail_cancelled', 'mails', p_id, jsonb_build_object('stopped', n, 'reason', left(btrim(p_reason), 300)));
  return jsonb_build_object('stopped', n);
end;
$$;

create function public.admin_mail_template(p_id uuid, p jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid; v_problem text;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then raise exception 'not_authorised' using errcode = '42501'; end if;
  if p is null then
    delete from public.mail_templates where id = p_id returning id into v_id;
  else
    v_problem := public.rich_text_problem(p ->> 'body', 'mail');
    if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
    if length(btrim(coalesce(p ->> 'name', ''))) not between 2 and 60 or length(btrim(coalesce(p ->> 'subject', ''))) not between 1 and 120 or length(btrim(coalesce(p ->> 'body', ''))) not between 1 and 20000 then raise exception 'text_invalid' using errcode = '22023'; end if;
    insert into public.mail_templates as t (name, subject, body, category, created_by) values (btrim(p ->> 'name'), btrim(p ->> 'subject'), btrim(p ->> 'body'), p ->> 'category', auth.uid())
    on conflict (name) do update set subject = excluded.subject, body = excluded.body, category = excluded.category, updated_at = now() returning t.id into v_id;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, case when p is null then 'mail_template_deleted' else 'mail_template_saved' end, 'mail_templates', v_id, coalesce(p, '{}'));
  return v_id;
end;
$$;

create function public.admin_save_mail_settings(p_daily_cap integer, p_staff_hour integer, p_address text, p_reason text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super']) then raise exception 'super_admin_required' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  if p_daily_cap is null or p_daily_cap not between 0 and 50000 or p_staff_hour is null or p_staff_hour not between 1 and 500 or length(coalesce(p_address, '')) > 160 then raise exception 'settings_invalid' using errcode = '22023'; end if;
  insert into public.app_settings (key, value) values ('admin_mail', jsonb_build_object('daily_cap', p_daily_cap, 'staff_hour', p_staff_hour, 'address', btrim(coalesce(p_address, ''))))
  on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'mail_settings', 'app_settings', null, jsonb_build_object('daily_cap', p_daily_cap, 'staff_hour', p_staff_hour, 'reason', left(btrim(p_reason), 300)));
  return jsonb_build_object('ok', true);
end;
$$;

-- ── The queue, read by process-jobs ──────────────────────────────────────────

create function public.mail_service() returns void language plpgsql stable set search_path to 'public' as $$
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'service_role_only' using errcode = '42501'; end if;
end;
$$;
-- An audience is written into the queue a little at a time, and only while the queue is short.
create function public.mail_fill() returns integer language plpgsql security definer set search_path to 'public' as $$
declare m public.mails; u uuid; v_last uuid; v_looked integer := 0; v_done integer := 0;
begin
  perform public.mail_service();
  if (select count(*) from (select 1 from public.mail_recipients where status = 'queued' limit 100) x) >= 100 then return 0; end if;
  select * into m from public.mails where status in ('scheduled', 'sending') and not filled and starts_at <= now() order by starts_at limit 1 for update skip locked;
  if m.id is null then return 0; end if;
  v_last := m.cursor_id;
  for u in select p.id from public.profiles p where m.cursor_id is null or p.id > m.cursor_id order by p.id limit 2000 loop
    exit when v_done >= 200;
    v_last := u; v_looked := v_looked + 1;
    continue when not public.audience_has(u, m.audience) or public.mail_blocked(u, m.category) is not null;
    insert into public.mail_recipients (mail_id, user_id) values (m.id, u) on conflict do nothing;
    v_done := v_done + 1;
  end loop;
  update public.mails set cursor_id = v_last, filled = v_done < 200 and v_looked < 2000, planned = planned + v_done, status = 'sending' where id = m.id;
  return v_done;
end;
$$;
create function public.mail_claim(p_limit integer) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_left integer; v jsonb;
begin
  perform public.mail_service();
  if not public.feature_on('admin_mail_enabled') then return '[]'; end if;
  perform public.mail_fill();
  update public.mails m set status = 'sent' where m.status = 'sending' and m.filled and not exists (select 1 from public.mail_recipients r where r.mail_id = m.id and r.status in ('queued', 'sending'));
  -- What is on its way counts too, so two runs together cannot go over the cap.
  v_left := public.mail_setting('daily_cap', 40) - public.mail_sent_today() - (select count(*)::integer from public.mail_recipients where status = 'sending' and claimed_at > now() - interval '10 minutes');
  if v_left <= 0 then return '[]'; end if;
  -- Someone who said no after the email was written does not get it.
  update public.mail_recipients r set status = 'skipped', reason = public.mail_blocked(r.user_id, m.category) from public.mails m
   where m.id = r.mail_id and r.status = 'queued' and m.starts_at <= now() and not m.is_test and r.id in (select id from public.mail_recipients where status = 'queued' order by created_at limit 200) and public.mail_blocked(r.user_id, m.category) is not null;
  with due as (
    select r.id from public.mail_recipients r join public.mails m on m.id = r.mail_id
     where m.starts_at <= now() and m.status in ('scheduled', 'sending') and (r.status = 'queued' or (r.status = 'sending' and r.claimed_at < now() - interval '10 minutes'))
     order by m.is_test desc, r.created_at limit least(greatest(p_limit, 1), 50, v_left) for update of r skip locked
  ), took as (update public.mail_recipients r set status = 'sending', claimed_at = now(), attempts = r.attempts + 1 from due where r.id = due.id returning r.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'user_id', t.user_id, 'email', u.email, 'first_name', coalesce(nullif(split_part(btrim(coalesce(p.display_name, '')), ' ', 1), ''), 'there'), 'code', coalesce(p.user_code, p.public_code, ''), 'subject', m.subject, 'body', m.body, 'category', m.category,
      'address', coalesce((select value ->> 'address' from public.app_settings where key = 'admin_mail'), ''))), '[]'::jsonb) into v
    from took t join public.mails m on m.id = t.mail_id join auth.users u on u.id = t.user_id left join public.profiles p on p.id = t.user_id;
  update public.mails set status = 'sending' where status = 'scheduled' and starts_at <= now();
  return v;
end;
$$;
create function public.mail_finish(p_id uuid, p_result text, p_reason text, p_provider_id text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.mail_service();
  update public.mail_recipients set status = case when p_result = 'sent' then 'sent' when p_result = 'retry' and attempts < 3 then 'queued' else 'failed' end, reason = left(coalesce(p_reason, ''), 60),
    sent_at = case when p_result = 'sent' then now() end, provider_id = case when p_result = 'sent' then left(p_provider_id, 80) end where id = p_id and status = 'sending';
end;
$$;
-- Asks the email company once, a while later, what became of an email. A bounce or a complaint shows on the sent list.
create function public.mail_to_check(p_limit integer) returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.mail_service();
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'provider_id', x.provider_id)) from (select id, provider_id from public.mail_recipients
    where status = 'sent' and checked_at is null and provider_id is not null and sent_at < now() - interval '10 minutes' and sent_at > now() - interval '2 days' order by sent_at limit least(greatest(p_limit, 1), 20)) x), '[]'::jsonb);
end;
$$;
create function public.mail_checked(p_id uuid, p_event text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.mail_service();
  update public.mail_recipients set checked_at = now(), status = case when p_event in ('bounced', 'complained', 'suppressed') then 'bounced' else status end, reason = case when p_event in ('bounced', 'complained', 'suppressed') then p_event else reason end where id = p_id and status = 'sent';
end;
$$;
create function public.mail_cleanup() returns integer language plpgsql security definer set search_path to 'public' as $$
declare n integer;
begin
  perform public.mail_service();
  delete from public.mails where id in (select id from public.mails where created_at < now() - interval '12 months' or (is_test and created_at < now() - interval '7 days') limit 500);
  get diagnostics n = row_count;
  return n;
end;
$$;
do $$
begin
  perform cron.schedule('askalert-mail-cleanup', '40 2 * * *', $job$select public.mail_cleanup();$job$);
exception when others then raise notice 'cron is not available here';
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['mail_staff()', 'mail_setting(text, integer)', 'mail_sent_today()', 'mail_blocked(uuid, text)', 'mail_service()', 'mail_fill()', 'mail_claim(integer)', 'mail_finish(uuid, text, text, text)', 'mail_to_check(integer)', 'mail_checked(uuid, text)', 'mail_cleanup()', 'rich_text_problem(text, text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['admin_mail_home(text)', 'admin_mail_reach(jsonb, text)', 'admin_mail_send(jsonb)', 'admin_mail_open(uuid)', 'admin_mail_history(uuid)', 'admin_mail_cancel(uuid, text)', 'admin_mail_template(uuid, jsonb)', 'admin_save_mail_settings(integer, integer, text, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end;
$$;
