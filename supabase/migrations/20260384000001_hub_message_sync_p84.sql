-- Prompt 84: keep thread + hub messages in sync (WA assistant replies visible in /app).
-- Down: supabase/rollbacks/20260384000001_hub_message_sync_p84.down.sql

-- ---------------------------------------------------------------------------
-- Resolve the concierge conversation for an open WhatsApp thread
-- ---------------------------------------------------------------------------
create or replace function public.conversation_hub_for_whatsapp_thread(p_thread_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_conversation_id uuid;
  v_request_id uuid;
  v_ensured jsonb;
begin
  select cb.conversation_id into v_conversation_id
    from public.channel_bindings cb
   where cb.channel = 'whatsapp'
     and cb.external_id = p_thread_id::text
   limit 1;

  if v_conversation_id is not null then
    return v_conversation_id;
  end if;

  select nullif(trim(t.request_id), '')::uuid into v_request_id
    from public.threads t
   where t.id = p_thread_id;

  if v_request_id is null then
    return null;
  end if;

  v_ensured := public.conversation_ensure_buyer_concierge(v_request_id);
  return (v_ensured ->> 'conversation_id')::uuid;
end;
$$;

revoke all on function public.conversation_hub_for_whatsapp_thread(uuid) from public;
grant execute on function public.conversation_hub_for_whatsapp_thread(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Attach every message on the thread that still lacks conversation_id
-- ---------------------------------------------------------------------------
create or replace function public.conversation_sync_thread_messages(p_thread_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conversation_id uuid;
  v_updated int := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_admin() then
    raise exception 'forbidden';
  end if;

  v_conversation_id := public.conversation_hub_for_whatsapp_thread(p_thread_id);
  if v_conversation_id is null then
    return jsonb_build_object('ok', false, 'reason', 'no_conversation');
  end if;

  update public.messages
     set conversation_id = v_conversation_id
   where thread_id = p_thread_id
     and conversation_id is distinct from v_conversation_id;

  get diagnostics v_updated = row_count;

  return jsonb_build_object(
    'ok', true,
    'conversation_id', v_conversation_id,
    'updated', v_updated
  );
end;
$$;

revoke all on function public.conversation_sync_thread_messages(uuid) from public;
grant execute on function public.conversation_sync_thread_messages(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Extend attach: always sync thread afterwards so bot outbound rows land in-hub
-- ---------------------------------------------------------------------------
create or replace function public.conversation_attach_thread_message(
  p_thread_id uuid,
  p_message_id uuid default null,
  p_identity_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_thread public.threads%rowtype;
  v_request_id uuid;
  v_conversation_id uuid;
  v_previous_conversation_id uuid;
  v_ensured jsonb;
  v_attached int := 0;
  v_request_created_at timestamptz;
  v_sync jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_admin() then
    if auth.uid() is not null then
      raise exception 'forbidden';
    end if;
  end if;

  select * into v_thread from public.threads where id = p_thread_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_thread');
  end if;

  if p_message_id is not null and not exists (
    select 1 from public.messages where id = p_message_id
  ) then
    return jsonb_build_object('ok', false, 'reason', 'no_message');
  end if;

  if v_thread.request_id is not null and length(trim(v_thread.request_id)) > 0 then
    begin
      v_request_id := v_thread.request_id::uuid;
    exception when others then
      v_request_id := null;
    end;
  end if;

  select cb.conversation_id into v_previous_conversation_id
    from public.channel_bindings cb
   where cb.channel = 'whatsapp' and cb.external_id = p_thread_id::text
   limit 1;

  if v_request_id is not null then
    v_ensured := public.conversation_ensure_buyer_concierge(v_request_id);
    v_conversation_id := (v_ensured ->> 'conversation_id')::uuid;
    select created_at into v_request_created_at
      from public.requests where id = v_request_id;
  else
    v_conversation_id := v_previous_conversation_id;
  end if;

  if v_conversation_id is null then
    return jsonb_build_object('ok', false, 'reason', 'no_conversation');
  end if;

  if p_identity_id is not null then
    insert into public.conversation_participants (
      conversation_id, participant_key, role, whatsapp_identity_id, channel_preference
    )
    values (
      v_conversation_id,
      'wa:' || p_identity_id::text,
      'buyer',
      p_identity_id,
      'whatsapp'
    )
    on conflict do nothing;

    update public.conversation_participants cp
       set user_id = wi.user_id
      from public.whatsapp_identities wi
     where cp.conversation_id = v_conversation_id
       and cp.whatsapp_identity_id = p_identity_id
       and wi.id = p_identity_id
       and wi.user_id is not null
       and cp.user_id is distinct from wi.user_id;
  end if;

  insert into public.channel_bindings (conversation_id, channel, external_id, thread_id, metadata)
  values (
    v_conversation_id,
    'whatsapp',
    p_thread_id::text,
    p_thread_id,
    jsonb_build_object('attached', true, 'request_id', v_request_id)
  )
  on conflict (channel, external_id) do update
    set conversation_id = excluded.conversation_id,
        thread_id = excluded.thread_id,
        metadata = excluded.metadata;

  if p_message_id is not null then
    update public.messages
       set conversation_id = v_conversation_id
     where id = p_message_id
       and (
         conversation_id is null
         or conversation_id = v_conversation_id
         or (
           v_previous_conversation_id is not null
           and conversation_id = v_previous_conversation_id
           and v_previous_conversation_id is distinct from v_conversation_id
         )
       );
    get diagnostics v_attached = row_count;
  else
    update public.messages
       set conversation_id = v_conversation_id
     where thread_id = p_thread_id
       and (
         conversation_id is null
         or (
           v_previous_conversation_id is not null
           and conversation_id = v_previous_conversation_id
           and v_previous_conversation_id is distinct from v_conversation_id
           and v_request_created_at is not null
           and created_at >= v_request_created_at - interval '2 hours'
           and created_at <= v_request_created_at + interval '5 minutes'
         )
       );
    get diagnostics v_attached = row_count;
  end if;

  v_sync := public.conversation_sync_thread_messages(p_thread_id);

  return jsonb_build_object(
    'ok', true,
    'conversation_id', v_conversation_id,
    'previous_conversation_id', v_previous_conversation_id,
    'request_id', v_request_id,
    'message_id', p_message_id,
    'attached', v_attached,
    'sync', v_sync
  );
end;
$$;

-- One-time backfill: orphan WA rows on bound threads
update public.messages m
   set conversation_id = cb.conversation_id
  from public.channel_bindings cb
 where m.conversation_id is null
   and m.thread_id is not null
   and cb.channel = 'whatsapp'
   and cb.external_id = m.thread_id::text;

-- ---------------------------------------------------------------------------
-- Ops: reset this month's request quota for a buyer (testing / support)
-- ---------------------------------------------------------------------------
create or replace function public.admin_reset_buyer_request_usage(
  p_user_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted int;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'user_required' using errcode = '22023';
  end if;
  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  delete from public.usage_events u
   where u.user_id = p_user_id
     and u.type = 'request'
     and u.created_at >= date_trunc('month', timezone('utc', now()));

  get diagnostics v_deleted = row_count;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'admin_reset_buyer_request_usage',
    'usage_events',
    p_user_id,
    jsonb_build_object('deleted', v_deleted, 'reason', left(trim(p_reason), 500))
  );

  return jsonb_build_object('ok', true, 'deleted', v_deleted);
end;
$$;

revoke all on function public.admin_reset_buyer_request_usage(uuid, text) from public, anon;
grant execute on function public.admin_reset_buyer_request_usage(uuid, text) to authenticated;