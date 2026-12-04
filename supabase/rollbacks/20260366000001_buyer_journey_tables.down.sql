-- Rollback for 20260366000001_buyer_journey_tables.sql

drop function if exists public.buyer_list_requests();
drop function if exists public.buyer_confirm_job_done(uuid);
drop function if exists public.buyer_accept_offer(uuid);
drop function if exists public.buyer_cancel_request(uuid, text);
drop function if exists public.buyer_create_request(text, text, jsonb, integer, integer);

drop table if exists public.support_tickets;
drop table if exists public.claims;
drop table if exists public.reviews;
drop table if exists public.payments;
drop table if exists public.saved_vendors;
