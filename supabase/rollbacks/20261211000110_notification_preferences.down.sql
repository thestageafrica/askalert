-- Down for 20261211000110_notification_preferences: puts back the lead enqueue and drops the preference objects.
drop function if exists public.request_enqueue_vendor_lead_whatsapp(uuid, uuid, text, text, text, text, integer);
alter function public.request_enqueue_vendor_lead_whatsapp_pre110(uuid, uuid, text, text, text, text, integer)
  rename to request_enqueue_vendor_lead_whatsapp;
grant execute on function public.request_enqueue_vendor_lead_whatsapp(uuid, uuid, text, text, text, text, integer) to service_role;
drop function if exists public.notification_send_test(text);
drop function if exists public.set_notification_pref(text, text, text, boolean);
drop function if exists public.service_set_notification_pref(uuid, text, text, text, boolean);
drop function if exists public.get_notification_prefs(text);
drop function if exists public.record_notification_pref_skip(uuid, text, text, text, text);
drop function if exists public.notification_pref_check(uuid, text, text, text);
drop function if exists public.notification_group_for(text);
drop table if exists public.notification_pref_skips;
drop table if exists public.notification_channel_prefs;
