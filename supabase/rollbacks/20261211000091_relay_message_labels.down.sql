drop trigger if exists whatsapp_outbox_relay_label on public.whatsapp_outbox;
drop function if exists public.whatsapp_relay_label_shape();

drop function if exists public.vendor_ask_question(uuid, uuid, text);
alter function public.vendor_ask_question_pre91(uuid, uuid, text) rename to vendor_ask_question;
revoke all on function public.vendor_ask_question(uuid, uuid, text) from public, anon;
grant execute on function public.vendor_ask_question(uuid, uuid, text) to authenticated, service_role;

drop function if exists public.service_relay_ask_message(uuid, uuid, text, text, text);
alter function public.service_relay_ask_message_pre91(uuid, uuid, text, text, text) rename to service_relay_ask_message;
revoke all on function public.service_relay_ask_message(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.service_relay_ask_message(uuid, uuid, text, text, text) to service_role;
