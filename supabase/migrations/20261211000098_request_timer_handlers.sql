-- request_schedule_timers books request_escalate (6 hours) and request_nudge (42 hours). Until now neither had a handler.
--   request_run_escalate: a request that is still open with no active quote raises ONE admin alert: request id, category and
--     area only. No buyer, vendor or budget detail.
--   request_run_nudge: the same test, then ONE in-app notice to the buyer. Nothing goes to WhatsApp, push or email.
-- Both do nothing when a quote exists or the request is closed, and both are safe to run twice.
-- Down: supabase/rollbacks/20261211000098_request_timer_handlers.down.sql

create or replace function public.request_open_without_quote(p_request_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.requests r where r.id = p_request_id and r.status = 'active')
     and not exists (
       select 1 from public.quotes q
        where q.request_id = p_request_id and q.status in ('sent', 'viewed', 'countered', 'accepted')
     );
$$;
revoke all on function public.request_open_without_quote(uuid) from public, anon, authenticated;
grant execute on function public.request_open_without_quote(uuid) to service_role;

create or replace function public.request_run_escalate(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.requests;
  v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  select * into v_r from public.requests where id = p_request_id;
  if not found then
    return jsonb_build_object('ok', true, 'ran', false, 'reason', 'no_request');
  end if;
  if not public.request_open_without_quote(p_request_id) then
    return jsonb_build_object('ok', true, 'ran', false, 'reason', 'not_needed');
  end if;
  insert into public.admin_notifications (type, severity, title, body, entity_type, entity_id, deep_link, dedupe_key, audience)
  values (
    'system', 'warn', 'Request with no quote',
    left('Request ' || p_request_id::text || ' (' || v_r.category_slug || ', ' || v_r.area_slug || ') has no quote after 6 hours.', 180),
    'request', p_request_id::text, '/admin/requests/', 'request-escalate:' || p_request_id::text, 'all'
  )
  on conflict (dedupe_key) do nothing
  returning id into v_id;
  return jsonb_build_object('ok', true, 'ran', v_id is not null, 'reason', case when v_id is null then 'already_raised' else 'raised' end);
end;
$$;
revoke all on function public.request_run_escalate(uuid) from public, anon, authenticated;
grant execute on function public.request_run_escalate(uuid) to service_role;

create or replace function public.request_run_nudge(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.requests;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  select * into v_r from public.requests where id = p_request_id;
  if not found then
    return jsonb_build_object('ok', true, 'ran', false, 'reason', 'no_request');
  end if;
  if not public.request_open_without_quote(p_request_id) then
    return jsonb_build_object('ok', true, 'ran', false, 'reason', 'not_needed');
  end if;
  if exists (
    select 1 from public.notifications n
     where n.user_id = v_r.buyer_user_id::text
       and n.data->>'milestone' = 'no_quotes_yet' and n.data->>'request_id' = p_request_id::text
  ) then
    return jsonb_build_object('ok', true, 'ran', false, 'reason', 'already_sent');
  end if;
  -- In-app only: a notifications row, and no delivery row, so no WhatsApp, push or email follows.
  insert into public.notifications (user_id, event_type, title, body, url, data)
  values (
    v_r.buyer_user_id::text, 'reminder', 'No quotes yet',
    'No quotes yet. You can edit your request or widen the area.',
    '/app/request/' || p_request_id::text,
    jsonb_build_object('request_id', p_request_id, 'milestone', 'no_quotes_yet')
  );
  return jsonb_build_object('ok', true, 'ran', true, 'reason', 'sent');
end;
$$;
revoke all on function public.request_run_nudge(uuid) from public, anon, authenticated;
grant execute on function public.request_run_nudge(uuid) to service_role;
