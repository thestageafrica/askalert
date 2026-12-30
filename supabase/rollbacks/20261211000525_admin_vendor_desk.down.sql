-- Down for 20261211000525_admin_vendor_desk.sql. The staff notes go: copy public.vendor_notes first if they matter.
drop function if exists public.admin_add_vendor_note(uuid, text);
drop function if exists public.admin_vendor_notes(uuid);
drop function if exists public.admin_vendor_records(uuid, text, integer, integer);
drop function if exists public.admin_vendor_summary(uuid);
drop function if exists public.admin_vendor_desk(jsonb);
drop function if exists public.admin_vendor_line(public.vendor_profiles, boolean);
drop function if exists public.vendor_documents_state(uuid);
drop table if exists public.vendor_notes;
drop index if exists public.bookings_vendor_profile_idx;
notify pgrst, 'reload schema';
