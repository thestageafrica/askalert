-- READ-ONLY. See README.md in this folder.
-- 3. What the server did with provider answers (webhook, reconcile): status and error code only.
with p as (select 'PUT-THE-PAYMENT-ID-HERE'::uuid as id)
select 'event' as part, e.event_type, e.status, e.error as error_code, e.created_at, e.applied_at,
       case when e.provider_event_id like 'flutterwave:charge.completed:%' then 'reconcile-payment or verify-payment'
            when e.provider_event_id like pay.tx_ref || ':%'              then 'webhook job (process-jobs)'
            else 'other (sandbox button, admin, or an older id format)' end as recorded_source
  from public.payment_events e join public.payments pay on pay.id = e.payment_id, p
 where e.payment_id = p.id order by e.created_at;
