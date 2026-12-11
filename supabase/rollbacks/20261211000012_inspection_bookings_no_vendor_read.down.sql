-- Restores the vendor clause on the inspection_bookings read and update policies.
drop policy if exists inspection_bookings_participant_read on public.inspection_bookings;
create policy inspection_bookings_participant_read on public.inspection_bookings
  for select to authenticated
  using (
    buyer_user_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.vendor_profiles vendor
      where vendor.id = inspection_bookings.vendor_profile_id and vendor.user_id = auth.uid()
    )
  );

drop policy if exists inspection_bookings_participant_update on public.inspection_bookings;
create policy inspection_bookings_participant_update on public.inspection_bookings
  for update to authenticated
  using (
    buyer_user_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.vendor_profiles vendor
      where vendor.id = inspection_bookings.vendor_profile_id and vendor.user_id = auth.uid()
    )
  )
  with check (
    buyer_user_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.vendor_profiles vendor
      where vendor.id = inspection_bookings.vendor_profile_id and vendor.user_id = auth.uid()
    )
  );
