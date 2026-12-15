-- Rollback for 20261211000053_payout_paused_notices.sql
drop trigger if exists payouts_notify_paused on public.payouts;
drop function if exists public.payouts_notify_paused();
delete from public.notification_templates where event_key in ('payout.held', 'payout.held.buyer');
