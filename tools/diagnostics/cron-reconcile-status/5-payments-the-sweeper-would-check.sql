-- READ-ONLY. Payments the sweeper would look at right now: waiting for money, 3 minutes to 24 hours old. Ids and status only.
select p.id as payment_id, p.purpose, p.status, p.amount_minor, p.created_at
  from public.payments p
 where p.status in ('pending', 'pending_payment', 'processing')
   and p.created_at <= now() - interval '3 minutes'
   and p.created_at >  now() - interval '24 hours'
 order by p.created_at;
