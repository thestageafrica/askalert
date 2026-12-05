-- Rollback Prompt 82 matching and outreach.

drop function if exists public.admin_request_outreach_timeline(uuid);
drop function if exists public.request_widen_search(uuid, text);
drop function if exists public.request_run_second_wave(uuid);
drop function if exists public.request_outreach_wave(uuid, integer);
drop function if exists public.request_deliver_match_lead(uuid);
drop function if exists public.request_sanitize_lead_payload(jsonb);
drop function if exists public.request_run_matching(uuid);
drop function if exists public.request_log_unmet_demand(uuid, integer, integer);
drop function if exists public.request_compute_instant_quote(uuid, text, integer);
drop function if exists public.vendor_covers_request_area(text[], text);
drop function if exists public.geo_covers_location_slug(text, text);
drop function if exists public.request_outreach_settings();

drop table if exists public.lead_delivery_attempts;
drop table if exists public.request_matches;

alter table public.vendor_profiles drop column if exists instant_quote_opt_in;
alter table public.unmet_demand drop column if exists type_slug;
alter table public.unmet_demand drop column if exists service_slug;

-- identity_id was made nullable; leave it nullable (safe) or restore NOT NULL only if no nulls.
-- Restoring NOT NULL can fail if null leads exist; skip.

delete from public.app_settings where key = 'request.outreach';

-- Restore prior request_schedule_timers / request_run_timers / admin_* from Prompt 81 by re-applying
-- 20260373000001 and 20260364000001 function bodies if a full rollback is required.
-- This down file drops P82 objects only.
