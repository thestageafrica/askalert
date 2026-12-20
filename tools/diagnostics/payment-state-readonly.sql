-- READ-ONLY. Run in the Supabase SQL editor on production. Nothing here changes data.
-- It selects status, provider status, error-code and shape columns and counts only: no payloads, no
-- names, no phone numbers, no emails. Parts 1-4 are for one payment: put its id (from the return URL,
-- ?payment=...) in the first line of each of those four statements. Parts 5-7 need no edit.
--
-- WHAT THE WEBHOOK ENDPOINT EXPECTS (compare with Flutterwave dashboard > Settings > Webhooks, TEST mode):
--   URL      the Cloudflare Worker "askalert-edge-webhooks", path /flutterwave, POST only:
--            https://<worker host>/flutterwave   (Worker name and routes: apps/edge-webhooks/wrangler.toml)
--   Header   verif-hash: <exact secret hash>. The Worker compares it, exactly, with its secret FLW_SECRET_HASH.
--            In the dashboard this is the "Secret hash" field next to the URL. A different value, or a
--            missing header, makes the Worker answer 401 and nothing is forwarded.
--   Events   only charge.completed, transfer.* and refund.* are forwarded; everything else is dropped as noise.
--   Then     the Worker forwards to the ingest-webhook function (secret SUPABASE_FUNCTION_URL) with the header
--            x-askalert-webhook-secret = WEBHOOK_SHARED_SECRET. The Worker answers Flutterwave 200 even when
--            that forward fails (its body says upstreamOk:false), so Flutterwave's own webhook log shows
--            "delivered" in that case and never retries. Part 6 shows whether anything arrived.
--   Live and test are separate in the dashboard: the test-mode webhook needs its own URL and secret hash set.

-- 1. The payment row.
with p as (select 'PUT-THE-PAYMENT-ID-HERE'::uuid as id)
select 'payment' as part, pay.purpose, pay.status, pay.provider, pay.mode,
       left(pay.tx_ref, 6) as tx_ref_prefix, pay.amount_minor, pay.currency,
       pay.failed_reason as error_code,
       (pay.pay_number is null) as old_route_no_invoice,
       pay.created_at, pay.paid_at, pay.verified_at,
       (pay.provider_ref is not null) as has_provider_ref
  from public.payments pay, p where pay.id = p.id;

-- 2. Checkout attempts for it (new-route payments have them; old-route payments have none).
with p as (select 'PUT-THE-PAYMENT-ID-HERE'::uuid as id)
select 'attempt' as part, a.status, left(a.tx_ref, 6) as tx_ref_prefix, a.created_at, (a.flw_tx_id is not null) as has_flw_id
  from public.payment_attempts a, p where a.payment_id = p.id order by a.created_at;

-- 3. What the server did with provider answers (webhook, reconcile): status and error code only.
with p as (select 'PUT-THE-PAYMENT-ID-HERE'::uuid as id)
select 'event' as part, e.event_type, e.status, e.error as error_code, e.created_at, e.applied_at,
       case when e.provider_event_id like 'flutterwave:charge.completed:%' then 'reconcile-payment or verify-payment'
            when e.provider_event_id like pay.tx_ref || ':%'              then 'webhook job (process-jobs)'
            else 'other (sandbox button, admin, or an older id format)' end as recorded_source
  from public.payment_events e join public.payments pay on pay.id = e.payment_id, p
 where e.payment_id = p.id order by e.created_at;

-- 4. The booking it should have moved.
with p as (select 'PUT-THE-PAYMENT-ID-HERE'::uuid as id)
select 'booking' as part, b.status::text as status, b.current_stage, b.updated_at
  from public.bookings b join public.payments pay on pay.booking_id = b.id, p where pay.id = p.id;

-- 5. Queue health: anything stuck, anything dead-lettered.
select 'dead_letters' as part, count(*) as total from public.job_dead_letters;
select 'queued_flutterwave_jobs' as part, count(*) as waiting, max(read_ct) as most_deliveries
  from pgmq.q_askalert_jobs where message->>'source' = 'flutterwave';

-- 6. The last 15 payments that reached paid, any purpose: how each was confirmed, and whether a
--    Flutterwave webhook ever reached us for it.
--
--    How the data answers:
--    * webhook_arrived     a webhook_events row 'flutterwave:charge.completed:<Flutterwave transaction id>' exists.
--                          It is written by ingest-webhook the moment a webhook gets past the Worker, so it proves
--                          the Worker and the shared secret work. It needs payments.flw_tx_id; older payments do
--                          not have it (column added in migration 61), and then this says "unknown (no id stored)".
--    * job_outcome         acknowledged jobs are DELETED from the queue, so a finished job leaves no row of its own.
--                          What the data can say: still waiting in the queue (with its delivery count), dead-lettered
--                          (with the error code), or neither. "Neither" together with recorded_source =
--                          'webhook job' means it ran and applied.
--    * recorded_source     taken from the first payment_events row for the payment, by the shape of its event id:
--                          the webhook job writes '<tx_ref>:<provider ref>'; reconcile-payment and verify-payment both
--                          write 'flutterwave:charge.completed:<id>', so those two cannot be told apart. If the
--                          payment was confirmed by the sandbox button, an admin, or before event ids were recorded,
--                          it says 'other'. If a payment has no event row at all, the source was not recorded.
--    * both_ran            true when later events also exist (a second confirmer arrived after the first).
with last_paid as (
  select id, purpose, tx_ref, flw_tx_id, paid_at, (pay_number is null) as old_route_no_invoice
    from public.payments where status = 'paid' order by paid_at desc nulls last limit 15
)
select 'last_paid' as part,
       lp.paid_at, lp.purpose, left(lp.tx_ref, 6) as tx_ref_prefix, lp.old_route_no_invoice,
       case when lp.flw_tx_id is null then 'unknown (no id stored)'
            when exists (select 1 from public.webhook_events w
                          where w.source = 'flutterwave'
                            and w.id = 'flutterwave:charge.completed:' || lp.flw_tx_id::text) then 'yes' else 'no' end as webhook_arrived,
       case when exists (select 1 from pgmq.q_askalert_jobs q
                          where q.message->>'source' = 'flutterwave'
                            and q.message->'payload'->'data'->>'tx_ref' = lp.tx_ref) then 'still waiting in queue'
            else coalesce((select 'dead-lettered: ' || d.error_code from public.job_dead_letters d
                            where d.payload->'payload'->'data'->>'tx_ref' = lp.tx_ref limit 1),
                          'not queued or already finished') end as job_outcome,
       coalesce(
         (select case when e.provider_event_id like 'flutterwave:charge.completed:%' then 'reconcile-payment or verify-payment'
                      when e.provider_event_id like lp.tx_ref || ':%'              then 'webhook job (process-jobs)'
                      else 'other (sandbox button, admin, or an older id format)' end
            from public.payment_events e where e.payment_id = lp.id order by e.created_at limit 1),
         'not recorded (no event row)') as recorded_source,
       (select count(*) > 1 from public.payment_events e where e.payment_id = lp.id) as both_ran
  from last_paid lp order by lp.paid_at desc nulls last;

-- 7. Did any Flutterwave webhook reach us at all in the last 2 days?
--    0 here while payments were made = the webhook URL or secret hash in the dashboard (test mode) is wrong,
--    or the Worker secrets (FLW_SECRET_HASH, WEBHOOK_SHARED_SECRET, SUPABASE_FUNCTION_URL) do not match.
select 'webhooks_2d' as part, count(*) as received, max(received_at) as latest
  from public.webhook_events where source = 'flutterwave' and received_at > now() - interval '2 days';
