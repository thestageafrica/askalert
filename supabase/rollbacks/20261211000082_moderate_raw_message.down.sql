-- Down for 20261211000082: the send path and the mask rules as migrations 74 and 78 left them.
drop function if exists public.conversation_send(uuid, text, text, text);
alter function public.conversation_send_pre82(uuid, text, text, text) rename to conversation_send;

create or replace function public.moderation_mask_by_rules(p_text text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_out text := coalesce(p_text, '');
  r record;
begin
  for r in select pattern from public.moderation_mask_rules where active order by id loop
    v_out := regexp_replace(v_out, r.pattern, '[contact hidden]', 'gi');
  end loop;
  return v_out;
end;
$$;
