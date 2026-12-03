-- Down steps for 20260364000001_admin_request_management.sql.
-- This removes the admin request screens' database side. Requests, missions, offers, bookings and
-- inspections are not touched. Cancelled or closed requests stay cancelled or closed.
-- The unmet_demand rows written by "Close as unmet demand" stay. The request_events history is dropped,
-- but every action also wrote an audit_log row, and those stay.

drop function if exists public.admin_inspection_funnel(date, date);
drop function if exists public.admin_ops_summary(integer);
drop function if exists public.admin_close_request_unmet(uuid, text);
drop function if exists public.admin_reassign_inspection(uuid, uuid, text);
drop function if exists public.admin_cancel_request(uuid, text);
drop function if exists public.admin_message_request_buyer(uuid, text);
drop function if exists public.admin_add_request_vendor(uuid, uuid, text);
drop function if exists public.admin_resize_request_search(uuid, text, integer, text);
drop function if exists public.admin_nudge_request_vendors(uuid, text);
drop function if exists public.request_admin_reason(text, boolean);
drop function if exists public.request_admin_record(uuid, text, text, text, jsonb);
drop function if exists public.admin_get_request(uuid);
drop function if exists public.admin_list_requests(text, text, text, text, date, date, boolean, boolean, integer, text, text, text, integer, integer);
drop view if exists public.request_overview;
drop function if exists public.request_vendor_cap(uuid);
drop function if exists public.request_buyer_last4(public.requests);
drop function if exists public.inspection_state_rank(text);
drop function if exists public.redact_contact_json(jsonb);
drop function if exists public.redact_contact_text(text);
drop function if exists public.request_reference(uuid, text);
drop function if exists public.requests_leads_live();
drop table if exists public.request_events;
delete from public.app_settings where key = 'requests.leads_live';
