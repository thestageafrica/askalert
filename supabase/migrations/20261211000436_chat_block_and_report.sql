-- Block and report in the buyer and vendor chat, in the app and on WhatsApp.
--   * A block belongs to two people, not to one chat. It stops chat messages and everything sent because of one (relay, push, WhatsApp).
--     Bookings, payments, refunds and their notices do not read it.
--   * The blocked person is only told "This person is not available to chat."
--   * Reports go to the queue staff already have (Admin, Chat reports). Staff can warn a person or stop their chat for some days.
--   * A person blocked or reported by several different people is put in the same queue by itself.
-- Down: supabase/rollbacks/20261211000436_chat_block_and_report.down.sql

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label) values
  ('chat_blocks_per_day', 10, 1, 200, 'chat', 'count', 'People one account can block in a day'),
  ('chat_reports_per_day', 10, 1, 200, 'chat', 'count', 'Chat reports one person can send in a day'),
  ('chat_flag_people', 3, 2, 50, 'chat', 'count', 'Tell staff when this many different people block or report someone'),
  ('chat_flag_days', 30, 1, 365, 'chat', 'days', 'Blocks and reports count towards that for'),
  ('chat_restrict_days', 7, 1, 90, 'chat', 'days', 'When staff stop a person’s chat, it lasts')
on conflict (key) do nothing;

insert into public.notification_templates (event_key, title_tmpl, body_tmpl, deep_link, channels) values
  ('chat_warning', 'A reminder about your chats', 'Our team looked at one of your chats. Please keep messages polite, and keep payments and contact details on AskAlert. If it happens again, we can pause your chat.', 'mode:help', '["in_app","push"]'),
  ('chat_restricted', 'Your chat is paused', 'You cannot send chat messages until {{date}}. Your bookings, payments and refunds continue as normal. If you think this is a mistake, contact us from Help.', 'mode:help', '["in_app","push"]')
on conflict (event_key) do nothing;

-- A person in a chat is written as u:<account>, or v:<vendor> or w:<WhatsApp identity> when there is no account. Ids only.
create table public.chat_blocks (
  id uuid primary key default gen_random_uuid(),
  blocker_key text not null,
  blocked_key text not null,
  conversation_id uuid references public.conversations(id) on delete set null,
  blocker_role text not null check (blocker_role in ('buyer', 'vendor')),
  source text not null check (source in ('app', 'whatsapp')),
  created_at timestamptz not null default now(),
  lifted_at timestamptz,
  check (blocker_key <> blocked_key)
);
create unique index chat_blocks_one_active on public.chat_blocks (blocker_key, blocked_key) where lifted_at is null;
create index chat_blocks_blocked on public.chat_blocks (blocked_key) where lifted_at is null;
alter table public.chat_blocks enable row level security;
create policy chat_blocks_own on public.chat_blocks for select to authenticated using (blocker_key = 'u:' || auth.uid()::text);
create policy chat_blocks_service on public.chat_blocks for all to service_role using (true) with check (true);
revoke all on public.chat_blocks from anon, authenticated;

