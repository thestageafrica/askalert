-- Rollback of 20261211000115_quiet_hours_channel_switches.sql
-- Quiet hours go back to always on for every channel (the settings rows are removed, so the senders default to holding).
drop function if exists public.notification_person_quiet_hours(uuid);
drop function if exists public.set_quiet_hours_switch(text, boolean);
delete from public.app_settings where key in ('quiet_hours_whatsapp', 'quiet_hours_push', 'quiet_hours_email');
