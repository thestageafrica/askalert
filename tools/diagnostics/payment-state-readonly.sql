-- READ-ONLY. Run in the Supabase SQL editor on production. Nothing here changes data.
-- It selects status, provider status and error-code columns and counts only: no payloads, no names,
-- no phone numbers, no emails. Put the payment id from the return URL (?payment=...) in the first line.

with p as (select 'PUT-THE-PAYMENT-ID-HERE'::uuid as id)

-- 1. The payment row.
select 'payment' as part, pay.purpose, pay.status, pay.provider, pay.mode,
       left(pay.tx_ref, 6) as tx_ref_prefix, pay.amount_minor, pay.currency,
       pay.failed_reason as error_code,
       (pay.pay_number is null) as old_route_no_invoice,
       pay.created_at, pay.paid_at, pay.verified_at,
       (pay.provider_ref is not null) as has_provider_ref
  from public.payments pay, p where pay.id = p.id;

-- 2. Checkout attempts for it (new-route payments have them; old-route payments have none).
select 'attempt' as part, a.status, left(a.tx_ref, 6) as tx_ref_prefix, a.created_at, (a.flw_tx_id is not null) as has_flw_id
  from public.payment_attempts a, p where a.payment_id = p.id order by a.created_at;

-- 3. What the server did with provider answers (webhook, reconcile): status and error code only.
select 'event' as part, e.event_type, e.status, e.error as error_code, e.created_at, e.applied_at
  from public.payment_events e, p where e.payment_id = p.id order by e.created_at;

-- 4. The booking it should have moved.
select 'booking' as part, b.status::text as status, b.current_stage, b.updated_at
  from public.bookings b join public.payments pay on pay.booking_id = b.id, p where pay.id = p.id;

-- 5. Did any Flutterwave webhook reach us at all in the last 2 days, and is anything stuck in the queue?
select 'webhooks_2d' as part, count(*) as received, max(received_at) as latest
  from public.webhook_events where source = 'flutterwave' and received_at > now() - interval '2 days';
select 'dead_letters' as part, count(*) as total from public.job_dead_letters;
