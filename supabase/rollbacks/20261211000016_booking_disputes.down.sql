drop function if exists public.admin_list_booking_disputes(text);
drop function if exists public.admin_resolve_booking_dispute(uuid, text, integer, text);
drop function if exists public.booking_dispute(uuid, integer, text);
alter function public.booking_dispute_base(uuid, integer, text) rename to booking_dispute;
revoke all on function public.booking_dispute(uuid, integer, text) from public, anon;
grant execute on function public.booking_dispute(uuid, integer, text) to authenticated;
delete from public.notification_templates where event_key = 'booking_dispute_resolved';
drop index if exists public.claims_one_open_booking_dispute_uidx;
alter table public.claims
  drop column if exists opened_by_role, drop column if exists stage_before, drop column if exists decision,
  drop column if exists decision_amount_minor, drop column if exists decision_note,
  drop column if exists decided_by, drop column if exists decided_at;
