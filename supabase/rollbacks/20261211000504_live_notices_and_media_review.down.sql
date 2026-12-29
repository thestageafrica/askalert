-- Undo 504. Notices already sent stay.
drop trigger if exists work_photo_decided on public.vendor_portfolio;
drop trigger if exists media_waiting_portfolio on public.vendor_portfolio;
drop trigger if exists media_waiting_request on public.message_media;
drop trigger if exists media_waiting_chat on public.chat_attachments;
drop function if exists public.tell_vendor_photo_decided();
drop function if exists public.tell_staff_media_waiting();
drop function if exists public.media_ten_minutes();
delete from public.notification_templates where event_key in ('work_photo.approved', 'work_photo.refused', 'work_photo.removed');
drop policy if exists second_step_required on public.notifications;
do $$
begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime drop table public.notifications;
  end if;
end;
$$;

notify pgrst, 'reload schema';
