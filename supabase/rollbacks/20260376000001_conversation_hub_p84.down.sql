-- Rollback Prompt 84 conversation hub.

drop policy if exists messages_conversation_participant_select on public.messages;
drop policy if exists channel_bindings_participant_select on public.channel_bindings;
drop policy if exists channel_bindings_service_all on public.channel_bindings;
drop policy if exists conversation_participants_participant_select on public.conversation_participants;
drop policy if exists conversation_participants_service_all on public.conversation_participants;
drop policy if exists conversations_participant_select on public.conversations;
drop policy if exists conversations_service_all on public.conversations;

drop function if exists public.conversation_backfill_from_threads();
drop function if exists public.conversation_route_inbound(uuid, text, uuid, jsonb);
drop function if exists public.conversation_handback(uuid);
drop function if exists public.conversation_takeover(uuid);
drop function if exists public.conversation_mark_read(uuid, bigint);
drop function if exists public.conversation_get_messages(uuid, bigint);
drop function if exists public.conversation_list_for_me();
drop function if exists public.conversation_send(uuid, text, text, text);
drop function if exists public.conversation_ensure_buyer_vendor(uuid, uuid);
drop function if exists public.conversation_ensure_buyer_concierge(uuid);
drop function if exists public.conversation_whatsapp_thread_id(uuid);
drop function if exists public.conversation_hub_mask_body(text);
drop function if exists public.conversation_user_is_participant(uuid, uuid);

drop index if exists public.messages_conversation_seq_uidx;
drop index if exists public.messages_conversation_id_idx;

alter table public.messages
  drop column if exists flags,
  drop column if exists conversation_id;

drop table if exists public.channel_bindings;
drop table if exists public.conversation_participants;
drop table if exists public.conversations;