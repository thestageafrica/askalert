-- Undoes 20261211000415_chat_list_and_pages.sql. Pinned and archived marks are lost.
do $do$
declare v text; a text;
begin
  v := replace(pg_get_functiondef('public.hub_list_conversations(text)'::regprocedure), chr(13), '');
  a := replace($x$      ) as last_body,

      -- A photo or voice note is named in the list. The text beside it is the message as the reader may see it.
      (
        select a.kind
          from public.messages m
          join public.chat_attachments a on a.message_id = m.id
         where m.id = (select m2.id from public.messages m2
                        where m2.conversation_id = c.id
                          and public.moderation_can_see(m2.conversation_id, m2.sender_role, m2.status)
                        order by m2.seq desc nulls last, m2.created_at desc limit 1)
         limit 1
      ) as last_kind,

      -- Only the service. The rest of the request, a budget above all, stays with its buyer.
      nullif(r.need_payload #>> '{items,0,serviceSlug}', '') as service_slug,
      public.conversation_state_chip(c.id) as state_chip,
      coalesce((select l.pinned from public.conversation_list_marks l
                 where l.conversation_id = c.id and l.user_id = v_uid and l.role = p_mode), false) as pinned,
      -- A chat with something newer than when it was archived is back in the list.
      coalesce((select l.archived_at >= coalesce(
                       (select max(m.created_at) from public.messages m where m.conversation_id = c.id
                           and public.moderation_can_see(m.conversation_id, m.sender_role, m.status)), l.archived_at)
                  from public.conversation_list_marks l
                 where l.conversation_id = c.id and l.user_id = v_uid and l.role = p_mode), false) as archived,
$x$, chr(13), '');
  if position(a in v) = 0 then raise exception 'cannot patch hub_list_conversations(text)'; end if;
  execute replace(v, a, replace($x$      ) as last_body,
$x$, chr(13), ''));
end;
$do$;
create or replace function public.my_chat_media_cost(p_mode text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or p_mode is null or p_mode not in ('buyer', 'vendor') then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return public.chat_media_quote(auth.uid(), p_mode, 'image') - 'voice_allowed' - 'paid_plan';
end;
$$;

drop function public.conversation_get_page(uuid, bigint, integer);
drop function public.conversation_state_chip(uuid);
drop function public.conversation_list_mark(uuid, text, boolean, boolean);
drop table public.conversation_list_marks;
notify pgrst, 'reload schema';