create table public.chat_restrictions (
  id uuid primary key default gen_random_uuid(),
  person_key text not null,
  until timestamptz not null,
  reason text not null,
  report_id uuid references public.conversation_abuse_reports(id) on delete set null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  lifted_at timestamptz,
  lifted_by uuid
);
create index chat_restrictions_person on public.chat_restrictions (person_key) where lifted_at is null;
alter table public.chat_restrictions enable row level security;
create policy chat_restrictions_staff on public.chat_restrictions for select to authenticated
  using (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']));
create policy chat_restrictions_service on public.chat_restrictions for all to service_role using (true) with check (true);
revoke all on public.chat_restrictions from anon, authenticated;

-- Who is in one seat of a chat. The first entry is the one that is stored; the others still match after an account is linked.
create function public.chat_side_keys(p_conversation_id uuid, p_role text)
returns text[] language sql stable security definer set search_path = public as $$
  select array_remove(array[
           'u:' || coalesce(cp.user_id, vp.user_id, wi.user_id)::text, 'v:' || cp.vendor_profile_id::text, 'w:' || wi.id::text], null)
    from public.conversation_participants cp
    join public.conversations c on c.id = cp.conversation_id and c.kind = 'buyer_vendor'
    left join public.requests r on r.id = c.request_id
    left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
    left join public.whatsapp_identities wi on wi.id = coalesce(cp.whatsapp_identity_id, case when cp.role = 'buyer' then r.whatsapp_identity_id end)
   where cp.conversation_id = p_conversation_id and cp.role = p_role
   limit 1;
$$;

-- Why this seat may not write now, or null. Read before every chat message.
create function public.chat_people_block(p_conversation_id uuid, p_role text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_me text[] := public.chat_side_keys(p_conversation_id, p_role);
  v_them text[] := public.chat_side_keys(p_conversation_id, case when p_role = 'vendor' then 'buyer' else 'vendor' end);
begin
  if v_me is null then return null; end if;
  if exists (select 1 from public.chat_blocks b where b.lifted_at is null and b.blocker_key = any(v_me) and b.blocked_key = any(v_them)) then
    return 'chat_blocked_by_you';
  end if;
  if exists (select 1 from public.chat_blocks b where b.lifted_at is null and b.blocker_key = any(v_them) and b.blocked_key = any(v_me)) then
    return 'chat_unavailable';
  end if;
  if exists (select 1 from public.chat_restrictions x where x.lifted_at is null and x.until > now() and x.person_key = any(v_me)) then
    return 'chat_sender_paused';
  end if;
  return null;
end;
$$;
revoke all on function public.chat_side_keys(uuid, text) from public, anon, authenticated;
revoke all on function public.chat_people_block(uuid, text) from public, anon, authenticated;

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(p_sig::regprocedure), chr(13), ''); i int := 1;
begin
  while i < array_length(p_pairs, 1) loop
    if position(p_pairs[i] in d) = 0 then raise exception 'patch_target_missing: % %', p_sig, i; end if;
    d := replace(d, p_pairs[i], p_pairs[i + 1]);
    i := i + 2;
  end loop;
  execute d;
end;
$$;

-- The one gate every chat message, file and relay asks.
select pg_temp.patch('public.conversation_chat_block(uuid,text)', array[
  $a$  if not found or c.kind <> 'buyer_vendor' or c.request_id is null then return null; end if;$a$,
  $b$  if not found or c.kind <> 'buyer_vendor' then return null; end if;
  v_rule := public.chat_people_block(p_conversation_id, case when p_role = 'vendor' then 'vendor' else 'buyer' end);
  if v_rule is not null then return v_rule; end if;
  if c.request_id is null then return null; end if;$b$]);

-- And a last check on the table, for a message that is written without that gate.
create function public.messages_people_block()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_rule text;
begin
  v_rule := public.chat_people_block(new.conversation_id, new.sender_role);
  if v_rule is not null then raise exception '%', v_rule using errcode = '22023'; end if;
  return new;
end;
$$;
revoke all on function public.messages_people_block() from public, anon, authenticated;
create trigger messages_people_block before insert on public.messages for each row
  when (new.conversation_id is not null and new.sender_role in ('buyer', 'vendor')) execute function public.messages_people_block();

-- Reports -----------------------------------------------------------------------------------------------------------------------------
alter table public.conversation_abuse_reports
  alter column reporter_user_id drop not null,
  add column reporter_key text,
  add column reported_key text,
  add column reported_role text check (reported_role in ('buyer', 'vendor')),
  add column source text not null default 'app' check (source in ('app', 'whatsapp', 'auto'));
update public.conversation_abuse_reports r
   set reporter_key = 'u:' || r.reporter_user_id::text,
       reported_role = case r.reporter_role when 'buyer' then 'vendor' when 'vendor' then 'buyer' end,
       reported_key = (public.chat_side_keys(r.conversation_id, case r.reporter_role when 'buyer' then 'vendor' when 'vendor' then 'buyer' end))[1];
create index conversation_abuse_reports_reported on public.conversation_abuse_reports (reported_key, created_at desc);
create unique index conversation_abuse_reports_one_flag on public.conversation_abuse_reports (reported_key)
  where source = 'auto' and status in ('open', 'reviewing');
-- A report is written by the function only, which masks the note and counts the limits.
drop policy conversation_abuse_reports_insert on public.conversation_abuse_reports;
revoke insert, update, delete on public.conversation_abuse_reports from authenticated;

-- Several different people blocked or reported the same person: one entry in the queue.
create function public.chat_person_flag(p_key text, p_role text, p_conversation_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_since timestamptz; v_people int; v_id uuid; v_days int := public.usage_setting('chat_flag_days', 30);
begin
  if p_key is null then return; end if;
  -- After staff closed one, only new blocks and reports count.
  select greatest(now() - make_interval(days => v_days), max(r.resolved_at)) into v_since
    from public.conversation_abuse_reports r where r.reported_key = p_key and r.source = 'auto';
  select count(distinct x.k) into v_people from (
    select b.blocker_key as k from public.chat_blocks b where b.blocked_key = p_key and b.lifted_at is null and b.created_at > v_since
    union all
    select r.reporter_key from public.conversation_abuse_reports r
     where r.reported_key = p_key and r.source <> 'auto' and r.status <> 'dismissed' and r.created_at > v_since) x;
  if v_people < public.usage_setting('chat_flag_people', 3) then return; end if;
  insert into public.conversation_abuse_reports (conversation_id, reason, category, reported_key, reported_role, source)
  values (p_conversation_id, format('Blocked or reported by %s different people in the last %s days.', v_people, v_days), 'other', p_key, p_role, 'auto')
  on conflict (reported_key) where source = 'auto' and status in ('open', 'reviewing') do nothing
  returning id into v_id;
  if v_id is not null then
    perform public.notify_admins('system', 'Chat report: several people', 'Several different people blocked or reported the same person.',
      'conversation', p_conversation_id::text, '/disputes/?tab=chat-reports', 'abuse:' || v_id::text, 'all', 'warn');
  end if;
end;
$$;

create function public.chat_report_add(p_conversation_id uuid, p_role text, p_category text, p_note text, p_message_id uuid, p_source text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_me text[] := public.chat_side_keys(p_conversation_id, p_role);
  v_other text := case when p_role = 'vendor' then 'buyer' else 'vendor' end;
  v_uid uuid := auth.uid();
  v_key text := coalesce(v_me[1], 'u:' || v_uid::text);
  v_category text := case when p_category in ('harassment', 'spam', 'scam', 'contact_sharing', 'inappropriate') then p_category else 'other' end;
  v_id uuid; v_ref text; v_them text;
begin
  if (select count(*) from public.conversation_abuse_reports r where r.reporter_key = v_key and r.created_at > now() - interval '1 hour') >= public.usage_setting('chat_reports_per_hour', 5)
     or (select count(*) from public.conversation_abuse_reports r where r.reporter_key = v_key and r.created_at > now() - interval '1 day') >= public.usage_setting('chat_reports_per_day', 10) then
    raise exception 'rate_limited';
  end if;
  v_them := case when p_role in ('buyer', 'vendor') then (public.chat_side_keys(p_conversation_id, v_other))[1] end;
  insert into public.conversation_abuse_reports (conversation_id, message_id, reporter_user_id, reason, category, reporter_role, reporter_key, reported_key, reported_role, source)
  values (p_conversation_id, (select m.id from public.messages m where m.id = p_message_id and m.conversation_id = p_conversation_id),
    coalesce(v_uid, case when v_key like 'u:%' then substr(v_key, 3)::uuid end),
    left(coalesce(nullif(btrim(public.mask_contact_text(p_note)), ''), 'No note added.'), 280),
    v_category, p_role, v_key, v_them, case when v_them is not null then v_other end, p_source)
  returning id into v_id;
  select r.request_ref into v_ref from public.conversations c join public.requests r on r.id = c.request_id where c.id = p_conversation_id;
  perform public.notify_admins('system', 'Chat report: ' || replace(v_category, '_', ' '),
    'A ' || coalesce(p_role, 'chat participant') || ' reported a chat' || case when v_ref is null then '' else ' on request ' || v_ref end || '.',
    'conversation', p_conversation_id::text, '/disputes/?tab=chat-reports', 'abuse:' || v_id::text, 'all', 'warn');
  perform public.chat_person_flag(v_them, v_other, p_conversation_id);
  return jsonb_build_object('ok', true, 'report_id', v_id);
end;
$$;
revoke all on function public.chat_person_flag(text, text, uuid) from public, anon, authenticated;
revoke all on function public.chat_report_add(uuid, text, text, text, uuid, text) from public, anon, authenticated;

create or replace function public.conversation_report_abuse(p_conversation_id uuid, p_reason text, p_message_id uuid default null, p_category text default 'other')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_role text;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not public.conversation_user_is_participant(p_conversation_id) then raise exception 'not_participant'; end if;
  -- The form sends the picked reason when no note is typed.
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'empty_reason'; end if;
  select cp.role into v_role
    from public.conversation_participants cp left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
   where cp.conversation_id = p_conversation_id and (cp.user_id = v_uid or vp.user_id = v_uid)
   limit 1;
  return public.chat_report_add(p_conversation_id, v_role, p_category, p_reason, p_message_id, 'app');
end;
$$;

-- Blocks ------------------------------------------------------------------------------------------------------------------------------
create function public.chat_block_apply(p_conversation_id uuid, p_role text, p_on boolean, p_source text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_other text := case when p_role = 'vendor' then 'buyer' else 'vendor' end;
  v_me text[] := public.chat_side_keys(p_conversation_id, p_role);
  v_them text[] := public.chat_side_keys(p_conversation_id, v_other);
begin
  if coalesce(array_length(v_me, 1), 0) = 0 or coalesce(array_length(v_them, 1), 0) = 0 or v_me[1] = v_them[1] then return 'no_chat'; end if;
  if not p_on then
    update public.chat_blocks b set lifted_at = now() where b.lifted_at is null and b.blocker_key = any(v_me) and b.blocked_key = any(v_them);
    return case when found then 'unblocked' else 'not_blocked' end;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('chat_block:' || v_me[1], 0));
  if exists (select 1 from public.chat_blocks b where b.lifted_at is null and b.blocker_key = any(v_me) and b.blocked_key = any(v_them)) then return 'already'; end if;
  if (select count(*) from public.chat_blocks b where b.blocker_key = v_me[1] and b.created_at > now() - interval '1 day') >= public.usage_setting('chat_blocks_per_day', 10) then
    return 'limit';
  end if;
  insert into public.chat_blocks (blocker_key, blocked_key, conversation_id, blocker_role, source)
  values (v_me[1], v_them[1], p_conversation_id, p_role, p_source);
  -- Messages from this person still waiting to go to WhatsApp (quiet hours) are not sent.
  update public.whatsapp_outbox o set status = 'skipped', error_code = 'chat_blocked', updated_at = timezone('utc', now())
    from (select q.id, (q.payload->>'conversationId')::uuid as cid, public.whatsapp_chat_role(q.identity_id, (q.payload->>'conversationId')::uuid) as r
            from public.whatsapp_outbox q
           where q.status = 'queued' and q.idempotency_key like 'relay:%' and q.payload->>'conversationId' is not null) w
   where o.id = w.id and w.r is not null
     and public.chat_side_keys(w.cid, w.r) && v_me
     and public.chat_side_keys(w.cid, case when w.r = 'vendor' then 'buyer' else 'vendor' end) && v_them;
  perform public.chat_person_flag(v_them[1], v_other, p_conversation_id);
  return 'blocked';
end;
$$;
revoke all on function public.chat_block_apply(uuid, text, boolean, text) from public, anon, authenticated;

-- The caller's own seat. Staff have none here.
create function public.chat_my_role(p_conversation_id uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare v_role text;
begin
  if auth.uid() is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  select cp.role into v_role from public.conversation_participants cp
    left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
    join public.conversations c on c.id = cp.conversation_id and c.kind = 'buyer_vendor'
   where cp.conversation_id = p_conversation_id and cp.role in ('buyer', 'vendor') and (cp.user_id = auth.uid() or vp.user_id = auth.uid())
   order by cp.role limit 1;
  if v_role is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  return v_role;
end;
$$;

-- What the chat screen needs: may I write, and if not, why. It never says that the other side blocked me.
create function public.chat_talk_state(p_conversation_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_role text := public.chat_my_role(p_conversation_id); v_rule text := public.chat_people_block(p_conversation_id, v_role);
begin
  return jsonb_build_object('state', case v_rule when 'chat_blocked_by_you' then 'blocked_by_me' when 'chat_unavailable' then 'unavailable' when 'chat_sender_paused' then 'paused' else 'open' end,
    'until', case when v_rule = 'chat_sender_paused' then (select max(x.until) from public.chat_restrictions x
      where x.lifted_at is null and x.person_key = any(public.chat_side_keys(p_conversation_id, v_role))) end);
end;
$$;

create function public.chat_block_set(p_conversation_id uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_role text := public.chat_my_role(p_conversation_id); v_result text;
begin
  v_result := public.chat_block_apply(p_conversation_id, v_role, coalesce(p_on, true), 'app');
  if v_result = 'limit' then raise exception 'block_limit' using errcode = 'P0001'; end if;
  if v_result = 'no_chat' then raise exception 'not_possible' using errcode = '22023'; end if;
  return public.chat_talk_state(p_conversation_id);
end;
$$;

-- The name the blocker already sees in the chat: the business of a vendor, and the request for a buyer.
create function public.chat_blocked_list()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'conversation_id', b.conversation_id, 'mode', b.blocker_role, 'blocked_at', b.created_at,
      'name', case when b.blocker_role = 'buyer' then (select nullif(btrim(coalesce(vp.display_name, vp.business_name, '')), '')
                from public.conversation_participants cp join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
               where cp.conversation_id = b.conversation_id and cp.role = 'vendor' limit 1) end,
      'about', case when b.conversation_id is not null then public.whatsapp_chat_title(b.conversation_id, b.blocker_role) end) order by b.created_at desc)
    from public.chat_blocks b where b.blocker_key = 'u:' || auth.uid()::text and b.lifted_at is null), '[]'::jsonb);
end;
$$;

create function public.chat_block_remove(p_block_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  update public.chat_blocks set lifted_at = now() where id = p_block_id and lifted_at is null and blocker_key = 'u:' || auth.uid()::text;
  return found;
end;
$$;

-- BLOCK, UNBLOCK or REPORT as a whole message on WhatsApp. "none": it was not about a chat, so it is an ordinary message.
create function public.whatsapp_chat_word(p_identity_id uuid, p_word text, p_context_wamid text default null)
returns text language plpgsql security definer set search_path = public as $$
declare v_conv uuid; v_key text; v_route jsonb; v_role text; v_block public.chat_blocks; v_res text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service_role_only' using errcode = '42501'; end if;
  if p_word is null or p_word not in ('block', 'unblock', 'report') then raise exception 'invalid_word' using errcode = '22023'; end if;
  if p_context_wamid is not null then
    select (o.payload->>'conversationId')::uuid, o.idempotency_key into v_conv, v_key from public.whatsapp_outbox o
     where o.identity_id = p_identity_id and o.provider_wamid = p_context_wamid and o.idempotency_key like 'relay:%';
    -- They pointed at something that is not a chat message: never guess who they mean.
    if v_conv is null then return 'pick'; end if;
  elsif p_word = 'unblock' then
    select b.* into v_block from public.chat_blocks b
     where b.lifted_at is null and b.blocker_key = any (
       select 'w:' || p_identity_id::text
       union all select 'u:' || wi.user_id::text from public.whatsapp_identities wi where wi.id = p_identity_id and wi.user_id is not null
       union all select 'v:' || l.vendor_profile_id::text from public.vendor_whatsapp_links l where l.identity_id = p_identity_id
       union all select 'u:' || vp.user_id::text from public.vendor_whatsapp_links l join public.vendor_profiles vp on vp.id = l.vendor_profile_id
        where l.identity_id = p_identity_id and vp.user_id is not null)
     order by b.created_at desc limit 1;
    if v_block.id is null then return 'none'; end if;
    update public.chat_blocks set lifted_at = now() where id = v_block.id;
    return 'unblocked';
  else
    perform set_config('askalert.route_only', 'on', true);
    v_route := public.whatsapp_relay_inbound(p_identity_id, 'x', null, null);
    perform set_config('askalert.route_only', '', true);
    if v_route->>'status' = 'ask' then return 'pick'; end if;
    if v_route->>'status' <> 'target' then return 'none'; end if;
    v_conv := (v_route->>'conversation_id')::uuid;
  end if;
  v_role := public.whatsapp_chat_role(p_identity_id, v_conv);
  if v_role is null then return 'none'; end if;
  if p_word = 'report' then
    begin
      perform public.chat_report_add(v_conv, v_role, 'other', 'Reported with the word REPORT on WhatsApp.', substring(v_key from '^relay:([0-9a-f-]{36})$')::uuid, 'whatsapp');
    exception when others then
      if sqlerrm like '%rate_limited%' then return 'limit'; end if;
      raise;
    end;
    return 'reported';
  end if;
  v_res := public.chat_block_apply(v_conv, v_role, p_word = 'block', 'whatsapp');
  return case v_res when 'no_chat' then 'none' else v_res end;
end;
$$;

-- A chat message that cannot go says why on WhatsApp too.
select pg_temp.patch('public.whatsapp_relay_inbound(uuid,text,text,uuid)', array[
  $a$      when sqlerrm like '%rate_limited%' then 'rate_limited'$a$,
  $b$      when sqlerrm like '%rate_limited%' then 'rate_limited'
      when sqlerrm in ('chat_unavailable', 'chat_blocked_by_you', 'chat_sender_paused') then sqlerrm$b$]);
select pg_temp.patch('public.whatsapp_media_check(uuid,text,text,text,uuid)', array[
  $a$    when v_block is not null then 'chat_closed'$a$,
  $b$    when v_block in ('chat_unavailable', 'chat_blocked_by_you', 'chat_sender_paused') then v_block
    when v_block is not null then 'chat_closed'$b$]);
select pg_temp.patch('public.whatsapp_media_store(uuid,uuid,text,text,uuid,text,text,text,integer)', array[
  $a$      when sqlerrm like '%chat_%' then 'chat_closed'$a$,
  $b$      when sqlerrm in ('chat_unavailable', 'chat_blocked_by_you', 'chat_sender_paused') then sqlerrm
      when sqlerrm like '%chat_%' then 'chat_closed'$b$]);

-- Staff -------------------------------------------------------------------------------------------------------------------------------
select pg_temp.patch('public.chat_report_notify(conversation_abuse_reports,text,text)', array[
  $a$begin
  if p_status = 'reviewing' then$a$,
  $b$begin
  -- An automatic entry, or a report from a number with no account: there is nobody to tell in the app.
  if p_report.reporter_user_id is null then return; end if;
  if p_status = 'reviewing' then$b$]);

select pg_temp.patch('public.admin_list_chat_reports(text)', array[
  $a$      r.reporter_user_id,
$a$,
  $b$      r.reporter_user_id, r.source, r.reported_role, r.reported_key is not null as reported_known,
      (select nullif(btrim(coalesce(vp.display_name, vp.business_name, '')), '') from public.vendor_profiles vp
        where r.reported_role = 'vendor' and ('u:' || vp.user_id::text = r.reported_key or 'v:' || vp.id::text = r.reported_key) limit 1) as reported_business,
      (select nullif(btrim(coalesce(pp.display_name, '')), '') from public.profiles pp
        where r.reported_role = 'buyer' and 'u:' || pp.id::text = r.reported_key) as reported_name,
      coalesce(r.reported_key like 'u:%', false) as reported_has_account,
      (select max(x.until) from public.chat_restrictions x where x.person_key = r.reported_key and x.lifted_at is null and x.until > now()) as chat_paused_until,
      (select count(*) from public.audit_log a where a.action = 'chat_person_warned' and a.table_name = 'conversation_abuse_reports'
          and a.record_id::text in (select r3.id::text from public.conversation_abuse_reports r3 where r3.reported_key = r.reported_key)) as warnings,
      (select count(distinct y.k) from (
          select b.blocker_key as k from public.chat_blocks b where b.blocked_key = r.reported_key and b.lifted_at is null
          union all select r4.reporter_key from public.conversation_abuse_reports r4 where r4.reported_key = r.reported_key and r4.source <> 'auto' and r4.status <> 'dismissed') y) as people_count,
$b$,
  $a$(select count(*) from public.conversation_abuse_reports r2 where r2.reporter_user_id = r.reporter_user_id)$a$,
  $b$(select count(*) from public.conversation_abuse_reports r2 where r2.reporter_key = r.reporter_key)$b$]);

create function public.admin_chat_report_action(p_report_id uuid, p_action text, p_note text, p_days integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_r public.conversation_abuse_reports;
  v_note text := left(nullif(btrim(coalesce(public.mask_contact_text(p_note), '')), ''), 500);
  v_days int := coalesce(p_days, public.usage_setting('chat_restrict_days', 7));
  v_user text; v_until timestamptz;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('warn', 'restrict', 'lift') then raise exception 'invalid_action' using errcode = '22023'; end if;
  if v_note is null then raise exception 'note_required' using errcode = '22023'; end if;
  if v_days not between 1 and 90 then raise exception 'invalid_days' using errcode = '22023'; end if;
  select * into v_r from public.conversation_abuse_reports where id = p_report_id for update;
  if v_r.id is null then raise exception 'report_not_found' using errcode = 'P0002'; end if;
  if v_r.reported_key is null then raise exception 'person_unknown' using errcode = '22023'; end if;
  v_user := case when v_r.reported_key like 'u:%' then substr(v_r.reported_key, 3) end;

  if p_action = 'warn' then
    if v_user is null then raise exception 'no_account' using errcode = '22023'; end if;
    perform public.notify(v_user, v_r.reported_role, 'chat_warning', '{}'::jsonb,
      case when v_r.reported_role = 'vendor' then '/vendor/chat/' else '/app/chats/' end, 'chat_warning:' || gen_random_uuid()::text, null, null);
  else
    update public.chat_restrictions set lifted_at = now(), lifted_by = auth.uid() where person_key = v_r.reported_key and lifted_at is null;
    if p_action = 'lift' and not found then raise exception 'not_paused' using errcode = '22023'; end if;
  end if;
  if p_action = 'restrict' then
    v_until := now() + make_interval(days => v_days);
    insert into public.chat_restrictions (person_key, until, reason, report_id, created_by) values (v_r.reported_key, v_until, v_note, v_r.id, auth.uid());
    if v_user is not null then
      perform public.notify(v_user, v_r.reported_role, 'chat_restricted', jsonb_build_object('date', to_char(v_until at time zone 'Africa/Lagos', 'FMDD Mon YYYY')),
        case when v_r.reported_role = 'vendor' then '/vendor/help/' else '/app/help/' end, 'chat_restricted:' || gen_random_uuid()::text, null, null);
    end if;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, case p_action when 'warn' then 'chat_person_warned' when 'restrict' then 'chat_person_paused' else 'chat_person_pause_lifted' end,
    'conversation_abuse_reports', v_r.id, jsonb_strip_nulls(jsonb_build_object('note', v_note, 'days', case when p_action = 'restrict' then v_days end)));
  return jsonb_build_object('ok', true, 'until', v_until);
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['chat_my_role(uuid)', 'chat_talk_state(uuid)', 'chat_block_set(uuid,boolean)', 'chat_blocked_list()', 'chat_block_remove(uuid)',
    'admin_chat_report_action(uuid,text,text,integer)', 'whatsapp_chat_word(uuid,text,text)', 'conversation_report_abuse(uuid,text,uuid,text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to %s', f, case when f like 'whatsapp%' then 'service_role' else 'authenticated, service_role' end);
  end loop;
  revoke all on function public.whatsapp_chat_word(uuid, text, text) from authenticated;
end;
$$;
