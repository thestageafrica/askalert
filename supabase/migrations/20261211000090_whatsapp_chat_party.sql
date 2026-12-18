-- Tell chats apart: who the other side is, as the reader may know them.
--   * A buyer sees the vendor's business name. A vendor sees the buyer's first name. Never a phone number.
--   * The which-chat question and the confirmation lines use it with the request title.
-- Down: supabase/rollbacks/20261211000090_whatsapp_chat_party.down.sql

-- p_role is the role of the person reading: 'buyer' gets the vendor's name, 'vendor' gets the buyer's first name.
create or replace function public.whatsapp_chat_party(p_conversation_id uuid, p_role text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select left(
    case when p_role = 'buyer' then
      (select coalesce(nullif(btrim(vp.business_name), ''), nullif(btrim(vp.display_name), ''))
         from public.conversation_participants cp
         join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
        where cp.conversation_id = p_conversation_id and cp.role = 'vendor'
        limit 1)
    else
      (select nullif(split_part(btrim(coalesce(p.display_name, '')), ' ', 1), '')
         from public.conversation_participants cp
         join public.profiles p on p.id = cp.user_id
        where cp.conversation_id = p_conversation_id and cp.role = 'buyer'
        limit 1)
    end, 40);
$$;
revoke all on function public.whatsapp_chat_party(uuid, text) from public, anon, authenticated;

create or replace function public.whatsapp_chat_party_for(p_identity_id uuid, p_conversation_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  v_role := public.whatsapp_chat_role(p_identity_id, p_conversation_id);
  if v_role is null then
    return null;
  end if;
  return public.whatsapp_chat_party(p_conversation_id, v_role);
end;
$$;
revoke all on function public.whatsapp_chat_party_for(uuid, uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_chat_party_for(uuid, uuid) to service_role;
