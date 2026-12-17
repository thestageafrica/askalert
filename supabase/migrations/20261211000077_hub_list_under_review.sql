-- A message that is being checked (or was stopped) is not shown in the chat list to the other side: no preview, no later
-- "last message" time, and it does not raise the unread count. Its sender still sees it. Same function as migration 20261210000014 otherwise.
-- Down: supabase/rollbacks/20261211000077_hub_list_under_review.down.sql

create or replace function public.hub_list_conversations(p_mode text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid            uuid := auth.uid();
  v_vendor_profile uuid;
  v_rows           jsonb;
begin
  if v_uid is null then
    return '[]'::jsonb;
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'invalid_mode';
  end if;

  if p_mode = 'vendor' then
    select vp.id into v_vendor_profile
      from public.vendor_profiles vp
     where vp.user_id = v_uid
     limit 1;

    if v_vendor_profile is null then
      return '[]'::jsonb;
    end if;
  end if;

  if p_mode = 'buyer' then
    perform public.conversation_sync_owned_request_concierges(v_uid);
  end if;

  select coalesce(
    jsonb_agg(row_to_json(t)::jsonb order by t.last_at desc nulls last),
    '[]'::jsonb
  )
  into v_rows
  from (
    select
      c.id,
      c.kind,
      c.status,
      c.request_id,
      c.booking_id,
      r.category_slug,
      r.request_ref,

      case when p_mode = 'vendor' then (
        select vl.id
          from public.vendor_leads vl
          join public.conversation_participants cp2
            on cp2.conversation_id = c.id and cp2.role = 'vendor'
         where vl.request_id = c.request_id
           and vl.vendor_profile_id = cp2.vendor_profile_id
         order by vl.created_at desc limit 1
      ) else null end as lead_id,

      case when p_mode = 'vendor' then (
        select vl.lead_ref
          from public.vendor_leads vl
          join public.conversation_participants cp2
            on cp2.conversation_id = c.id and cp2.role = 'vendor'
         where vl.request_id = c.request_id
           and vl.vendor_profile_id = cp2.vendor_profile_id
         order by vl.created_at desc limit 1
      ) else null end as lead_ref,

      (
        select cp2.vendor_profile_id
          from public.conversation_participants cp2
         where cp2.conversation_id = c.id and cp2.role = 'vendor'
         limit 1
      ) as vendor_profile_id,

      case
        when p_mode = 'buyer' and c.kind = 'buyer_vendor' then coalesce(
          (
            select coalesce(
              nullif(split_part(coalesce(vp2.display_name, ''), ' ', 1), ''),
              nullif(vp2.business_name, ''),
              vp2.display_name
            )
              from public.conversation_participants cp2
              join public.vendor_profiles vp2 on vp2.id = cp2.vendor_profile_id
             where cp2.conversation_id = c.id and cp2.role = 'vendor'
             limit 1
          ),
          'Vendor'
        )
        when p_mode = 'buyer' and c.kind = 'buyer_concierge' then coalesce(
          nullif(trim(both ' · ' from concat_ws(' · ',
            nullif(initcap(replace(coalesce(r.category_slug, ''), '-', ' ')), ''),
            nullif(r.request_ref, '')
          )), ''),
          'AskAlert assistant'
        )
        when p_mode = 'vendor' then coalesce(
          (
            select case
              when nullif(btrim(p2.display_name), '') is null then 'Buyer'
              else left(split_part(p2.display_name, ' ', 1), 24)
            end
              from public.conversation_participants cp2
              join public.profiles p2 on p2.id = cp2.user_id
             where cp2.conversation_id = c.id and cp2.role = 'buyer'
             limit 1
          ),
          'Buyer'
        )
        else 'Conversation'
      end as counterpart_name,

      -- Mode-scoped peer photo for chat list / composer bubbles.
      -- Conversation membership is the access gate (not booking).
      case
        when p_mode = 'buyer' and c.kind = 'buyer_concierge' then
          nullif(public.get_app_setting('assistant_avatar_url'), '')
        when p_mode = 'buyer' and c.kind = 'buyer_vendor' then (
          select a.approved_url
            from public.conversation_participants cp2
            join public.vendor_profiles vp2 on vp2.id = cp2.vendor_profile_id
            join public.profile_avatars a
              on a.user_id = vp2.user_id
             and a.mode = 'vendor'
             and a.status = 'approved'
             and a.approved_url is not null
           where cp2.conversation_id = c.id and cp2.role = 'vendor'
           order by coalesce(a.reviewed_at, a.updated_at, a.created_at) desc
           limit 1
        )
        when p_mode = 'vendor' then (
          select a.approved_url
            from public.conversation_participants cp2
            join public.profile_avatars a
              on a.user_id = cp2.user_id
             and a.mode = 'buyer'
             and a.status = 'approved'
             and a.approved_url is not null
           where cp2.conversation_id = c.id and cp2.role = 'buyer'
           order by coalesce(a.reviewed_at, a.updated_at, a.created_at) desc
           limit 1
        )
        else null
      end as counterpart_avatar_url,

      p_mode as my_role,

      (
        select case when m.status in ('under_review', 'review_blocked')
                    then coalesce((select r.held_body from public.moderation_reviews r where r.message_id = m.id), '')
                    else m.body end
          from public.messages m
         where m.conversation_id = c.id
           and public.moderation_can_see(m.conversation_id, m.sender_role, m.status)
         order by m.seq desc nulls last, m.created_at desc
         limit 1
      ) as last_body,

      coalesce(
        (select max(m.created_at) from public.messages m where m.conversation_id = c.id and public.moderation_can_see(m.conversation_id, m.sender_role, m.status)),
        c.updated_at
      ) as last_at,

      coalesce(
        (
          select count(*)::int
            from public.messages m
           where m.conversation_id = c.id
             and public.moderation_can_see(m.conversation_id, m.sender_role, m.status)
             and m.sender_role <> p_mode
             and m.seq > coalesce(
               (
                 select cr.last_read_seq
                   from public.conversation_reads cr
                  where cr.conversation_id = c.id
                    and cr.user_id = v_uid
                    and cr.role = p_mode
               ),
               0
             )
        ),
        0
      ) as unread_count

    from public.conversations c
    left join public.requests r on r.id = c.request_id

    where
      case p_mode
        when 'buyer' then
          exists (
            select 1
              from public.conversation_participants cp2
             where cp2.conversation_id = c.id
               and cp2.role = 'buyer'
               and cp2.user_id = v_uid
          )
          and (
            c.kind <> 'buyer_concierge'
            or public.buyer_owns_request(c.request_id, v_uid)
            or public.is_admin()
          )
        when 'vendor' then
          c.kind = 'buyer_vendor'
          and exists (
            select 1
              from public.conversation_participants cp2
             where cp2.conversation_id = c.id
               and cp2.role = 'vendor'
               and cp2.vendor_profile_id = v_vendor_profile
          )
      end
  ) t;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

revoke all on function public.hub_list_conversations(text) from public, anon;
grant execute on function public.hub_list_conversations(text) to authenticated;

-- The unread total in the app bar follows the same rule.
create or replace function public.hub_unread_total(p_mode text)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid            uuid := auth.uid();
  v_vendor_profile uuid;
  v_total          int;
begin
  if v_uid is null then
    return 0;
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'invalid_mode';
  end if;

  if p_mode = 'vendor' then
    select vp.id into v_vendor_profile
      from public.vendor_profiles vp
     where vp.user_id = v_uid
     limit 1;
    if v_vendor_profile is null then
      return 0;
    end if;
  end if;

  select coalesce(sum(sub.unread_count), 0)::int
    into v_total
    from (
      select
        coalesce(
          (
            select count(*)::int
              from public.messages m
             where m.conversation_id = c.id
               and public.moderation_can_see(m.conversation_id, m.sender_role, m.status)
               and m.sender_role <> p_mode
               and m.seq > coalesce(
                 (
                   select cr.last_read_seq
                     from public.conversation_reads cr
                    where cr.conversation_id = c.id
                      and cr.user_id = v_uid
                      and cr.role = p_mode
                 ),
                 0
               )
          ),
          0
        ) as unread_count
      from public.conversations c
      where
        case p_mode
          when 'buyer' then
            exists (
              select 1
                from public.conversation_participants cp2
               where cp2.conversation_id = c.id
                 and cp2.role = 'buyer'
                 and cp2.user_id = v_uid
            )
          when 'vendor' then
            c.kind = 'buyer_vendor'
            and exists (
              select 1
                from public.conversation_participants cp2
               where cp2.conversation_id = c.id
                 and cp2.role = 'vendor'
                 and cp2.vendor_profile_id = v_vendor_profile
            )
        end
    ) sub;

  return coalesce(v_total, 0);
end;
$$;

revoke all on function public.hub_unread_total(text) from public, anon;
grant execute on function public.hub_unread_total(text) to authenticated;
