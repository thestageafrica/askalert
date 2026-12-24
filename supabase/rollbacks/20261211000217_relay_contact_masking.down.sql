-- Down for 20261211000217_relay_contact_masking.sql: the chat mask and trigger as before.
create or replace function public.conversation_hub_mask_body(p_body text)
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
    'body', public.moderation_mask_by_rules(public.mask_contact_text(p_body)),
    'filtered', public.moderation_mask_by_rules(public.mask_contact_text(p_body)) is distinct from coalesce(p_body, '')
  );
$$;

create or replace function public.messages_mask_address()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_masked text;
begin
  if new.conversation_id is null or new.body is null or new.sender_role not in ('buyer', 'vendor', 'agent', 'bot') then
    return new;
  end if;
  if not exists (select 1 from public.conversations c where c.id = new.conversation_id and c.kind = 'buyer_vendor')
     or public.conversation_address_unlocked(new.conversation_id) then
    return new;
  end if;
  v_masked := public.mask_street_address(new.body);
  if v_masked is distinct from new.body then
    new.body := v_masked;
    new.filtered := true;
  end if;
  return new;
end;
$$;
drop function if exists public.mask_relay_contacts(text);
