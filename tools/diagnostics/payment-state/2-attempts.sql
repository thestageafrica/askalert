-- READ-ONLY. See README.md in this folder.
-- 2. Checkout attempts for it (new-route payments have them; old-route payments have none).
with p as (select 'PUT-THE-PAYMENT-ID-HERE'::uuid as id)
select 'attempt' as part, a.status, left(a.tx_ref, 6) as tx_ref_prefix, a.created_at, (a.flw_tx_id is not null) as has_flw_id
  from public.payment_attempts a, p where a.payment_id = p.id order by a.created_at;
