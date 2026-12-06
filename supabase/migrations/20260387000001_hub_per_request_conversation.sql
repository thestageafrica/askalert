-- One buyer_concierge chat per request: sync participants, repartition WA messages, richer list.
-- Down: supabase/rollbacks/20260387000001_hub_per_request_conversation.down.sql

-- ---------------------------------------------------------------------------
-- Ensure linked buyers are participants on every concierge they own
-- ---------------------------------------------------------------------------
create or replace function public.conversation_ensure_buyer_concierge(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.requests%rowtype;
  v_id uuid;
  v_buyer_key text;
begin
  select * into v_req from public.requests where id = p_request_id;
  if not found then
    raise exception 'request_not_found';
  end if;

  if coalesce(auth.role(), '') <> 'service_role'
     and auth.uid() is not null
     and not public.buyer_owns_request(p_request_id, auth.uid())
     and not public.is_admin() then
    raise exception 'forbidden';
  end if;

  select c.id into v_id
    from public.conversations c
   where c.request_id = p_request_id
     and c.kind = 'buyer_concierge'
   limit 1;

  if v_id is null then
    insert into public.conversations (request_id, kind)
    values (p_request_id, 'buyer_concierge')
    returning id into v_id;
  end if;

  if v_req.buyer_user_id is not null then
    v_buyer_key := 'user:' || v_req.buyer_user_id::text;
    insert into public.conversation_participants (conversation_id, participant_key, role, user_id)
    values (v_id, v_buyer_key, 'buyer', v_req.buyer_user_id)
    on conflict do nothing;
  end if;

  if v_req.whatsapp_identity_id is not null then
    v_buyer_key := 'wa:' || v_req.whatsapp_identity_id::text;
    insert into public.conversation_participants (
      conversation_id, participant_key, role, whatsapp_identity_id, channel_preference
    )
    values (v_id, v_buyer_key, 'buyer', v_req.whatsapp_identity_id, 'whatsapp')
    on conflict do nothing;

    update public.conversation_participants cp
       set user_id = wi.user_id
      from public.whatsapp_identities wi
     where cp.conversation_id = v_id
       and cp.whatsapp_identity_id = v_req.whatsapp_identity_id
       and wi.id = v_req.whatsapp_identity_id
       and wi.user_id is not null
       and cp.user_id is distinct from wi.user_id;
  end if;

  insert into public.conversation_participants (conversation_id, participant_key, role)
  values (v_id, 'agent:askalert', 'agent')
  on conflict do nothing;

  return jsonb_build_object('ok', true, 'conversation_id', v_id, 'kind', 'buyer_concierge');
end;
$$;

-- ---------------------------------------------------------------------------
-- Create / refresh concierge rows for every request the buyer owns
-- ---------------------------------------------------------------------------
create or replace function public.conversation_sync_owned_request_concierges(p_user_id uuid default auth.uid())
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req uuid;
  v_count int := 0;
begin
  if p_user_id is null then
    return jsonb_build_object('ok', false, 'reason', 'no_user');
  end if;
  if coalesce(auth.role(), '') <> 'service_role'
     and auth.uid() is distinct from p_user_id
     and not public.is_admin() then
    raise exception 'forbidden';
  end if;

  for v_req in
    select r.id
      from public.requests r
     where public.buyer_owns_request(r.id, p_user_id)
     order by r.created_at desc
     limit 200
  loop
    perform public.conversation_ensure_buyer_concierge(v_req);
    v_count := v_count + 1;
  end loop;

  return jsonb_build_object('ok', true, 'ensured', v_count);
end;
$$;

revoke all on function public.conversation_sync_owned_request_concierges(uuid) from public;
grant execute on function public.conversation_sync_owned_request_concierges(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Assign each WA thread message to the request active when it was sent
-- ---------------------------------------------------------------------------
create or replace function public.conversation_repartition_thread_by_request(p_thread_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_thread public.threads%rowtype;
  v_identity_id uuid;
  v_buyer_id uuid;
  v_updated int := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and not public.is_admin()
     and auth.uid() is not null then
    raise exception 'forbidden';
  end if;

  select * into v_thread from public.threads where id = p_thread_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_thread');
  end if;

  v_identity_id := v_thread.whatsapp_identity_id;
  if v_identity_id is not null then
    select wi.user_id into v_buyer_id
      from public.whatsapp_identities wi
     where wi.id = v_identity_id;
  end if;

  with reqs as (
    select
      r.id as request_id,
      r.created_at as req_at,
      lead(r.created_at) over (order by r.created_at) as until_at
    from public.requests r
    where (
      v_identity_id is not null and r.whatsapp_identity_id = v_identity_id
    ) or (
      v_buyer_id is not null and r.buyer_user_id = v_buyer_id
    )
  ),
  mapped as (
    select
      m.id as message_id,
      (
        select r.request_id
          from reqs r
         where m.created_at >= r.req_at - interval '3 minutes'
           and (r.until_at is null or m.created_at < r.until_at)
         order by r.req_at desc
         limit 1
      ) as request_id
    from public.messages m
    where m.thread_id = p_thread_id
  )
  update public.messages m
     set conversation_id = c.id
    from mapped mp
    join public.conversations c
      on c.request_id = mp.request_id
     and c.kind = 'buyer_concierge'
   where m.id = mp.message_id
     and mp.request_id is not null
     and m.conversation_id is distinct from c.id;

  get diagnostics v_updated = row_count;

  return jsonb_build_object('ok', true, 'thread_id', p_thread_id, 'updated', v_updated);
end;
$$;

revoke all on function public.conversation_repartition_thread_by_request(uuid) from public;
grant execute on function public.conversation_repartition_thread_by_request(uuid) to service_role;

-- One-time backfill for all WhatsApp threads
do $$
declare
  v_req uuid;
  v_tid uuid;
begin
  for v_req in
    select r.id
      from public.requests r
     where r.whatsapp_identity_id is not null
        or r.buyer_user_id is not null
  loop
    perform public.conversation_ensure_buyer_concierge(v_req);
  end loop;

  for v_tid in
    select t.id
      from public.threads t
     where t.channel = 'whatsapp'
       and exists (select 1 from public.messages m where m.thread_id = t.id)
  loop
    perform public.conversation_repartition_thread_by_request(v_tid);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Messages tab: sync concierges first, distinct titles per request
-- ---------------------------------------------------------------------------
create or replace function public.conversation_list_for_me()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if auth.uid() is null and not public.is_admin() then
    return '[]'::jsonb;
  end if;

  if auth.uid() is not null then
    perform public.conversation_sync_owned_request_concierges(auth.uid());
  end if;

  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.sort_at desc nulls last), '[]'::jsonb)
  into v_rows
  from (
    select
      c.id,
      c.request_id,
      c.booking_id,
      c.kind,
      c.status,
      c.taken_over_at,
      c.updated_at,
      r.category_slug,
      r.request_ref,
      coalesce(
        (
          select coalesce(nullif(vp.business_name, ''), vp.display_name)
            from public.conversation_participants cp
            join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
           where cp.conversation_id = c.id and cp.role = 'vendor'
           limit 1
        ),
        case c.kind
          when 'buyer_concierge' then
            trim(both ' · ' from concat_ws(
              ' · ',
              nullif(initcap(replace(coalesce(r.category_slug, ''), '-', ' ')), ''),
              nullif(r.request_ref, '')
            ))
          when 'vendor_support' then 'AskAlert support'
          else 'Conversation'
        end
      ) as title,
      (
        select cp.vendor_profile_id
          from public.conversation_participants cp
         where cp.conversation_id = c.id and cp.role = 'vendor'
         limit 1
      ) as vendor_profile_id,
      (
        select m.body
        from public.messages m
        where m.conversation_id = c.id
        order by m.seq desc nulls last, m.created_at desc
        limit 1
      ) as last_body,
      (
        select m.created_at
        from public.messages m
        where m.conversation_id = c.id
        order by m.seq desc nulls last, m.created_at desc
        limit 1
      ) as last_at,
      (
        select max(m.seq)
        from public.messages m
        where m.conversation_id = c.id
      ) as max_seq,
      (
        select coalesce(max(cp.last_read_seq), 0)
        from public.conversation_participants cp
        where cp.conversation_id = c.id
          and (
            cp.user_id = auth.uid()
            or exists (
              select 1 from public.vendor_profiles vp
               where vp.id = cp.vendor_profile_id and vp.user_id = auth.uid()
            )
          )
      ) as last_read_seq,
      coalesce(
        (
          select max(m.created_at)
          from public.messages m
          where m.conversation_id = c.id
        ),
        c.updated_at,
        r.created_at
      ) as sort_at
    from public.conversations c
    left join public.requests r on r.id = c.request_id
    where public.conversation_user_is_participant(c.id)
      and (
        c.kind is distinct from 'buyer_concierge'
        or public.buyer_owns_request(c.request_id, auth.uid())
        or public.is_admin()
      )
  ) t;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

revoke all on function public.conversation_list_for_me() from public;
grant execute on function public.conversation_list_for_me() to authenticated, service_role;