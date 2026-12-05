-- Rollback Prompt 83 vendor quotes.

drop function if exists public.quote_expire_due();
drop function if exists public.vendor_dashboard_stats();
drop function if exists public.vendor_list_bookings();
drop function if exists public.vendor_get_lead(uuid);
drop function if exists public.vendor_list_leads();
drop function if exists public.buyer_accept_quote(uuid);
drop function if exists public.vendor_revise_quote(uuid, integer, jsonb, text, text);
drop function if exists public.vendor_withdraw_quote(uuid);
drop function if exists public.vendor_decline_lead(uuid, text);
drop function if exists public.vendor_send_quote(uuid, text, integer, jsonb, text, uuid, integer, text);
drop function if exists public.vendor_send_quote_internal(uuid, text, integer, jsonb, text, uuid, integer, text, uuid);
drop function if exists public.vendor_touch_outreach_metrics(uuid, text);
drop function if exists public.request_count_open_quotes(uuid);

drop table if exists public.quote_revisions;
drop table if exists public.quotes;

alter table public.vendor_profiles drop column if exists outreach_metrics;

-- Restore P82 request_deliver_match_lead and P81 buyer_get_request / request_cancel / request_edit
-- by re-applying prior migrations if a full rollback is required.