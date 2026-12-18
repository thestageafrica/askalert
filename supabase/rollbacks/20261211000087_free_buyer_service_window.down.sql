-- Rollback of 87: a buyer without WhatsApp chat gets no relay on WhatsApp again.
do $$
declare
  v_src text := pg_get_functiondef('public.conversation_notify_relay_pre41(uuid,uuid,text,text,boolean)'::regprocedure);
begin
  v_src := regexp_replace(v_src, '\s*v_window_only boolean := false;', '');
  v_src := regexp_replace(v_src, 'v_window_only := p_sender_role[^;]*;\s*', '');
  v_src := replace(v_src, ' and not v_window_only', '');
  v_src := replace(v_src, ' || case when v_window_only then ''{"serviceWindowOnly": true}''::jsonb else ''{}''::jsonb end', '');
  execute v_src;
end;
$$;
drop function if exists public.buyer_has_whatsapp_chat(uuid);
