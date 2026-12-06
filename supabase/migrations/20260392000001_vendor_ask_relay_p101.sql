-- Prompt 101: Vendor Ask relay, notify ladder, vendor chat list fields, WA pending actions.
-- Down: supabase/rollbacks/20260392000001_vendor_ask_relay_p101.down.sql

-- Allow UI / hub status "questioned" on vendor_leads.
alter table public.vendor_leads drop constraint if exists vendor_leads_status_check;
alter table public.vendor_leads
  add constraint vendor_leads_status_check check (
    status in (
      'pending_send',
      'sent',
      'viewed',
      'quoted',
      'declined',
      'expired',
      'withdrawn',
      'questioned'
    )
  );

-- ---------------------------------------------------------------------------
-- 1. Pending WhatsApp actions (Ask prompt / lead pick)
-- ---------------------------------------------------------------------------
create table if not exists public.whatsapp_pending_actions (
  identity_id uuid primary key references public.whatsapp_identities (id) on delete cascade,
  kind text not null
    check (kind in ('vendor_ask_prompt', 'vendor_lead_pick', 'buyer_ask_prompt')),
  payload jsonb not null default '{}'::jsonb,
  expires_at timestamptz not null default (timezone('utc', now()) + interval '30 minutes'),
  updated_at timestamptz not null default timezone('utc', now())
);

alter table public.whatsapp_pending_actions enable row level security;

drop policy if exists whatsapp_pending_actions_service on public.whatsapp_pending_actions;
create policy whatsapp_pending_actions_service on public.whatsapp_pending_actions
  for all to service_role using (true) with check (true);

grant select, insert, update, delete on table public.whatsapp_pending_actions to service_role;

