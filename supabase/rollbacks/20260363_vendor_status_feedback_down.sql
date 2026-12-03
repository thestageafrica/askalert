-- Down steps for 20260363000001_vendor_status_feedback.sql.
-- Run by hand. Queued status emails and their results are lost.
-- Notifications already written stay in public.notifications. Delete them by hand if you must:
--   delete from public.notifications where event_type = 'vendor_status';

do $outer$
begin
  perform cron.unschedule(jobid)
  from cron.job
  where jobname = 'askalert-vendor-status-email-every-minute';
exception
  when others then
    null;
end;
$outer$;

drop trigger if exists vendor_profiles_status_notify on public.vendor_profiles;
drop function if exists public.vendor_status_notify();
drop function if exists public.invoke_vendor_status_email_cron();
drop function if exists public.finish_vendor_status_email(uuid, text, text, integer);
drop function if exists public.claim_vendor_status_emails(integer);
drop function if exists public.set_notification_setting(text, jsonb);
drop function if exists public.vendor_step_for_item(text);
drop table if exists public.vendor_status_emails;
delete from public.app_settings where key = 'notifications.vendor_status_email';

-- Notifications go back to the Prompt 17 rules: the demo user only.
drop policy if exists notifications_auth_select_own on public.notifications;
drop policy if exists notifications_auth_update_own on public.notifications;
revoke update (read_at) on table public.notifications from authenticated;
grant insert, update, delete on table public.notifications to authenticated;
alter table public.notifications drop column if exists data;
