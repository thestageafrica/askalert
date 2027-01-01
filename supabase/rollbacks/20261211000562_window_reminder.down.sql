-- Undo 562: no reminder before the WhatsApp window closes. The counts are lost; "Don't remind me" choices stay.
do $$ begin perform cron.unschedule('askalert-window-reminder'); exception when others then null; end; $$;
drop function public.admin_save_window_reminders(integer[], text);
drop function public.admin_window_reminders();
drop function public.whatsapp_window_reminder_tap(uuid, text);
drop function public.whatsapp_window_remind();
drop function public.whatsapp_window_span(integer);
drop function public.whatsapp_window_reason(uuid, uuid);
drop table public.whatsapp_window_streaks, public.whatsapp_window_reminders;
delete from public.price_settings where key = 'window_reminder_max';
delete from public.app_settings where key = 'whatsapp_window_reminder';
delete from public.feature_switches where key = 'whatsapp_window_reminder_enabled';
notify pgrst, 'reload schema';
