-- Migrations 353 and 370 rebuilt two functions that the lockdown (189 and 192) had closed, and granted them to signed-in
-- people again. No app calls either one. The database's own functions still can, because they run as the owner.
--   ensure_plan_assignment(uuid, text): took any person's id, gave back their plan record and could write one for them.
--   chat_attachment_visible(chat_attachments): answered yes or no about a row the caller made up.
-- Down: supabase/rollbacks/20261211000402_close_reopened_functions.down.sql

revoke all on function public.ensure_plan_assignment(uuid, text) from public, anon, authenticated;
revoke all on function public.chat_attachment_visible(public.chat_attachments) from public, anon, authenticated;
grant execute on function public.ensure_plan_assignment(uuid, text) to service_role;
grant execute on function public.chat_attachment_visible(public.chat_attachments) to service_role;
