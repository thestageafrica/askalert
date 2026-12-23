-- Tables: no anonymous writes, no truncate from a browser, private settings, no direct writes to money rows, no self-verified phone.
-- Rollback: supabase/rollbacks/20261211000194_lockdown_table_access.down.sql

revoke insert, update, delete, truncate on all tables in schema public from anon;
revoke truncate on all tables in schema public from authenticated;

drop policy if exists notifications_anon_own on public.notifications;
drop policy if exists notification_preferences_anon_own on public.notification_preferences;
drop policy if exists push_subscriptions_anon_own on public.push_subscriptions;

drop policy if exists app_settings_public_read on public.app_settings;
drop policy if exists app_settings_admin_read on public.app_settings;
create policy app_settings_admin_read on public.app_settings for select to authenticated using (public.is_admin());
drop policy if exists db_size_snapshots_anon_read on public.db_size_snapshots;
drop policy if exists db_size_snapshots_admin_read on public.db_size_snapshots;
create policy db_size_snapshots_admin_read on public.db_size_snapshots for select to authenticated using (public.is_admin());

-- The apps change these only through functions, which check the caller.
revoke insert, update, delete on public.inspection_bookings, public.offers, public.requests, public.reviews from authenticated;

revoke insert, update on public.profiles from authenticated;
grant update (display_name, phone_e164, avatar_url, deletion_requested_at) on public.profiles to authenticated;

notify pgrst, 'reload schema';
