-- Service-role table grants audit (2026-12-08)
--
-- Root cause of initiate-payment payment_not_found: the payments table had RLS
-- enabled but no GRANT to service_role, so the service-role Supabase client
-- (used in edge functions) was silently blocked.
--
-- Fix: grant the minimum required privileges for each table that an edge
-- function accesses with the service-role key but that was missing a grant.
-- All other tables were confirmed to already have grants in earlier migrations.

-- payments: core table for all checkout flows — must be readable and writable
-- by the service role in initiate-payment, process-jobs, and ingest-webhook.
grant select, insert, update on public.payments to service_role;

-- notifications: written by agent-turn and process-jobs via notify_admins RPC,
-- read by send-push. Missing grant caused silent failures on notification writes.
grant select, insert, update on public.notifications to service_role;

-- push_subscriptions: read by send-push to look up VAPID push targets.
grant select, insert, update, delete on public.push_subscriptions to service_role;

-- vendor_documents: read and updated by vendor-identity-check during KYC flow.
grant select, insert, update on public.vendor_documents to service_role;
