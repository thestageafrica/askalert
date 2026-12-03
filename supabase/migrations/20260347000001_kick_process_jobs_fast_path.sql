-- Fast path: do not wait for the once-per-minute cron to drain WhatsApp jobs/outbox.
-- Admin replies and webhook ingest kick process-jobs via pg_net immediately.

create or replace function public.kick_process_jobs()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() is distinct from 'service_role' and not public.is_admin() then
    raise exception 'not_admin';
  end if;
  perform public.invoke_process_jobs_cron();
  return jsonb_build_object('ok', true, 'kicked', true);
end;
$$;

revoke all on function public.kick_process_jobs() from public;
grant execute on function public.kick_process_jobs() to authenticated;
grant execute on function public.kick_process_jobs() to service_role;

create or replace function public.admin_whatsapp_takeover(
  p_thread_id uuid,
  p_controlled boolean,
  p_reply_body text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_identity uuid;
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

  if p_controlled and length(v_body) > 0 then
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
$$;

revoke all on function public.admin_whatsapp_takeover(uuid, boolean, text) from public;
grant execute on function public.admin_whatsapp_takeover(uuid, boolean, text) to authenticated;
grant execute on function public.admin_whatsapp_takeover(uuid, boolean, text) to service_role;

create or replace function public.admin_whatsapp_reply(
  p_thread_id uuid,
  p_body text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
  where id = p_thread_id;

  if v_identity is null then
    raise exception 'thread_not_found';
  end if;
  if not v_human then
    raise exception 'not_human_controlled';
  end if;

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
$$;

revoke all on function public.admin_whatsapp_reply(uuid, text) from public;
grant execute on function public.admin_whatsapp_reply(uuid, text) to authenticated;
grant execute on function public.admin_whatsapp_reply(uuid, text) to service_role;
