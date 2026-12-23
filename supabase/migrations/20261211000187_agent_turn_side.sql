-- =============================================================================
-- Finding E: agent-turn asks which side of a chat the signed-in caller is, and takes the request from the chat.
-- Server code only.
-- Down: supabase/rollbacks/20261211000187_agent_turn_side.down.sql
-- =============================================================================

create or replace function public.service_conversation_side(p_conversation_id uuid, p_user_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'requestId', (select c.request_id from public.conversations c where c.id = p_conversation_id),
    'side', (select cp.role
               from public.conversation_participants cp
               left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
              where cp.conversation_id = p_conversation_id and cp.role in ('buyer', 'vendor')
                and p_user_id is not null and (cp.user_id = p_user_id or vp.user_id = p_user_id)
              order by cp.role
              limit 1));
$$;
revoke all on function public.service_conversation_side(uuid, uuid) from public, anon, authenticated;
grant execute on function public.service_conversation_side(uuid, uuid) to service_role;
