-- While staff hold a WhatsApp chat the buyer gets what staff write and nothing the bot writes. Enforced where
-- every message is queued. Payment, refund and booking notices still go, and are marked automatic on the desk.

insert into public.app_settings (key, value) values ('whatsapp.takeover_holding_reply', '{"enabled": false}'::jsonb) on conflict (key) do nothing;

create or replace function public.whatsapp_takeover_holding_reply()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  return coalesce((select (value->>'enabled')::boolean from public.app_settings where key = 'whatsapp.takeover_holding_reply'), false);
end;
$$;

create or replace function public.set_whatsapp_takeover_holding_reply(p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  insert into public.app_settings (key, value) values ('whatsapp.takeover_holding_reply', jsonb_build_object('enabled', coalesce(p_enabled, false)))
  on conflict (key) do update set value = excluded.value;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'whatsapp_takeover_holding_reply', 'app_settings', auth.uid(), jsonb_build_object('enabled', coalesce(p_enabled, false)));
  return coalesce(p_enabled, false);
end;
$$;
revoke all on function public.whatsapp_takeover_holding_reply(), public.set_whatsapp_takeover_holding_reply(boolean) from public, anon;
grant execute on function public.whatsapp_takeover_holding_reply(), public.set_whatsapp_takeover_holding_reply(boolean) to authenticated;

-- What may still be queued for a held chat: staff, STOP and START, the rate notice, another person's relayed words,
-- vendor alerts, and payment, refund and booking notices. Null: written by the bot.
create or replace function public.whatsapp_takeover_class(p_key text, p_payload jsonb)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when p_payload ? 'authorAdminId' then 'staff'
    when p_key like 'optout:%' or p_key like 'optin:%' then 'stop_start'
    when p_key like 'rate:%' then 'rate'
    when p_key like 'human-wait:%' then 'holding'
    when p_key like 'relay:%' or p_key like 'vendor-lead:%' or p_key like 'vendor\_alert:%' then 'person'
    when p_key like 'booking:%' or p_key like 'bank\_decision:%'
      or p_key ~ '^buyer-status:(payment_due|booking_confirmed|check_in_code|inspection_scheduled|job_started|job_completed|claim_update|admin_update):'
      then 'system'
    else null
  end;
$$;
revoke all on function public.whatsapp_takeover_class(text, jsonb) from public, anon, authenticated;
grant execute on function public.whatsapp_takeover_class(text, jsonb) to service_role;

