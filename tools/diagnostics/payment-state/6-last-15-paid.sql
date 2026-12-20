-- READ-ONLY. See README.md in this folder.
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
