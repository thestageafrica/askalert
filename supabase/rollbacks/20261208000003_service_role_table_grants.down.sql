-- Rollback: revoke the grants added by 20261208000003.
-- WARNING: revoking these will break all edge functions that access these tables
-- with the service-role key. Only run this if you are replacing with a more
-- specific grant.
revoke select, insert, update on public.payments from service_role;
revoke select, insert, update on public.notifications from service_role;
revoke select, insert, update, delete on public.push_subscriptions from service_role;
revoke select, insert, update on public.vendor_documents from service_role;
