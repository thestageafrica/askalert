-- Notices reach an open screen at once, and everyone in the photo review path is told: staff when something waits, the vendor when it is decided.
-- Down: supabase/rollbacks/20261211000504_live_notices_and_media_review.down.sql

-- The app listens for its own rows only: the select policy on notifications already limits a person to their own.
-- Realtime does not go through the request check, so the table carries the second step as a policy, like the others in the publication (322).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
  drop policy if exists second_step_required on public.notifications;
  create policy second_step_required on public.notifications as restrictive for all to authenticated
    using (public.second_step_ok()) with check (public.second_step_ok());
end;
$$;

insert into public.notification_templates (event_key, title_tmpl, body_tmpl, deep_link, channels) values
  ('work_photo.approved', 'Work photos approved', 'We approved new work photos. Buyers can see them on your profile now.', '/vendor/profile/', '["in_app","push"]'),
  ('work_photo.refused', 'Work photo not approved', '{{why}} You can add another one on your profile.', '/vendor/profile/', '["in_app","push"]'),
  ('work_photo.removed', 'Work photo removed', 'Our team removed one of your work photos. Contact support if you think this is a mistake.', '/vendor/profile/', '["in_app","push"]')
on conflict (event_key) do nothing;

-- Several photos sent together make one notice, not one each: at most one every ten minutes for each kind.
create function public.media_ten_minutes()
returns text language sql stable set search_path = public as $$
  select floor(extract(epoch from clock_timestamp()) / 600)::bigint::text;
$$;
revoke all on function public.media_ten_minutes() from public, anon, authenticated;

create function public.tell_staff_media_waiting()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_new jsonb := to_jsonb(new); v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end; v_col text := case when tg_table_name = 'message_media' then 'check_status' else 'status' end;
  v_place text; v_link text := '/media-checks/';
begin
  if coalesce(v_new ->> v_col, '') not in ('review', 'not_scanned') then return new; end if;
  -- A chat photo is in the staff list only once its message is sent.
  if tg_table_name = 'chat_attachments' and v_new ->> 'message_id' is null then return new; end if;
  if v_old ->> v_col in ('review', 'not_scanned') and (tg_table_name <> 'chat_attachments' or v_old ->> 'message_id' is not null) then return new; end if;
  v_place := case tg_table_name when 'vendor_portfolio' then 'A vendor added a work photo.' when 'message_media' then 'A buyer added a photo to a request.' else 'A photo or voice note was sent in a chat.' end;
  begin
    perform public.notify_admins('system', 'A photo is waiting to be checked', v_place || ' Look for contact details before anyone else sees it.', tg_table_name, new.id::text, v_link,
      'media_waiting:' || tg_table_name || ':' || public.media_ten_minutes(), 'all', null);
  exception when others then perform public.ops_alert('tell_staff_media_waiting', sqlstate);
  end;
  return new;
end;
$$;
revoke all on function public.tell_staff_media_waiting() from public, anon, authenticated;
create trigger media_waiting_portfolio after insert or update of status on public.vendor_portfolio for each row execute function public.tell_staff_media_waiting();
create trigger media_waiting_request after insert or update of check_status on public.message_media for each row execute function public.tell_staff_media_waiting();
create trigger media_waiting_chat after insert or update of status, message_id on public.chat_attachments for each row execute function public.tell_staff_media_waiting();

create function public.tell_vendor_photo_decided()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.removed_by_staff and not old.removed_by_staff then
      perform public.notify(new.uploaded_by::text, 'vendor', 'work_photo.removed', '{}'::jsonb, '/vendor/profile/', 'work_photo.removed:' || new.id);
    elsif new.status = 'rejected' and old.status <> 'rejected' then
      perform public.notify(new.uploaded_by::text, 'vendor', 'work_photo.refused', jsonb_build_object('why', case new.reason
          when 'contact_details' then 'It shows contact or payment details.' when 'not_clear' then 'It was not clear enough.' when 'unsafe_file' then 'The file did not pass our safety check.'
          when 'too_large' then 'The file is too large.' else 'It does not follow our photo rules.' end), '/vendor/profile/', 'work_photo.refused:' || new.id || ':' || public.media_ten_minutes());
    elsif new.status = 'clean' and old.status = 'review' then
      perform public.notify(new.uploaded_by::text, 'vendor', 'work_photo.approved', '{}'::jsonb, '/vendor/profile/', 'work_photo.approved:' || new.uploaded_by || ':' || public.media_ten_minutes());
    end if;
  exception when others then perform public.ops_alert('tell_vendor_photo_decided', sqlstate);
  end;
  return new;
end;
$$;
revoke all on function public.tell_vendor_photo_decided() from public, anon, authenticated;
create trigger work_photo_decided after update of status, removed_by_staff on public.vendor_portfolio for each row execute function public.tell_vendor_photo_decided();

notify pgrst, 'reload schema';
