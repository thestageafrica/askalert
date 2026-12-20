-- READ-ONLY. See README.md in this folder.
-- 1. The payment row.
with p as (select 'PUT-THE-PAYMENT-ID-HERE'::uuid as id)
select 'payment' as part, pay.purpose, pay.status, pay.provider, pay.mode,
       left(pay.tx_ref, 6) as tx_ref_prefix, pay.amount_minor, pay.currency,
       pay.failed_reason as error_code,
       (pay.pay_number is null) as old_route_no_invoice,
       pay.created_at, pay.paid_at, pay.verified_at,
       (pay.provider_ref is not null) as has_provider_ref
  from public.payments pay, p where pay.id = p.id;
