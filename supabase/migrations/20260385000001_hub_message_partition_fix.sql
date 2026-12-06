-- Keep each request's in-app chat history: one WA thread, many buyer_concierge conversations.
-- Sync only fills conversation_id on orphan rows; never steal messages from older requests.
-- Down: supabase/rollbacks/20260385000001_hub_message_partition_fix.down.sql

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
  select nullif(trim(t.request_id), '') into v_request_id
    from public.threads t
   where t.id = p_thread_id;

  if v_request_id is not null then
    begin
      v_ensured := public.conversation_ensure_buyer_concierge(v_request_id::uuid);
      v_conversation_id := (v_ensured ->> 'conversation_id')::uuid;
      if v_conversation_id is not null then
        return v_conversation_id;
      end if;
    exception when others then
      null;
    end;
  end if;

  select cb.conversation_id into v_conversation_id
    from public.channel_bindings cb
   where cb.channel = 'whatsapp'
     and cb.external_id = p_thread_id::text
   limit 1;

  return v_conversation_id;
end;
$$;

revoke all on function public.conversation_hub_for_whatsapp_thread(uuid) from public;
grant execute on function public.conversation_hub_for_whatsapp_thread(uuid) to service_role;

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
     and conversation_id is null;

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
       and (conversation_id is null or conversation_id = v_conversation_id);
    get diagnostics v_attached = row_count;
  else
    update public.messages
       set conversation_id = v_conversation_id
     where thread_id = p_thread_id
       and conversation_id is null;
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

revoke all on function public.conversation_attach_thread_message(uuid, uuid, uuid) from public;
grant execute on function public.conversation_attach_thread_message(uuid, uuid, uuid) to service_role;