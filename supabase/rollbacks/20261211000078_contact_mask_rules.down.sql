-- Down for 20261211000078: the chat mask as migration 20261211000034 had it.
create or replace function public.conversation_hub_mask_body(p_body text)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select jsonb_build_object(
    'body', public.mask_contact_text(p_body),
    'filtered', public.mask_contact_text(p_body) is distinct from coalesce(p_body, '')
  );
$$;
drop function if exists public.moderation_mask_by_rules(text);
drop table if exists public.moderation_mask_rules;
