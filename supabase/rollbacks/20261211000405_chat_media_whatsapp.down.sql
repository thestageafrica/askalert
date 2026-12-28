-- Down for 20261211000405_chat_media_whatsapp.sql
do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    ('public.whatsapp_pending_set(uuid,text,jsonb,integer)', $x$'vendor_quote_input', 'relay_chat_pick', 'voice_heard') then$x$,
      $x$'vendor_quote_input', 'relay_chat_pick') then$x$),
    ('public.whatsapp_relay_inbound(uuid,text,text,uuid)', $x$  if coalesce(current_setting('askalert.route_only', true), '') = 'on' then
    return jsonb_build_object('status', 'target', 'role', v_role, 'is_vendor', v_is_vendor, 'conversation_id', v_conv);
  end if;
  -- A reply typed on WhatsApp is inside$x$,
      $x$  -- A reply typed on WhatsApp is inside$x$)
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(c.was in v_def) = 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, c.was, c.becomes);
  end loop;
end $do$;

delete from public.whatsapp_templates where name = 'askalert_chat_media' and status = 'draft';
delete from public.whatsapp_pending_actions where kind = 'voice_heard';
alter table public.whatsapp_pending_actions drop constraint if exists whatsapp_pending_actions_kind_check;
alter table public.whatsapp_pending_actions add constraint whatsapp_pending_actions_kind_check
  check (kind in ('vendor_ask_prompt', 'vendor_lead_pick', 'buyer_ask_prompt', 'assist_edit_prompt', 'booking_input', 'bank_input', 'relay_reply', 'vendor_quote_input', 'relay_chat_pick'));
drop function if exists public.whatsapp_media_store(uuid, uuid, text, text, uuid, text, text, text, integer);
drop function if exists public.whatsapp_media_check(uuid, text, text, text, uuid);

notify pgrst, 'reload schema';
