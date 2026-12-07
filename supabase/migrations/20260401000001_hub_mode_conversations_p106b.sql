-- Prompt 106B: mode-aware conversation lists and unread counts (server-side single source).
-- Removes the need for client-side title-based role detection.
-- Down: supabase/rollbacks/20260401000001_hub_mode_conversations_p106b.down.sql

-- ---------------------------------------------------------------------------
-- 1. conversation_reads: per-user, per-role read position
--    Replaces the dual-role max(last_read_seq) hack in conversation_list_for_me.
-- ---------------------------------------------------------------------------
create table if not exists public.conversation_reads (
  conversation_id uuid    not null references public.conversations (id) on delete cascade,
  user_id         uuid    not null references public.profiles (id) on delete cascade,
  role            text    not null check (role in ('buyer', 'vendor')),
  last_read_seq   bigint  not null default 0,
  updated_at      timestamptz not null default timezone('utc', now()),
  primary key (conversation_id, user_id, role)
);

create index if not exists conversation_reads_user_role_idx
  on public.conversation_reads (user_id, role);

alter table public.conversation_reads enable row level security;

drop policy if exists conversation_reads_own on public.conversation_reads;
create policy conversation_reads_own on public.conversation_reads
  for all to authenticated
  using  (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists conversation_reads_service on public.conversation_reads;
create policy conversation_reads_service on public.conversation_reads
  for all to service_role
  using (true)
  with check (true);

grant select, insert, update on table public.conversation_reads to authenticated;
grant select, insert, update, delete on table public.conversation_reads to service_role;

-- ---------------------------------------------------------------------------
-- 2. hub_mark_read(conversation_id, role): mark a conversation read for one mode
-- ---------------------------------------------------------------------------
create or replace function public.hub_mark_read(
  p_conversation_id uuid,
  p_role            text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid     uuid    := auth.uid();
  v_max_seq bigint;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_role not in ('buyer', 'vendor') then
    raise exception 'invalid_role';
  end if;

  -- Authorise: the caller must be a participant in that role.
  if not exists (
    select 1
      from public.conversation_participants cp
      left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
     where cp.conversation_id = p_conversation_id
       and cp.role = p_role
       and (cp.user_id = v_uid or vp.user_id = v_uid)
  ) then
    raise exception 'forbidden';
  end if;

  select coalesce(max(m.seq), 0) into v_max_seq
    from public.messages m
   where m.conversation_id = p_conversation_id;

  insert into public.conversation_reads (conversation_id, user_id, role, last_read_seq, updated_at)
  values (p_conversation_id, v_uid, p_role, v_max_seq, timezone('utc', now()))
  on conflict (conversation_id, user_id, role) do update
    set last_read_seq = greatest(public.conversation_reads.last_read_seq, excluded.last_read_seq),
        updated_at    = excluded.updated_at;

  return jsonb_build_object('ok', true, 'seq', v_max_seq);
end;
$$;

revoke all on function public.hub_mark_read(uuid, text) from public, anon;
grant execute on function public.hub_mark_read(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. hub_list_conversations(mode): mode-aware conversation list
--    mode 'buyer'  → conversations where the caller is the buyer participant
--    mode 'vendor' → buyer_vendor conversations where the caller owns the vendor participant
--    Returns counterpart_name already computed; no title parsing on the client.
-- ---------------------------------------------------------------------------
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

  -- Sync buyer concierge conversations in buyer mode (matches existing list behaviour).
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

      -- Lead reference (vendor side only)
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

      -- Vendor profile id (always from vendor participant)
      (
        select cp2.vendor_profile_id
          from public.conversation_participants cp2
         where cp2.conversation_id = c.id and cp2.role = 'vendor'
         limit 1
      ) as vendor_profile_id,

      -- Counterpart display name, computed server-side by role.
      -- Buyer sees: vendor first name (or category/request label for concierge).
      -- Vendor sees: buyer alias (first name only, no PII beyond display_name).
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

      p_mode as my_role,

      -- Last message preview
      (
        select m.body
          from public.messages m
         where m.conversation_id = c.id
         order by m.seq desc nulls last, m.created_at desc
         limit 1
      ) as last_body,

      coalesce(
        (select max(m.created_at) from public.messages m where m.conversation_id = c.id),
        c.updated_at
      ) as last_at,

      -- Unread: messages from the other side that this user has not yet read in this mode.
      coalesce(
        (
          select count(*)::int
            from public.messages m
           where m.conversation_id = c.id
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
          -- Buyer sees their own buyer_concierge and buyer_vendor conversations.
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
          -- Vendor sees only buyer_vendor conversations for their vendor profile.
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

-- ---------------------------------------------------------------------------
-- 4. hub_unread_total(mode): sum of unread for one mode
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 5. Self-conversation guard on conversation_ensure_buyer_vendor
--    A vendor cannot initiate a conversation with their own buyer request.
-- ---------------------------------------------------------------------------
create or replace function public.conversation_ensure_buyer_vendor(
  p_request_id       uuid,
  p_vendor_profile_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req          public.requests%rowtype;
  v_vendor_user  uuid;
  v_id           uuid;
begin
  select * into v_req from public.requests where id = p_request_id;
  if not found then
    raise exception 'request_not_found';
  end if;

  select vp.user_id into v_vendor_user
    from public.vendor_profiles vp
   where vp.id = p_vendor_profile_id;
  if v_vendor_user is null then
    raise exception 'vendor_not_found';
  end if;

  -- Self-conversation guard: a vendor cannot chat with their own buyer request.
  if v_vendor_user = v_req.buyer_user_id then
    raise exception 'self_conversation_blocked';
  end if;

  if coalesce(auth.role(), '') <> 'service_role'
     and v_req.buyer_user_id is distinct from auth.uid()
     and v_vendor_user is distinct from auth.uid()
     and not public.is_admin() then
    raise exception 'forbidden';
  end if;

  select c.id into v_id
    from public.conversations c
   where c.request_id = p_request_id
     and c.kind = 'buyer_vendor'
     and exists (
       select 1
         from public.conversation_participants cp
        where cp.conversation_id = c.id
          and cp.vendor_profile_id = p_vendor_profile_id
          and cp.role = 'vendor'
     )
   limit 1;

  if v_id is null then
    insert into public.conversations (request_id, kind)
    values (p_request_id, 'buyer_vendor')
    returning id into v_id;

    if v_req.buyer_user_id is not null then
      insert into public.conversation_participants (conversation_id, participant_key, role, user_id)
      values (v_id, 'user:' || v_req.buyer_user_id::text, 'buyer', v_req.buyer_user_id)
      on conflict do nothing;
    elsif v_req.whatsapp_identity_id is not null then
      insert into public.conversation_participants (
        conversation_id, participant_key, role, whatsapp_identity_id, channel_preference
      )
      values (
        v_id, 'wa:' || v_req.whatsapp_identity_id::text, 'buyer',
        v_req.whatsapp_identity_id, 'whatsapp'
      )
      on conflict do nothing;
    end if;

    insert into public.conversation_participants (
      conversation_id, participant_key, role, user_id, vendor_profile_id, channel_preference
    )
    values (
      v_id, 'vendor:' || p_vendor_profile_id::text, 'vendor',
      v_vendor_user, p_vendor_profile_id, 'in_app'
    )
    on conflict do nothing;
  end if;

  return jsonb_build_object('conversation_id', v_id, 'kind', 'buyer_vendor');
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Admin data repair: view existing self-conversations for review
--    No personal data is exposed; lists conversation IDs only.
-- ---------------------------------------------------------------------------
create or replace view public.admin_self_conversations as
  select
    c.id              as conversation_id,
    c.request_id,
    c.created_at
  from public.conversations c
  where c.kind = 'buyer_vendor'
    and exists (
      select 1
        from public.conversation_participants buyer_cp
        join public.conversation_participants vendor_cp
          on vendor_cp.conversation_id = buyer_cp.conversation_id
         and vendor_cp.role = 'vendor'
        join public.vendor_profiles vp
          on vp.id = vendor_cp.vendor_profile_id
       where buyer_cp.conversation_id = c.id
         and buyer_cp.role = 'buyer'
         and buyer_cp.user_id = vp.user_id
    );

revoke all on public.admin_self_conversations from public, anon, authenticated;
grant select on public.admin_self_conversations to service_role;
