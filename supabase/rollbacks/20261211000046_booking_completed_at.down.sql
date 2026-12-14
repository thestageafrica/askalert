-- Removes the trigger. Completion dates already written are kept: they are correct.
drop trigger if exists bookings_stamp_completed_at on public.bookings;
drop function if exists public.bookings_stamp_completed_at();
