-- Rollback Prompt 89 watchdogs.

drop function if exists public.admin_loop_health();
drop function if exists public.admin_loop_funnel(timestamptz, timestamptz);
drop function if exists public.admin_run_watchdogs();
drop function if exists public.watchdog_weekly_summary();
drop function if exists public.watchdog_run_detectors();
drop function if exists public.watchdog_audit(text, text, text, text, jsonb);

drop table if exists public.watchdog_runs;
drop table if exists public.watchdog_settings;

-- Restore prior notification types (P57).
alter table public.admin_notifications drop constraint if exists admin_notifications_type_check;
alter table public.admin_notifications
  add constraint admin_notifications_type_check check (type in (
    'human_requested', 'new_thread', 'inbound_waiting', 'assigned_to_you',
    'sla_warning', 'sla_breach', 'handback', 'dead_letter_alert',
    'template_failed', 'token_or_quality_alert', 'system', 'morning_digest'
  ));
