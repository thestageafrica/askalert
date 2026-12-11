drop index if exists public.payouts_payment_id_uidx;
delete from public.notification_templates where event_key = 'payment.confirmed';