-- When staff took the buyer chat of this number, or null when nobody holds it.
create or replace function public.whatsapp_staff_hold_since(p_identity_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select min(coalesce(t.human_controlled_at, t.updated_at)) from public.threads t
   where t.whatsapp_identity_id = p_identity_id and t.human_controlled and t.human_controlled_by is not null
     and coalesce(t.party_role, 'buyer') <> 'vendor'
     and coalesce(auth.role(), '') in ('', 'service_role', 'authenticated');
$$;
revoke all on function public.whatsapp_staff_hold_since(uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_staff_hold_since(uuid) to service_role;

create or replace function public.whatsapp_outbox_during_takeover()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_since timestamptz := public.whatsapp_staff_hold_since(new.identity_id);
  v_class text;
  v_thread uuid;
  v_message uuid;
begin
  -- A repeat of a queued key is about to be ignored; it must not leave a second mark on the desk.
  if v_since is null or exists (select 1 from public.whatsapp_outbox o where o.idempotency_key = new.idempotency_key) then
    return new;
  end if;
  v_class := public.whatsapp_takeover_class(new.idempotency_key, new.payload);
  if v_class = 'holding' and not (
       coalesce((select (value->>'enabled')::boolean from public.app_settings where key = 'whatsapp.takeover_holding_reply'), false)
       and not exists (select 1 from public.whatsapp_outbox o where o.identity_id = new.identity_id
                        and o.idempotency_key like 'human-wait:%' and o.created_at >= v_since and o.status <> 'skipped')) then
    v_class := null;
  end if;
  if v_class is null then
    -- Kept as a record and never sent, then or later.
    new.status := 'skipped';
    new.error_code := 'staff_takeover';
    return new;
  end if;
  if v_class in ('system', 'holding') and new.message_id is null and coalesce(new.payload->>'body', '') <> '' then
    select t.id into v_thread from public.threads t
     where t.whatsapp_identity_id = new.identity_id and t.human_controlled and t.human_controlled_by is not null limit 1;
    insert into public.messages (thread_id, sender_role, channel, direction, kind, body, status)
    values (v_thread, 'system', 'whatsapp', 'out', 'system', 'Automatic message: ' || (new.payload->>'body'), 'sent')
    returning id into v_message;
    new.thread_id := coalesce(new.thread_id, v_thread);
  end if;
  return new;
end;
$$;
revoke all on function public.whatsapp_outbox_during_takeover() from public, anon, authenticated;
drop trigger if exists whatsapp_outbox_during_takeover on public.whatsapp_outbox;
create trigger whatsapp_outbox_during_takeover before insert on public.whatsapp_outbox
for each row execute function public.whatsapp_outbox_during_takeover();

-- Bot messages still waiting to go when staff take over are dropped.
create or replace function public.whatsapp_takeover_drop_queued()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.whatsapp_outbox
     set status = 'skipped', error_code = 'staff_takeover', updated_at = timezone('utc', now())
   where identity_id = new.whatsapp_identity_id and status = 'queued'
     and coalesce(public.whatsapp_takeover_class(idempotency_key, payload), 'holding') = 'holding';
  return null;
end;
$$;
revoke all on function public.whatsapp_takeover_drop_queued() from public, anon, authenticated;
drop trigger if exists threads_takeover_drop_queued on public.threads;
create trigger threads_takeover_drop_queued after update of human_controlled, human_controlled_by on public.threads
for each row when (new.human_controlled and new.human_controlled_by is not null and (not old.human_controlled or old.human_controlled_by is null))
execute function public.whatsapp_takeover_drop_queued();

-- Handing back: a buyer message nobody answered stays on the attention list.
create or replace function public.whatsapp_takeover_keep_unanswered()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.messages m
     where m.thread_id = new.id and m.direction = 'in' and m.created_at >= coalesce(old.human_controlled_at, old.updated_at)
       and not exists (select 1 from public.messages a where a.thread_id = new.id and a.direction = 'out'
                        and a.sender_role = 'admin' and a.seq > m.seq)) then
    new.needs_reply := true;
    new.desk_status := 'needs_human';
  end if;
  return new;
end;
$$;
revoke all on function public.whatsapp_takeover_keep_unanswered() from public, anon, authenticated;
drop trigger if exists threads_takeover_keep_unanswered on public.threads;
create trigger threads_takeover_keep_unanswered before update of human_controlled on public.threads
for each row when (old.human_controlled and old.human_controlled_by is not null and not new.human_controlled)
execute function public.whatsapp_takeover_keep_unanswered();

CREATE OR REPLACE FUNCTION public.admin_whatsapp_reply(p_thread_id uuid, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_identity uuid;
  v_human boolean;
  v_outbox_id uuid;
  v_message_id uuid;
  v_body text;
  v_role text;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  select ur.role into v_role
  from public.user_roles ur
  where ur.user_id = auth.uid()
    and ur.status = 'active'
    and ur.role in ('admin_super', 'admin_operations', 'admin_support', 'admin_readonly')
  order by case ur.role
    when 'admin_super' then 1
    when 'admin_operations' then 2
    when 'admin_support' then 3
    else 4
  end
  limit 1;

  if v_role = 'admin_readonly' then
    raise exception 'read_only';
  end if;

  v_body := left(trim(coalesce(p_body, '')), 4096);
  if length(v_body) = 0 then
    raise exception 'empty_body';
  end if;

  select whatsapp_identity_id, human_controlled
  into v_identity, v_human
  from public.threads
  where id = p_thread_id
  for update;

  if v_identity is null then
    raise exception 'thread_not_found';
  end if;
  if not v_human then
    raise exception 'not_human_controlled';
  end if;

  select o.id, o.message_id into v_outbox_id, v_message_id from public.whatsapp_outbox o
   where o.thread_id = p_thread_id and o.payload->>'authorAdminId' = auth.uid()::text and o.payload->>'body' = v_body
     and o.status <> 'failed' and o.created_at > timezone('utc', now()) - interval '60 seconds'
   limit 1;
  if found then
    return jsonb_build_object('ok', true, 'outbox_id', v_outbox_id, 'message_id', v_message_id, 'duplicate', true);
  end if;

  -- Replying holds the chat: the bot stays quiet from here.
  update public.threads set human_controlled_by = auth.uid(), human_controlled_at = coalesce(human_controlled_at, timezone('utc', now()))
   where id = p_thread_id and human_controlled_by is null;

  insert into public.messages (
    thread_id, sender_role, author_admin_id, channel, direction, kind, body, status
  )
  values (
    p_thread_id, 'admin', auth.uid(), 'whatsapp', 'out', 'text', v_body, 'queued'
  )
  returning id into v_message_id;

  insert into public.whatsapp_outbox (
    identity_id, thread_id, message_id, idempotency_key, payload, status
  )
  values (
    v_identity,
    p_thread_id,
    v_message_id,
    'admin-reply:' || p_thread_id::text || ':' || extract(epoch from timezone('utc', now()))::text,
    jsonb_build_object(
      'channel', 'whatsapp',
      'kind', 'text',
      'body', v_body,
      'authorAdminId', auth.uid()
    ),
    'queued'
  )
  returning id into v_outbox_id;

  update public.threads
  set needs_reply = false,
      desk_status = 'waiting_on_buyer',
      updated_at = timezone('utc', now())
  where id = p_thread_id;

  insert into public.whatsapp_admin_actions (thread_id, admin_user_id, action, meta)
  values (
    p_thread_id,
    auth.uid(),
    'admin_reply',
    jsonb_build_object('message_id', v_message_id)
  );

  perform public.invoke_process_jobs_cron();

  return jsonb_build_object(
    'ok', true,
    'outbox_id', v_outbox_id,
    'message_id', v_message_id
  );
end;
$function$
;

revoke all on function public.admin_whatsapp_reply(uuid, text) from public, anon;
grant execute on function public.admin_whatsapp_reply(uuid, text) to authenticated;

CREATE OR REPLACE FUNCTION public.admin_whatsapp_takeover(p_thread_id uuid, p_controlled boolean, p_reply_body text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_identity uuid;
  v_outbox_id uuid;
  v_message_id uuid;
  v_body text;
  v_role text;
begin
  -- takeover_role_check
  if public.is_admin() and not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'read_only' using errcode = '42501';
  end if;
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  select ur.role into v_role
  from public.user_roles ur
  where ur.user_id = auth.uid()
    and ur.status = 'active'
    and ur.role in ('admin_super', 'admin_operations', 'admin_support', 'admin_readonly')
  order by case ur.role
    when 'admin_super' then 1
    when 'admin_operations' then 2
    when 'admin_support' then 3
    else 4
  end
  limit 1;

  if v_role = 'admin_readonly' and p_controlled and p_reply_body is not null and length(trim(p_reply_body)) > 0 then
    raise exception 'read_only';
  end if;

  update public.threads
  set human_controlled = p_controlled,
      human_controlled_at = case when p_controlled then timezone('utc', now()) else null end,
      human_controlled_by = case when p_controlled then auth.uid() else null end,
      desk_status = case
        when p_controlled then 'human_active'
        else 'bot_active'
      end,
      needs_reply = case when p_controlled then needs_reply else false end,
      updated_at = timezone('utc', now())
  where id = p_thread_id
  returning whatsapp_identity_id into v_identity;

  if v_identity is null then
    raise exception 'thread_not_found';
  end if;

  insert into public.whatsapp_admin_actions (thread_id, admin_user_id, action, meta)
  values (
    p_thread_id,
    auth.uid(),
    case when p_controlled then 'human_takeover' else 'bot_resume' end,
    jsonb_build_object('has_reply', p_reply_body is not null and length(trim(p_reply_body)) > 0)
  );

  insert into public.messages (
    thread_id, sender_role, author_admin_id, channel, direction, kind, body, status
  )
  values (
    p_thread_id,
    'system',
    auth.uid(),
    'whatsapp',
    'out',
    'system',
    case when p_controlled then 'Admin took over this thread.' else 'Bot resumed on this thread.' end,
    'sent'
  );

  v_body := left(trim(coalesce(p_reply_body, '')), 4096);

  if p_controlled and length(v_body) > 0 and not exists (
    select 1 from public.whatsapp_outbox o
     where o.thread_id = p_thread_id and o.payload->>'authorAdminId' = auth.uid()::text and o.payload->>'body' = v_body
       and o.status <> 'failed' and o.created_at > timezone('utc', now()) - interval '60 seconds') then
    insert into public.messages (
      thread_id, sender_role, author_admin_id, channel, direction, kind, body, status
    )
    values (
      p_thread_id, 'admin', auth.uid(), 'whatsapp', 'out', 'text', v_body, 'queued'
    )
    returning id into v_message_id;

    insert into public.whatsapp_outbox (
      identity_id, thread_id, message_id, idempotency_key, payload, status
    )
    values (
      v_identity,
      p_thread_id,
      v_message_id,
      'admin-reply:' || p_thread_id::text || ':' || extract(epoch from timezone('utc', now()))::text,
      jsonb_build_object(
        'channel', 'whatsapp',
        'kind', 'text',
        'body', v_body,
        'authorAdminId', auth.uid()
      ),
      'queued'
    )
    returning id into v_outbox_id;

    update public.threads
    set needs_reply = false,
        desk_status = 'waiting_on_buyer',
        updated_at = timezone('utc', now())
    where id = p_thread_id;

    -- Drain outbox now (do not wait for minute cron).
    perform public.invoke_process_jobs_cron();
  end if;

  return jsonb_build_object(
    'ok', true,
    'outbox_id', v_outbox_id,
    'message_id', v_message_id
  );
end;
$function$
;

revoke all on function public.admin_whatsapp_takeover(uuid, boolean, text) from public, anon;
grant execute on function public.admin_whatsapp_takeover(uuid, boolean, text) to authenticated;

notify pgrst, 'reload schema';
