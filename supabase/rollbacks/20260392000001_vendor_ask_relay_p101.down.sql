-- Rollback Prompt 101 vendor ask relay.

drop function if exists public.conversation_route_vendor_inbound(uuid, text, jsonb);
drop function if exists public.service_relay_ask_message(uuid, uuid, text, text, text);
drop function if exists public.vendor_ask_question(uuid, uuid, text);
drop function if exists public.conversation_notify_relay(uuid, uuid, text, text, boolean);
drop function if exists public.conversation_report_abuse(uuid, text, uuid);
drop function if exists public.conversation_relay_rate_ok(uuid);
drop function if exists public.whatsapp_pending_clear(uuid);
drop function if exists public.whatsapp_pending_get(uuid);
drop function if exists public.whatsapp_pending_set(uuid, text, jsonb, integer);

drop table if exists public.conversation_abuse_reports;
drop table if exists public.whatsapp_pending_actions;

-- conversation_send / conversation_list_for_me / request_enqueue_vendor_lead_whatsapp
-- stay at Prompt 101 definitions until an operator re-applies P97/P88/P99 sources.
-- Prefer forward-fix; full restore is: re-run 20260389000003 + 20260388000001 + 20260390000001.