create or replace function public.whatsapp_pending_set(
  p_identity_id uuid,
  p_kind text,
  p_payload jsonb default '{}'::jsonb,
  p_ttl_minutes integer default 30
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  if p_kind not in ('vendor_ask_prompt', 'vendor_lead_pick', 'buyer_ask_prompt') then
    raise exception 'invalid_pending_kind';
  end if;
  insert into public.whatsapp_pending_actions (identity_id, kind, payload, expires_at, updated_at)
  values (
    p_identity_id,
    p_kind,
    coalesce(p_payload, '{}'::jsonb),
    timezone('utc', now()) + make_interval(mins => greatest(coalesce(p_ttl_minutes, 30), 1)),
    timezone('utc', now())
  )
  on conflict (identity_id) do update
    set kind = excluded.kind,
        payload = excluded.payload,
        expires_at = excluded.expires_at,
        updated_at = excluded.updated_at;
  return jsonb_build_object('ok', true, 'kind', p_kind);
end;
$$;

create or replace function public.whatsapp_pending_get(p_identity_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.whatsapp_pending_actions%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  select * into v_row
    from public.whatsapp_pending_actions
   where identity_id = p_identity_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'none');
  end if;
  if v_row.expires_at <= timezone('utc', now()) then
    delete from public.whatsapp_pending_actions where identity_id = p_identity_id;
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;
  return jsonb_build_object(
    'ok', true,
    'kind', v_row.kind,
    'payload', v_row.payload,
    'expires_at', v_row.expires_at
  );
end;
$$;

create or replace function public.whatsapp_pending_clear(p_identity_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  delete from public.whatsapp_pending_actions where identity_id = p_identity_id;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.whatsapp_pending_set(uuid, text, jsonb, integer) from public, anon, authenticated;
revoke all on function public.whatsapp_pending_get(uuid) from public, anon, authenticated;
revoke all on function public.whatsapp_pending_clear(uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_pending_set(uuid, text, jsonb, integer) to service_role;
grant execute on function public.whatsapp_pending_get(uuid) to service_role;
grant execute on function public.whatsapp_pending_clear(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Abuse reports + relay rate limit helper
-- ---------------------------------------------------------------------------
create table if not exists public.conversation_abuse_reports (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  message_id uuid references public.messages (id) on delete set null,
  reporter_user_id uuid not null,
  reason text not null check (char_length(trim(reason)) between 1 and 280),
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists conversation_abuse_reports_conv_idx
  on public.conversation_abuse_reports (conversation_id, created_at desc);

alter table public.conversation_abuse_reports enable row level security;

drop policy if exists conversation_abuse_reports_service on public.conversation_abuse_reports;
create policy conversation_abuse_reports_service on public.conversation_abuse_reports
  for all to service_role using (true) with check (true);

drop policy if exists conversation_abuse_reports_insert on public.conversation_abuse_reports;
create policy conversation_abuse_reports_insert on public.conversation_abuse_reports
  for insert to authenticated
  with check (
    reporter_user_id = auth.uid()
    and public.conversation_user_is_participant(conversation_id)
  );

drop policy if exists conversation_abuse_reports_select_admin on public.conversation_abuse_reports;
create policy conversation_abuse_reports_select_admin on public.conversation_abuse_reports
  for select to authenticated
  using (public.is_admin() or reporter_user_id = auth.uid());

grant select, insert on table public.conversation_abuse_reports to authenticated;
grant select, insert, update, delete on table public.conversation_abuse_reports to service_role;

create or replace function public.conversation_report_abuse(
  p_conversation_id uuid,
  p_reason text,
  p_message_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.conversation_user_is_participant(p_conversation_id) and not public.is_admin() then
    raise exception 'not_participant';
  end if;
  if char_length(trim(coalesce(p_reason, ''))) < 1 then
    raise exception 'empty_reason';
  end if;

  insert into public.conversation_abuse_reports (
    conversation_id, message_id, reporter_user_id, reason
  ) values (
    p_conversation_id, p_message_id, v_uid, left(trim(p_reason), 280)
  )
  returning id into v_id;

  insert into public.admin_notifications (
    type, severity, title, body, entity_type, entity_id, deep_link, dedupe_key, audience
  ) values (
    'system',
    'warn',
    'Chat abuse report',
    left('A participant reported a buyer↔vendor chat.', 180),
    'conversation',
    p_conversation_id::text,
    '/admin/whatsapp/',
    'abuse:' || v_id::text,
    'all'
  )
  on conflict (dedupe_key) do nothing;

  return jsonb_build_object('ok', true, 'report_id', v_id);
end;
$$;

revoke all on function public.conversation_report_abuse(uuid, text, uuid) from public, anon;
grant execute on function public.conversation_report_abuse(uuid, text, uuid) to authenticated, service_role;

create or replace function public.conversation_relay_rate_ok(p_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if p_user_id is null then
    return true;
  end if;
  select count(*)::integer into v_count
    from public.messages m
   where m.created_at > timezone('utc', now()) - interval '1 hour'
     and m.sender_role in ('buyer', 'vendor')
     and exists (
       select 1
         from public.conversation_participants cp
         left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
        where cp.conversation_id = m.conversation_id
          and (cp.user_id = p_user_id or vp.user_id = p_user_id)
          and cp.role = m.sender_role
     );
  return v_count < 60;
end;
$$;

revoke all on function public.conversation_relay_rate_ok(uuid) from public, anon;
grant execute on function public.conversation_relay_rate_ok(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Notify ladder after buyer_vendor send (in-app → WA window → push)
-- ---------------------------------------------------------------------------
create or replace function public.conversation_notify_relay(
  p_conversation_id uuid,
  p_message_id uuid,
  p_sender_role text,
  p_body text,
  p_filtered boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind text;
  v_request_id uuid;
  v_buyer_user uuid;
  v_vendor_user uuid;
  v_vendor_profile uuid;
  v_recipient_user uuid;
  v_title text;
  v_url text;
  v_peer_label text;
  v_notif_id uuid;
  v_wa_identity uuid;
  v_window_open boolean := false;
  v_wa_ok boolean := false;
  v_wa_reason text := 'not_attempted';
  v_outbox_id uuid;
  v_push_queued boolean := false;
  v_quiet boolean := false;
  v_prefs jsonb;
  v_qh_start integer;
  v_qh_end integer;
  v_hour integer;
begin
  select c.kind, c.request_id into v_kind, v_request_id
    from public.conversations c
   where c.id = p_conversation_id;
  if not found or v_kind is distinct from 'buyer_vendor' then
    return jsonb_build_object('ok', false, 'reason', 'not_buyer_vendor');
  end if;

  select cp.user_id into v_buyer_user
    from public.conversation_participants cp
   where cp.conversation_id = p_conversation_id and cp.role = 'buyer'
   limit 1;

  select cp.user_id, cp.vendor_profile_id into v_vendor_user, v_vendor_profile
    from public.conversation_participants cp
   where cp.conversation_id = p_conversation_id and cp.role = 'vendor'
   limit 1;

  if p_sender_role = 'vendor' then
    v_recipient_user := v_buyer_user;
    v_title := 'Vendor question';
    v_url := '/app/chat/open/?id=' || p_conversation_id::text;
    v_peer_label := coalesce(
      (
        select nullif(split_part(coalesce(vp.display_name, vp.business_name, ''), ' ', 1), '')
          from public.vendor_profiles vp where vp.id = v_vendor_profile
      ),
      'Vendor'
    );
  else
    v_recipient_user := v_vendor_user;
    v_title := 'Buyer reply';
    v_url := '/vendor/chat/open/?id=' || p_conversation_id::text;
    v_peer_label := coalesce(
      (
        select case
          when nullif(btrim(p.display_name), '') is null then 'Buyer'
          else 'Buyer · ' || left(split_part(p.display_name, ' ', 1), 24)
        end
          from public.profiles p where p.id = v_buyer_user
      ),
      'Buyer'
    );
  end if;

  -- Contact leakage → admin flag (type system; constrained enum).
  if coalesce(p_filtered, false) then
    insert into public.admin_notifications (
      type, severity, title, body, entity_type, entity_id, deep_link, dedupe_key, audience
    ) values (
      'system',
      'warn',
      'Contact details masked',
      left('A relayed chat message hid contact details.', 180),
      'conversation',
      p_conversation_id::text,
      '/admin/whatsapp/',
      'leak:' || p_message_id::text,
      'all'
    )
    on conflict (dedupe_key) do nothing;
  end if;

  if v_recipient_user is not null then
    select np.quiet_hours into v_prefs
      from public.notification_preferences np
     where np.user_id = v_recipient_user::text;
    if v_prefs is not null then
      v_qh_start := coalesce((v_prefs ->> 'startHour')::integer, 21);
      v_qh_end := coalesce((v_prefs ->> 'endHour')::integer, 7);
      v_hour := extract(hour from timezone('Africa/Lagos', timezone('utc', now())))::integer;
      if v_qh_start = v_qh_end then
        v_quiet := false;
      elsif v_qh_start > v_qh_end then
        v_quiet := v_hour >= v_qh_start or v_hour < v_qh_end;
      else
        v_quiet := v_hour >= v_qh_start and v_hour < v_qh_end;
      end if;
    end if;

    insert into public.notifications (user_id, event_type, title, body, url, data)
    values (
      v_recipient_user::text,
      'chat_message',
      v_title,
      left(v_peer_label || ': ' || coalesce(p_body, ''), 180),
      v_url,
      jsonb_build_object(
        'conversation_id', p_conversation_id,
        'message_id', p_message_id,
        'request_id', v_request_id,
        'sender_role', p_sender_role,
        'filtered', coalesce(p_filtered, false)
      )
    )
    returning id into v_notif_id;
  end if;

  -- Resolve recipient WhatsApp identity (buyer request identity or vendor linked phone).
  if p_sender_role = 'vendor' then
    select r.whatsapp_identity_id into v_wa_identity
      from public.requests r where r.id = v_request_id;
    if v_wa_identity is null and v_buyer_user is not null then
      select wi.id into v_wa_identity
        from public.whatsapp_identities wi
       where wi.user_id = v_buyer_user
       order by wi.last_inbound_at desc nulls last
       limit 1;
    end if;
  else
    select vwl.identity_id into v_wa_identity
      from public.vendor_whatsapp_links vwl
     where vwl.vendor_profile_id = v_vendor_profile
       and not coalesce(vwl.alerts_paused, false)
     limit 1;
    if v_wa_identity is null and v_vendor_user is not null then
      select wi.id into v_wa_identity
        from public.whatsapp_identities wi
       where wi.user_id = v_vendor_user
       order by wi.last_inbound_at desc nulls last
       limit 1;
    end if;
  end if;

  if v_wa_identity is not null and not v_quiet then
    select wi.last_inbound_at is not null
       and wi.last_inbound_at > timezone('utc', now()) - interval '23 hours 55 minutes'
       and wi.opted_out_at is null
       and not coalesce(wi.blocked, false)
       and not coalesce(wi.unreachable, false)
      into v_window_open
      from public.whatsapp_identities wi
     where wi.id = v_wa_identity;

    if coalesce(v_window_open, false) then
      begin
        -- Recipient WA send uses service-role metering against recipient when linked.
        if v_recipient_user is not null then
          perform public.consume_entitlement_or_raise(
            v_recipient_user,
            case when p_sender_role = 'vendor' then 'buyer' else 'vendor' end,
            'send_whatsapp_service',
            jsonb_build_object('conversation_id', p_conversation_id, 'relay', true),
            'relay_notify_wa:' || p_message_id::text
          );
        end if;

        insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)
        values (
          v_wa_identity,
          'relay:' || p_message_id::text,
          jsonb_build_object(
            'channel', 'whatsapp',
            'kind', 'text',
            'body', left(
              case
                when p_sender_role = 'vendor' then
                  'Question from ' || v_peer_label || ':' || E'\n' || coalesce(p_body, '')
                  || E'\n\nReply here or open the app: ' || v_url
                else
                  'Reply from ' || v_peer_label || ':' || E'\n' || coalesce(p_body, '')
                  || E'\n\nOpen chat: ' || v_url
              end,
              900
            ),
            'conversationId', p_conversation_id,
            'messageId', p_message_id,
            'requestId', v_request_id
          ),
          'queued'
        )
        on conflict (idempotency_key) do nothing
        returning id into v_outbox_id;

        v_wa_ok := v_outbox_id is not null
          or exists (select 1 from public.whatsapp_outbox o where o.idempotency_key = 'relay:' || p_message_id::text);
        v_wa_reason := case when v_wa_ok then 'queued' else 'duplicate_or_failed' end;
      exception when others then
        v_wa_ok := false;
        v_wa_reason := left(SQLERRM, 120);
      end;
    else
      v_wa_reason := 'window_closed_or_unavailable';
    end if;
  elsif v_quiet then
    v_wa_reason := 'quiet_hours';
  else
    v_wa_reason := 'no_whatsapp_identity';
  end if;

  -- Push / keep in-app when WA not queued.
  if not v_wa_ok and v_recipient_user is not null and not v_quiet then
    if exists (
      select 1 from public.push_subscriptions ps where ps.user_id = v_recipient_user::text
    ) then
      insert into public.channel_outbox (channel, payload, status)
      values (
        'app',
        jsonb_build_object(
          'kind', 'chat_relay_push',
          'userId', v_recipient_user::text,
          'conversationId', p_conversation_id,
          'title', v_title,
          'body', left(coalesce(p_body, ''), 120),
          'url', v_url,
          'notificationId', v_notif_id
        ),
        'pending'
      );
      v_push_queued := true;
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'notification_id', v_notif_id,
    'whatsapp', jsonb_build_object('ok', v_wa_ok, 'reason', v_wa_reason, 'outbox_id', v_outbox_id),
    'push_queued', v_push_queued,
    'quiet_hours', v_quiet
  );
end;
$$;

revoke all on function public.conversation_notify_relay(uuid, uuid, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.conversation_notify_relay(uuid, uuid, text, text, boolean)
  to service_role, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Rewrite conversation_send: rate limit + notify after buyer_vendor insert
-- ---------------------------------------------------------------------------
create or replace function public.conversation_send(
  p_conversation_id uuid,
  p_body text,
  p_channel text default 'in_app',
  p_sender_role text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_kind text;
  v_status text;
  v_role text;
  v_body text;
  v_filtered boolean := false;
  v_msg_channel text;
  v_thread uuid;
  v_message_id uuid;
  v_seq bigint;
  v_flags jsonb;
  v_mode text;
  v_ent jsonb;
  v_notify jsonb;
  v_meter_uid uuid;
begin
  if p_channel not in ('whatsapp', 'in_app', 'push', 'email') then
    raise exception 'invalid_channel';
  end if;

  select c.kind, c.status into v_kind, v_status
  from public.conversations c
  where c.id = p_conversation_id;
  if not found then
    raise exception 'conversation_not_found';
  end if;

  if p_sender_role is not null then
    if coalesce(auth.role(), '') = 'service_role' then
      v_role := p_sender_role;
    elsif p_sender_role = 'system' and public.is_admin() then
      v_role := 'system';
    else
      raise exception 'forbidden_sender';
    end if;
  else
    select cp.role into v_role
    from public.conversation_participants cp
    left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
    where cp.conversation_id = p_conversation_id
      and (cp.user_id = v_uid or vp.user_id = v_uid)
    order by case cp.role when 'admin' then 1 when 'buyer' then 2 when 'vendor' then 3 else 4 end
    limit 1;

    if v_role is null and public.is_admin() then
      v_role := 'admin';
    end if;
    if v_role is null then
      raise exception 'not_participant';
    end if;
  end if;

  if v_status = 'taken_over' and v_role in ('bot', 'agent') then
    raise exception 'conversation_taken_over';
  end if;

  v_meter_uid := v_uid;
  if v_meter_uid is null and coalesce(auth.role(), '') = 'service_role' and v_role in ('buyer', 'vendor') then
    select coalesce(cp.user_id, vp.user_id) into v_meter_uid
      from public.conversation_participants cp
      left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
     where cp.conversation_id = p_conversation_id
       and cp.role = v_role
     limit 1;
  end if;

  if v_meter_uid is not null and v_role in ('buyer', 'vendor')
     and not public.conversation_relay_rate_ok(v_meter_uid) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  if v_kind = 'buyer_vendor' and v_role in ('buyer', 'vendor', 'admin') then
    v_body := (public.conversation_hub_mask_body(p_body) ->> 'body');
    v_filtered := coalesce((public.conversation_hub_mask_body(p_body) ->> 'filtered')::boolean, false);
  else
    v_body := left(trim(coalesce(p_body, '')), 4096);
  end if;

  if length(trim(v_body)) = 0 then
    raise exception 'empty_body';
  end if;

  -- Prompt 101: SENDER always pays relay_message / vendor chat allowance.
  -- Recipient WhatsApp delivery is metered separately in conversation_notify_relay.
  if v_meter_uid is not null and v_role in ('buyer', 'vendor') then
    v_mode := case when v_role = 'vendor' then 'vendor' else 'buyer' end;
    if v_kind = 'buyer_vendor' or p_channel <> 'whatsapp' then
      v_ent := public.consume_entitlement_or_raise(
        v_meter_uid, v_mode, 'relay_message',
        jsonb_build_object('channel', p_channel, 'conversation_id', p_conversation_id),
        'relay:' || p_conversation_id::text || ':' || gen_random_uuid()::text
      );
    else
      v_ent := public.consume_entitlement_or_raise(
        v_meter_uid, v_mode, 'send_whatsapp_service',
        jsonb_build_object('channel', p_channel, 'conversation_id', p_conversation_id),
        'relay_wa:' || p_conversation_id::text || ':' || gen_random_uuid()::text
      );
    end if;
  end if;

  v_msg_channel := case p_channel when 'whatsapp' then 'whatsapp' else 'app' end;
  v_thread := public.conversation_whatsapp_thread_id(p_conversation_id);
  v_flags := jsonb_build_object(
    'hub_channel', p_channel,
    'masked', v_filtered,
    'sender_role', v_role
  );

  insert into public.messages (
    conversation_id,
    thread_id,
    sender_role,
    channel,
    direction,
    kind,
    body,
    filtered,
    flags,
    status
  )
  values (
    p_conversation_id,
    v_thread,
    case v_role when 'bot' then 'bot' else v_role end,
    v_msg_channel,
    case when v_role in ('buyer', 'vendor') then 'in' else 'out' end,
    'text',
    v_body,
    v_filtered,
    v_flags,
  case
    when v_role in ('bot', 'agent', 'admin') and p_channel = 'whatsapp' then 'queued'
    else 'received'
  end
  )
  returning id, seq into v_message_id, v_seq;

  update public.conversations
  set updated_at = timezone('utc', now())
  where id = p_conversation_id;

  if v_kind = 'buyer_vendor' and v_role in ('buyer', 'vendor') then
    v_notify := public.conversation_notify_relay(
      p_conversation_id, v_message_id, v_role, v_body, v_filtered
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'message_id', v_message_id,
    'seq', v_seq,
    'body', v_body,
    'filtered', v_filtered,
    'channel', p_channel,
    'entitlement', v_ent,
    'notify', v_notify
  );
end;
$$;

revoke all on function public.conversation_send(uuid, text, text, text) from public;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Vendor Ask RPC (ensure + send)
-- ---------------------------------------------------------------------------
create or replace function public.vendor_ask_question(
  p_request_id uuid,
  p_vendor_profile_id uuid,
  p_body text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_vendor_user uuid;
  v_ensured jsonb;
  v_conversation_id uuid;
  v_sent jsonb;
begin
  select vp.user_id into v_vendor_user
    from public.vendor_profiles vp
   where vp.id = p_vendor_profile_id;
  if v_vendor_user is null then
    raise exception 'vendor_not_found';
  end if;

  if coalesce(auth.role(), '') <> 'service_role'
     and v_vendor_user is distinct from v_uid
     and not public.is_admin() then
    raise exception 'forbidden';
  end if;

  v_ensured := public.conversation_ensure_buyer_vendor(p_request_id, p_vendor_profile_id);
  v_conversation_id := (v_ensured ->> 'conversation_id')::uuid;

  -- Mark matching lead questioned when present.
  update public.vendor_leads vl
     set status = 'questioned',
         updated_at = timezone('utc', now())
   where vl.request_id = p_request_id
     and vl.vendor_profile_id = p_vendor_profile_id
     and vl.status in ('pending_send', 'sent', 'viewed', 'questioned');

  v_sent := public.conversation_send(v_conversation_id, p_body, 'in_app', null);

  return jsonb_build_object(
    'ok', true,
    'conversation_id', v_conversation_id,
    'send', v_sent
  );
exception
  when others then
    if SQLERRM like '%plan_limit_reached%' or SQLERRM like '%entitlement%' then
      return jsonb_build_object(
        'ok', false,
        'error', 'plan_limit_reached',
        'message', 'You have used your chat allowance. Upgrade or wait for the next reset.'
      );
    end if;
    if SQLERRM like '%rate_limited%' then
      return jsonb_build_object(
        'ok', false,
        'error', 'rate_limited',
        'message', 'You are sending too quickly. Wait a moment, then try again.'
      );
    end if;
    raise;
end;
$$;

revoke all on function public.vendor_ask_question(uuid, uuid, text) from public, anon;
grant execute on function public.vendor_ask_question(uuid, uuid, text) to authenticated, service_role;

-- Service-role helper for WhatsApp inbound (vendor or buyer ask).
create or replace function public.service_relay_ask_message(
  p_request_id uuid,
  p_vendor_profile_id uuid,
  p_body text,
  p_sender_role text,
  p_channel text default 'whatsapp'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ensured jsonb;
  v_conversation_id uuid;
  v_sent jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  if p_sender_role not in ('buyer', 'vendor') then
    raise exception 'invalid_sender_role';
  end if;

  v_ensured := public.conversation_ensure_buyer_vendor(p_request_id, p_vendor_profile_id);
  v_conversation_id := (v_ensured ->> 'conversation_id')::uuid;
  v_sent := public.conversation_send(v_conversation_id, p_body, p_channel, p_sender_role);

  if p_sender_role = 'vendor' then
    update public.vendor_leads vl
       set status = 'questioned',
           updated_at = timezone('utc', now())
     where vl.request_id = p_request_id
       and vl.vendor_profile_id = p_vendor_profile_id
       and vl.status in ('pending_send', 'sent', 'viewed', 'questioned');
  end if;

  return jsonb_build_object(
    'ok', true,
    'conversation_id', v_conversation_id,
    'send', v_sent
  );
end;
$$;

revoke all on function public.service_relay_ask_message(uuid, uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.service_relay_ask_message(uuid, uuid, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 6. Vendor lead ambiguity + route vendor inbound
-- ---------------------------------------------------------------------------
create or replace function public.conversation_route_vendor_inbound(
  p_identity_id uuid,
  p_body text,
  p_context jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_vendor_user uuid;
  v_vendor_profile uuid;
  v_lead_id uuid;
  v_request_id uuid;
  v_options jsonb;
  v_sent jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;

  select wi.user_id into v_vendor_user
    from public.whatsapp_identities wi
   where wi.id = p_identity_id;
  if v_vendor_user is null then
    return jsonb_build_object('status', 'unrouted', 'reason', 'no_linked_user');
  end if;

  select vp.id into v_vendor_profile
    from public.vendor_profiles vp
   where vp.user_id = v_vendor_user
   order by vp.updated_at desc nulls last
   limit 1;
  if v_vendor_profile is null then
    return jsonb_build_object('status', 'unrouted', 'reason', 'no_vendor_profile');
  end if;

  if p_context ? 'lead_id' then
    v_lead_id := (p_context ->> 'lead_id')::uuid;
  elsif p_context ? 'request_id' then
    v_request_id := (p_context ->> 'request_id')::uuid;
  end if;

  if v_lead_id is not null then
    select vl.request_id into v_request_id
      from public.vendor_leads vl
     where vl.id = v_lead_id
       and vl.vendor_profile_id = v_vendor_profile;
  end if;

  if v_request_id is null then
    select coalesce(jsonb_agg(row_to_json(r)::jsonb), '[]'::jsonb)
      into v_options
      from (
        select vl.id as lead_id,
               vl.request_id,
               vl.lead_ref,
               vl.status,
               vl.created_at,
               left(coalesce(vl.payload->>'summary', r.category_slug, 'Lead'), 40) as label
          from public.vendor_leads vl
          left join public.requests r on r.id = vl.request_id
         where vl.vendor_profile_id = v_vendor_profile
           and vl.status in ('pending_send', 'sent', 'viewed', 'questioned', 'quoted')
           and (vl.expires_at is null or vl.expires_at > timezone('utc', now()))
         order by vl.created_at desc
         limit 5
      ) r;

    if jsonb_array_length(coalesce(v_options, '[]'::jsonb)) = 1 then
      v_lead_id := (v_options -> 0 ->> 'lead_id')::uuid;
      v_request_id := (v_options -> 0 ->> 'request_id')::uuid;
    elsif coalesce(jsonb_array_length(v_options), 0) > 1 then
      return jsonb_build_object(
        'status', 'ambiguous',
        'options', v_options,
        'prompt', 'Which lead is this about?'
      );
    else
      return jsonb_build_object('status', 'unrouted', 'reason', 'no_open_leads', 'options', '[]'::jsonb);
    end if;
  end if;

  v_sent := public.service_relay_ask_message(
    v_request_id, v_vendor_profile, p_body, 'vendor', 'whatsapp'
  );

  return jsonb_build_object(
    'status', 'attached',
    'conversation_id', v_sent ->> 'conversation_id',
    'lead_id', v_lead_id,
    'request_id', v_request_id,
    'message', v_sent
  );
end;
$$;

revoke all on function public.conversation_route_vendor_inbound(uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.conversation_route_vendor_inbound(uuid, text, jsonb)
  to service_role;

-- ---------------------------------------------------------------------------
-- 7. List: peer display (buyer alias / vendor first name) + lead/booking refs
-- ---------------------------------------------------------------------------
create or replace function public.conversation_list_for_me()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
  v_is_vendor boolean := false;
begin
  if auth.uid() is null and not public.is_admin() then
    return '[]'::jsonb;
  end if;

  if auth.uid() is not null then
    perform public.conversation_sync_owned_request_concierges(auth.uid());
    select exists (
      select 1 from public.vendor_profiles vp where vp.user_id = auth.uid()
    ) into v_is_vendor;
  end if;

  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.sort_at desc nulls last), '[]'::jsonb)
  into v_rows
  from (
    select
      c.id,
      c.request_id,
      c.booking_id,
      c.kind,
      c.status,
      c.taken_over_at,
      c.updated_at,
      r.category_slug,
      r.request_ref,
      (
        select vl.id
          from public.vendor_leads vl
          join public.conversation_participants cp
            on cp.conversation_id = c.id and cp.role = 'vendor'
         where vl.request_id = c.request_id
           and vl.vendor_profile_id = cp.vendor_profile_id
         order by vl.created_at desc
         limit 1
      ) as lead_id,
      (
        select vl.lead_ref
          from public.vendor_leads vl
          join public.conversation_participants cp
            on cp.conversation_id = c.id and cp.role = 'vendor'
         where vl.request_id = c.request_id
           and vl.vendor_profile_id = cp.vendor_profile_id
         order by vl.created_at desc
         limit 1
      ) as lead_ref,
      coalesce(
        case
          when c.kind = 'buyer_vendor' and v_is_vendor then
            coalesce(
              (
                select case
                  when nullif(btrim(p.display_name), '') is null then 'Buyer'
                  else 'Buyer · ' || left(split_part(p.display_name, ' ', 1), 24)
                end
                  from public.conversation_participants cp
                  join public.profiles p on p.id = cp.user_id
                 where cp.conversation_id = c.id and cp.role = 'buyer'
                 limit 1
              ),
              'Buyer'
            )
          else
            coalesce(
              (
                select coalesce(
                  nullif(split_part(coalesce(vp.display_name, ''), ' ', 1), ''),
                  nullif(vp.business_name, ''),
                  vp.display_name
                )
                  from public.conversation_participants cp
                  join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
                 where cp.conversation_id = c.id and cp.role = 'vendor'
                 limit 1
              ),
              case c.kind
                when 'buyer_concierge' then
                  trim(both ' · ' from concat_ws(
                    ' · ',
                    nullif(initcap(replace(coalesce(r.category_slug, ''), '-', ' ')), ''),
                    nullif(r.request_ref, '')
                  ))
                when 'vendor_support' then 'AskAlert support'
                else 'Conversation'
              end
            )
        end
      ) as title,
      (
        select cp.vendor_profile_id
          from public.conversation_participants cp
         where cp.conversation_id = c.id and cp.role = 'vendor'
         limit 1
      ) as vendor_profile_id,
      (
        select m.body
        from public.messages m
        where m.conversation_id = c.id
        order by m.seq desc nulls last, m.created_at desc
        limit 1
      ) as last_body,
      (
        select m.created_at
        from public.messages m
        where m.conversation_id = c.id
        order by m.seq desc nulls last, m.created_at desc
        limit 1
      ) as last_at,
      (
        select max(m.seq)
        from public.messages m
        where m.conversation_id = c.id
      ) as max_seq,
      (
        select coalesce(max(cp.last_read_seq), 0)
        from public.conversation_participants cp
        where cp.conversation_id = c.id
          and (
            cp.user_id = auth.uid()
            or exists (
              select 1 from public.vendor_profiles vp
               where vp.id = cp.vendor_profile_id and vp.user_id = auth.uid()
            )
          )
      ) as last_read_seq,
      coalesce(
        (
          select max(m.created_at)
          from public.messages m
          where m.conversation_id = c.id
        ),
        c.updated_at,
        r.created_at
      ) as sort_at
    from public.conversations c
    left join public.requests r on r.id = c.request_id
    where public.conversation_user_is_participant(c.id)
      and (
        c.kind is distinct from 'buyer_concierge'
        or public.buyer_owns_request(c.request_id, auth.uid())
        or public.is_admin()
      )
  ) t;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

revoke all on function public.conversation_list_for_me() from public;
grant execute on function public.conversation_list_for_me() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Lead WA buttons: Quote, Ask, Decline (Ask relay path)
-- ---------------------------------------------------------------------------
create or replace function public.request_enqueue_vendor_lead_whatsapp(
  p_lead_id uuid,
  p_identity_id uuid,
  p_lead_ref text,
  p_summary text,
  p_category_slug text,
  p_area_slug text,
  p_quantity integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_wi public.whatsapp_identities;
  v_window_open boolean := false;
  v_mode text;
  v_payload jsonb;
  v_outbox_id uuid;
  v_template_ok boolean := false;
  v_qty_text text;
begin
  select * into v_wi from public.whatsapp_identities where id = p_identity_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_identity');
  end if;
  if v_wi.opted_out_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'opted_out');
  end if;
  if coalesce(v_wi.blocked, false) then
    return jsonb_build_object('ok', false, 'reason', 'blocked');
  end if;
  if coalesce(v_wi.unreachable, false) then
    return jsonb_build_object('ok', false, 'reason', 'unreachable');
  end if;

  v_window_open := v_wi.last_inbound_at is not null
    and v_wi.last_inbound_at > timezone('utc', now()) - interval '23 hours 55 minutes';

  v_qty_text := greatest(coalesce(p_quantity, 1), 1)::text || ' unit'
    || case when greatest(coalesce(p_quantity, 1), 1) = 1 then '' else 's' end;

  if v_window_open then
    v_mode := 'interactive';
    v_payload := jsonb_build_object(
      'channel', 'whatsapp',
      'kind', 'interactive_buttons',
      'body', left(coalesce(nullif(btrim(p_summary), ''), 'New AskAlert lead'), 900),
      'buttons', jsonb_build_array(
        jsonb_build_object('id', 'lead:quote:' || p_lead_id::text, 'title', 'Quote'),
        jsonb_build_object('id', 'lead:ask:' || p_lead_id::text, 'title', 'Ask'),
        jsonb_build_object('id', 'lead:decline:' || p_lead_id::text, 'title', 'Decline')
      ),
      'leadId', p_lead_id,
      'leadRef', p_lead_ref
    );
  else
    select exists (
      select 1 from public.whatsapp_templates t
       where t.name = 'askalert_vendor_lead'
         and t.language_code = 'en'
         and t.status = 'approved'
    ) into v_template_ok;
    if not v_template_ok then
      return jsonb_build_object('ok', false, 'reason', 'no_approved_template', 'mode', 'template');
    end if;
    v_mode := 'template';
    v_payload := jsonb_build_object(
      'channel', 'whatsapp',
      'kind', 'template',
      'notificationEvent', 'lead_alert',
      'templateName', 'askalert_vendor_lead',
      'leadId', p_lead_id,
      'leadRef', p_lead_ref,
      'templateValues', jsonb_build_object(
        'lead_ref', left(coalesce(p_lead_ref, p_lead_id::text), 60),
        'service', left(coalesce(nullif(btrim(p_category_slug), ''), 'service'), 60),
        'quantity_text', left(v_qty_text, 60),
        'location', left(coalesce(nullif(btrim(p_area_slug), ''), 'your area'), 60)
      )
    );
  end if;

  insert into public.whatsapp_outbox (
    identity_id, idempotency_key, payload, status
  ) values (
    p_identity_id,
    'vendor-lead:' || p_lead_id::text,
    v_payload,
    'queued'
  )
  on conflict (idempotency_key) do update
    set payload = excluded.payload,
        updated_at = timezone('utc', now())
  returning id into v_outbox_id;

  return jsonb_build_object(
    'ok', true,
    'outboxId', v_outbox_id,
    'mode', v_mode,
    'windowOpen', v_window_open
  );
end;
$$;

revoke all on function public.request_enqueue_vendor_lead_whatsapp(uuid, uuid, text, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.request_enqueue_vendor_lead_whatsapp(uuid, uuid, text, text, text, text, integer)
  to service_role;
