-- The chat list and message box, for buyers and vendors: a state for each chat, pinned and archived chats, what kind of message
-- came last, older messages in pages, and what the next text costs.
-- Down: supabase/rollbacks/20261211000415_chat_list_and_pages.down.sql

-- Pinned and archived are one person's own marks, on one side. Archiving hides a chat; nothing is deleted.
create table public.conversation_list_marks (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('buyer', 'vendor')),
  pinned boolean not null default false,
  archived_at timestamptz,
  primary key (conversation_id, user_id, role)
);
alter table public.conversation_list_marks enable row level security;
revoke all on public.conversation_list_marks from anon, authenticated;
grant select on public.conversation_list_marks to authenticated;
create policy conversation_list_marks_own on public.conversation_list_marks for select to authenticated using (user_id = auth.uid());

create function public.conversation_list_mark(p_conversation_id uuid, p_mode text, p_pinned boolean default null, p_archived boolean default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from public.conversation_participants cp
      left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
     where cp.conversation_id = p_conversation_id and cp.role = p_mode and p_mode in ('buyer', 'vendor')
       and (cp.user_id = auth.uid() or vp.user_id = auth.uid())
  ) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  insert into public.conversation_list_marks as l (conversation_id, user_id, role, pinned, archived_at)
  values (p_conversation_id, auth.uid(), p_mode, coalesce(p_pinned, false), case when p_archived then clock_timestamp() end)
  on conflict (conversation_id, user_id, role) do update set
    pinned = coalesce(p_pinned, l.pinned) and not coalesce(p_archived, false),
    archived_at = case when p_archived is null then l.archived_at when p_archived then clock_timestamp() end;
end;
$$;
revoke all on function public.conversation_list_mark(uuid, text, boolean, boolean) from public, anon;
grant execute on function public.conversation_list_mark(uuid, text, boolean, boolean) to authenticated;

-- quoted, awaiting_payment, paid or cancelled for the buyer and vendor of this chat, or null. It carries no amount.
create function public.conversation_state_chip(p_conversation_id uuid)
returns text language sql stable security definer set search_path = public as $$
  with c as (
    select c.request_id, c.booking_id,
           (select p.vendor_profile_id from public.conversation_participants p
             where p.conversation_id = c.id and p.role = 'vendor' limit 1) as vendor_id
      from public.conversations c where c.id = p_conversation_id and c.kind = 'buyer_vendor'
  ), q as (
    select q.id, q.status, q.created_at from c join public.quotes q on q.request_id = c.request_id and q.vendor_profile_id = c.vendor_id
     where q.status <> 'draft'
  ), found as (
    select bk.created_at, case when bk.status = 'cancelled' then 'cancelled' else 'awaiting_payment' end as state
      from c join public.bookings bk on bk.id = c.booking_id or (bk.vendor_profile_id = c.vendor_id and bk.quote_id in (select q.id from q))
    union all
    select i.created_at, case when i.state in ('CANCELLED', 'DECLINED', 'EXPIRED', 'VENDOR_NO_SHOW', 'BUYER_NO_SHOW') then 'cancelled' else 'awaiting_payment' end
      from c join public.inspection_bookings i on i.request_id = c.request_id and i.vendor_profile_id = c.vendor_id
    union all
    select q.created_at, 'quoted' from q where q.status in ('sent', 'viewed', 'countered', 'accepted')
  )
  select case when public.conversation_paid_booking(p_conversation_id) is not null then 'paid'
    else (select f.state from found f
           order by f.state = 'awaiting_payment' desc, f.created_at desc limit 1) end;
$$;
revoke all on function public.conversation_state_chip(uuid) from public, anon, authenticated;

-- One page of messages, newest page first, each page oldest message first. The same rows and rules as conversation_get_messages.
create function public.conversation_get_page(p_conversation_id uuid, p_before_seq bigint default null, p_limit integer default 40)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_from bigint; v_limit integer := least(greatest(coalesce(p_limit, 40), 1), 100);
begin
  if not public.conversation_user_has_seat(p_conversation_id) then raise exception 'not_authorised' using errcode = '42501'; end if;
  select min(s.seq) into v_from from (
    select m.seq from public.messages m
     where m.conversation_id = p_conversation_id and (p_before_seq is null or m.seq < p_before_seq)
       and public.moderation_can_see(m.conversation_id, m.sender_role, m.status)
     order by m.seq desc limit v_limit) s;
  if v_from is null then return jsonb_build_object('messages', '[]'::jsonb, 'more', false); end if;
  return jsonb_build_object(
    'messages', (select coalesce(jsonb_agg(row_to_json(p)::jsonb order by p.seq), '[]'::jsonb) from (
      select m.id, m.seq, m.sender_role,
             case when m.status in ('under_review', 'review_blocked')
                  then coalesce((select r.held_body from public.moderation_reviews r where r.message_id = m.id), '') else m.body end as body,
             m.filtered, m.channel, m.status, m.created_at,
             public.chat_message_photos(m.id) as photos, public.moderation_sender_notice(m.status) as notice
        from public.messages m
       where m.conversation_id = p_conversation_id and m.seq >= v_from and (p_before_seq is null or m.seq < p_before_seq)
         and public.moderation_can_see(m.conversation_id, m.sender_role, m.status)) p),
    'more', exists (select 1 from public.messages m where m.conversation_id = p_conversation_id and m.seq < v_from
                       and public.moderation_can_see(m.conversation_id, m.sender_role, m.status)));
end;
$$;
revoke all on function public.conversation_get_page(uuid, bigint, integer) from public, anon;
grant execute on function public.conversation_get_page(uuid, bigint, integer) to authenticated;

-- The message box also shows what a text uses.
create or replace function public.my_chat_media_cost(p_mode text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or p_mode is null or p_mode not in ('buyer', 'vendor') then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return public.chat_media_quote(auth.uid(), p_mode, 'image') - 'voice_allowed' - 'paid_plan'
    || jsonb_build_object('text', public.chat_media_quote(auth.uid(), p_mode, 'text') - 'voice_allowed' - 'paid_plan' - 'photos_left');
end;
$$;

do $do$
declare v text; a text;
begin
  v := replace(pg_get_functiondef('public.hub_list_conversations(text)'::regprocedure), chr(13), '');
  a := replace($x$      ) as last_body,
$x$, chr(13), '');
  if position(a in v) = 0 then raise exception 'cannot patch hub_list_conversations(text)'; end if;
  execute replace(v, a, replace($x$      ) as last_body,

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
$x$, chr(13), ''));
end;
$do$;

notify pgrst, 'reload schema';
