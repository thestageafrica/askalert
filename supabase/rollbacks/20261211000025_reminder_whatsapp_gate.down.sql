drop function if exists public.admin_set_reminder_wa_policy(boolean, integer, text);
drop function if exists public.booking_wa_claim(integer, integer);
alter function public.booking_wa_claim_base(integer, integer) rename to booking_wa_claim;
drop function if exists public.reminder_wa_decide(uuid, text, uuid, uuid);
delete from public.notification_templates where event_key in ('visit_reminder_fallback', 'wa_allowance_soft', 'wa_allowance_hard');
drop table if exists public.reminder_wa_decisions;
alter table public.booking_policy_settings
  drop column if exists reminder_wa_free_enabled,
  drop column if exists reminder_wa_free_per_month,
  drop column if exists reminder_wa_cost_minor;
