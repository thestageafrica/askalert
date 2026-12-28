drop function if exists public.service_mark_chat_photos_purged(uuid[]);
drop function if exists public.service_chat_photos_to_purge(integer);
drop function if exists public.chat_delete_photo(uuid);
-- Photos their sender deleted must not come back into view.
delete from public.chat_attachments where removed_at is not null;
drop function public.chat_attachment_visible(public.chat_attachments);
alter function public.chat_attachment_visible_pre353(public.chat_attachments) rename to chat_attachment_visible;
revoke all on function public.chat_attachment_visible(public.chat_attachments) from public, anon;
grant execute on function public.chat_attachment_visible(public.chat_attachments) to authenticated, service_role;
drop function public.chat_start_photo(uuid, text);
alter function public.chat_start_photo_pre353(uuid, text) rename to chat_start_photo;
revoke all on function public.chat_start_photo(uuid, text) from public, anon;
grant execute on function public.chat_start_photo(uuid, text) to authenticated, service_role;
drop function if exists public.chat_photo_claim_open(uuid);
delete from public.feature_switches where key = 'chat_photo_retention';
alter table public.chat_attachments drop column if exists removed_at;
alter table public.chat_attachments drop column if exists purged_at;
notify pgrst, 'reload schema';
