-- WhatsApp chat stays a paid entitlement. One exception: a vendor's message may reach a buyer without it while their
-- 24-hour service window is open (a free-form service message, no template). The row is marked serviceWindowOnly: the
-- send worker does not meter it and never turns it into a template. Outside the window nothing is queued for WhatsApp,
-- and the message is delivered in the app and by push, as before. No plan setting changes.
-- Down: supabase/rollbacks/20261211000087_free_buyer_service_window.down.sql

create or replace function public.buyer_has_whatsapp_chat(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub public.subscriptions;
begin
  v_sub := public.ensure_plan_assignment(p_user_id, 'buyer');
  return coalesce((public.plan_limits_for_subscription(v_sub)->>'whatsappEnabled')::boolean, false);
end;
$$;
revoke all on function public.buyer_has_whatsapp_chat(uuid) from public, anon, authenticated;

do $$
declare
  v_src text := pg_get_functiondef('public.conversation_notify_relay_pre41(uuid,uuid,text,text,boolean)'::regprocedure);
  v_new text;
begin
  v_new := replace(v_src, 'v_window_open boolean := false;',
    'v_window_open boolean := false;' || E'\n  v_window_only boolean := false;');
  v_new := regexp_replace(v_new, 'if v_recipient_user is not null then(\s+)perform public\.consume_entitlement_or_raise\(',
    'v_window_only := p_sender_role = ''vendor'' and v_recipient_user is not null' || E'\n'
    || '          and not public.buyer_has_whatsapp_chat(v_recipient_user);' || E'\n'
    || '        if v_recipient_user is not null and not v_window_only then\1perform public.consume_entitlement_or_raise(');
  v_new := regexp_replace(v_new, '''requestId'', v_request_id(\s+)\),(\s+)''queued''',
    '''requestId'', v_request_id\1) || case when v_window_only then ''{"serviceWindowOnly": true}''::jsonb else ''{}''::jsonb end,\2''queued''');
  if v_new !~ 'v_window_only boolean' or v_new !~ 'and not v_window_only then' or v_new !~ 'serviceWindowOnly' then
    raise exception 'conversation_notify_relay_pre41 is not as expected';
  end if;
  execute v_new;
end;
$$;
