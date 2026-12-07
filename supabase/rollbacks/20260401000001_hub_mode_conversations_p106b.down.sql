-- Rollback Prompt 106B: mode-aware conversation lists and unread counts.

drop view  if exists public.admin_self_conversations;
drop function if exists public.hub_unread_total(text);
drop function if exists public.hub_list_conversations(text);
drop function if exists public.hub_mark_read(uuid, text);
drop table if exists public.conversation_reads;

-- Restore conversation_ensure_buyer_vendor to the Prompt 84 version (without self-conversation guard).
-- To restore, re-apply supabase/migrations/20260376000001_conversation_hub_p84.sql
-- targeting only the conversation_ensure_buyer_vendor function block (lines ~235-313).
