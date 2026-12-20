-- READ-ONLY. See README.md in this folder.
-- 4. The booking it should have moved.
with p as (select 'PUT-THE-PAYMENT-ID-HERE'::uuid as id)
select 'booking' as part, b.status::text as status, b.current_stage, b.updated_at
  from public.bookings b join public.payments pay on pay.booking_id = b.id, p where pay.id = p.id;
