-- =============================================================================
-- The arrival code is for the buyer only. The inspection_bookings row carries it
-- (check_in_code), and the old policy let the vendor read and update the whole row directly.
-- Vendors now reach their bookings only through the vendor_* functions (security definer),
-- which never return the code. Buyers and admins are unchanged.
-- Down: supabase/rollbacks/20261211000012_inspection_bookings_no_vendor_read.down.sql
-- =============================================================================

drop policy if exists inspection_bookings_participant_read on public.inspection_bookings;
create policy inspection_bookings_participant_read on public.inspection_bookings
  for select to authenticated
  using (buyer_user_id = auth.uid() or public.is_admin());

drop policy if exists inspection_bookings_participant_update on public.inspection_bookings;
create policy inspection_bookings_participant_update on public.inspection_bookings
  for update to authenticated
  using (buyer_user_id = auth.uid() or public.is_admin())
  with check (buyer_user_id = auth.uid() or public.is_admin());
