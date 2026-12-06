-- Prompt 104 rollback (best-effort; later prompts may redefine shared functions).
drop function if exists public.service_auto_complete_bookings();
drop function if exists public.buyer_submit_review(uuid, integer, text, uuid);
drop function if exists public.buyer_open_warranty_claim(uuid, text, uuid);
drop function if exists public.buyer_request_booking_change(uuid, text, integer);
drop function if exists public.vendor_resolve_booking_change(uuid, text, text);
drop function if exists public.buyer_get_inspection_booking(uuid);
drop function if exists public.buyer_get_inspection_for_quote(uuid);
drop function if exists public.inspection_apply_event(uuid, text, text, jsonb);
drop function if exists public.buyer_initiate_inspection_payment(uuid, text);
drop function if exists public.buyer_initiate_inspection_job_payment(uuid, text);
drop function if exists public.vendor_schedule_booking(uuid, timestamptz, text);
drop function if exists public.vendor_start_booking(uuid);
drop function if exists public.buyer_confirm_job_done(uuid);
drop function if exists public.vendor_mark_booking_completed(uuid);
drop function if exists public.money_inspection_fee_split(integer, numeric, integer);
drop function if exists public.generate_check_in_code(text);
drop function if exists public.request_advance_lifecycle(uuid, public.request_lifecycle);
drop function if exists public.notify_vendor_booking_event(uuid, text, text, text, text, jsonb);
drop table if exists public.booking_change_requests;
drop table if exists public.vendor_slot_holds;
-- Column drops omitted to avoid data loss on shared bookings / inspection_bookings.
