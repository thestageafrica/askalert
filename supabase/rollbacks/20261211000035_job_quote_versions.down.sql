drop function if exists public.get_payment_invoice(uuid);
alter function public.get_payment_invoice_pre35(uuid) rename to get_payment_invoice;
grant execute on function public.get_payment_invoice(uuid) to authenticated;
drop function if exists public.get_booking_plan(uuid);
alter function public.get_booking_plan_pre35(uuid) rename to get_booking_plan;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;
drop trigger if exists booking_job_quote_settle on public.bookings;
drop function if exists public.booking_job_quote_settle();
drop function if exists public.booking_buyer_request_quote_changes(uuid, integer, text);
drop function if exists public.booking_vendor_send_job_quote(uuid, integer, jsonb, text);
drop function if exists public.booking_vendor_send_job_price(uuid, integer, integer, boolean, boolean, text);
alter function public.booking_vendor_send_job_price_v1(uuid, integer, integer, boolean, boolean, text)
  rename to booking_vendor_send_job_price;
grant execute on function public.booking_vendor_send_job_price(uuid, integer, integer, boolean, boolean, text) to authenticated;
drop function if exists public.booking_job_quote_record(uuid, jsonb, integer, text);
drop function if exists public.booking_job_quote_json(uuid);
drop table if exists public.booking_job_quotes;
drop function if exists public.booking_job_quote_guard();
