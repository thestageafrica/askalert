-- Rollback of migration 270. Run after 271. Settings and recorded fee columns stay; no new fee is added.
drop trigger if exists payments_processing_snapshot on public.payments;
drop function if exists public.admin_update_rate_settings(jsonb, timestamptz, text);
alter function public.admin_update_rate_settings_pre270(jsonb, timestamptz, text) rename to admin_update_rate_settings;
revoke all on function public.admin_update_rate_settings(jsonb, timestamptz, text) from public, anon;
grant execute on function public.admin_update_rate_settings(jsonb, timestamptz, text) to authenticated, service_role;
drop function if exists public.split_payment(integer, text, jsonb, integer, integer);
alter function public.split_payment_pre270(integer, text, jsonb, integer, integer) rename to split_payment;
revoke all on function public.split_payment(integer, text, jsonb, integer, integer) from public, anon, authenticated;
grant execute on function public.split_payment(integer, text, jsonb, integer, integer) to service_role;
drop function if exists public.payments_take_processing_snapshot();
drop function if exists public.admin_preview_payment(integer, text, integer);
drop function if exists public.prepare_payment_charge(uuid, text);
drop function if exists public.get_payment_processing(uuid);
drop function if exists public.processing_snapshot_for(public.rate_settings, text);
drop function if exists public.processing_line(jsonb, integer, text);
drop function if exists public.processing_gross_minor(bigint, integer, integer, integer);
