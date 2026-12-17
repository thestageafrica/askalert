-- Down for 20261211000070_chat_photos.sql
drop policy if exists chat_media_select on storage.objects;
drop policy if exists chat_media_insert on storage.objects;
drop function if exists public.chat_message_photos(uuid);
drop function if exists public.record_chat_photo_scan(uuid, text);
drop function if exists public.chat_submit_photo(uuid, text);
drop function if exists public.chat_start_photo(uuid, text);
drop function if exists public.can_view_chat_file(text);
drop function if exists public.chat_attachment_visible(public.chat_attachments);
drop function if exists public.can_upload_chat_file(text);
-- conversation_get_messages: restore the version in 20260376000001_conversation_hub_p84.sql.
-- admin_request_chat: restore the version in 20261211000065_request_chat_admin_view.sql.
-- Delete the files in the chat-media bucket before removing it.
drop table if exists public.chat_attachments;
