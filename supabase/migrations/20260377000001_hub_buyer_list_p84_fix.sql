-- Fix Prompt 84 hub auth for service/backfill paths, expand buyer request list to
-- WhatsApp-linked asks, and make conversation list useful for the in-app Messages tab.
-- Down: supabase/rollbacks/20260377000001_hub_buyer_list_p84_fix.down.sql

-- ---------------------------------------------------------------------------
-- 1. Ensure RPCs: allow null auth.uid() (cron / Management API / service jobs)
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

  if auth.uid() is not null
     and coalesce(auth.role(), '') <> 'service_role'
     and v_req.buyer_user_id is distinct from auth.uid()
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

    if v_req.buyer_user_id is not null then
      v_buyer_key := 'user:' || v_req.buyer_user_id::text;
      insert into public.conversation_participants (conversation_id, participant_key, role, user_id)
      values (v_id, v_buyer_key, 'buyer', v_req.buyer_user_id)
      on conflict do nothing;
    elsif v_req.whatsapp_identity_id is not null then
      v_buyer_key := 'wa:' || v_req.whatsapp_identity_id::text;
      insert into public.conversation_participants (
        conversation_id, participant_key, role, whatsapp_identity_id, channel_preference
      )
      values (v_id, v_buyer_key, 'buyer', v_req.whatsapp_identity_id, 'whatsapp')
      on conflict do nothing;
    end if;

    insert into public.conversation_participants (conversation_id, participant_key, role)
    values (v_id, 'agent:askalert', 'agent')
    on conflict do nothing;
  end if;

  return jsonb_build_object('ok', true, 'conversation_id', v_id, 'kind', 'buyer_concierge');
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. buyer_list_requests: include asks owned via linked WhatsApp identity
-- ---------------------------------------------------------------------------
create or replace function public.buyer_list_requests()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_rows jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(item order by created_at desc), '[]'::jsonb)
    into v_rows
    from (
      select
        r.created_at,
        jsonb_build_object(
          'id', r.id,
          'request_ref', r.request_ref,
          'category_slug', r.category_slug,
          'area_slug', r.area_slug,
          'need_payload', r.need_payload,
          'budget_min_minor', r.budget_min_minor,
          'budget_max_minor', r.budget_max_minor,
          'currency', r.currency,
          'status', r.status::text,
          'lifecycle', r.lifecycle::text,
          'request_source', r.request_source,
          'mission_id', m.id,
          'mission_status', m.status::text,
          'created_at', r.created_at,
          'updated_at', r.updated_at,
          'offers', coalesce((
            select jsonb_agg(jsonb_build_object(
              'id', o.id,
              'vendor_profile_id', o.vendor_profile_id,
              'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
              'verification_tiers', to_jsonb(vp.verification_tiers),
              'amount_minor', o.amount_minor,
              'currency', o.currency,
              'message', coalesce(o.message, ''),
              'status', o.status::text,
              'rank_reason', o.rank_reason,
              'created_at', o.created_at
            ) order by o.created_at)
            from public.offers o
            join public.vendor_profiles vp on vp.id = o.vendor_profile_id
            where o.mission_id = m.id
          ), '[]'::jsonb),
          'quotes', coalesce((
            select jsonb_agg(jsonb_build_object(
              'id', q.id,
              'vendor_profile_id', q.vendor_profile_id,
              'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
              'amount_minor', q.amount_minor,
              'currency', q.currency,
              'kind', q.kind,
              'status', q.status,
              'message', coalesce(q.message, ''),
              'created_by_channel', q.created_by_channel,
              'created_at', q.created_at
            ) order by q.created_at)
            from public.quotes q
            join public.vendor_profiles vp on vp.id = q.vendor_profile_id
            where q.request_id = r.id
              and q.status not in ('draft', 'withdrawn')
          ), '[]'::jsonb),
          'booking', (
            select jsonb_build_object(
              'id', b.id,
              'offer_id', b.offer_id,
              'vendor_profile_id', b.vendor_profile_id,
              'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
              'status', b.status::text,
              'total_minor', b.total_minor,
              'currency', b.currency,
              'created_at', b.created_at
            )
            from public.bookings b
            join public.vendor_profiles vp on vp.id = b.vendor_profile_id
            where b.mission_id = m.id
            order by b.created_at desc
            limit 1
          )
        ) as item
      from public.requests r
      left join public.missions m on m.request_id = r.id
      where r.buyer_user_id = v_uid
         or (
           r.whatsapp_identity_id is not null
           and exists (
             select 1 from public.whatsapp_identities wi
              where wi.id = r.whatsapp_identity_id
                and wi.user_id = v_uid
           )
         )
    ) q;

  return v_rows;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Richer conversation list for the Messages tab
-- ---------------------------------------------------------------------------
create or replace function public.conversation_list_for_me()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if auth.uid() is null and not public.is_admin() then
    return '[]'::jsonb;
  end if;

  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.updated_at desc), '[]'::jsonb)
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
          when 'buyer_concierge' then 'AskAlert assistant'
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
        order by m.seq desc
        limit 1
      ) as last_body,
      (
        select m.created_at
        from public.messages m
        where m.conversation_id = c.id
        order by m.seq desc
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
      ) as last_read_seq
    from public.conversations c
    left join public.requests r on r.id = c.request_id
    where public.conversation_user_is_participant(c.id)
  ) t;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Participant check: also match linked WhatsApp identity.user_id
-- ---------------------------------------------------------------------------
create or replace function public.conversation_user_is_participant(
  p_conversation_id uuid,
  p_user_id uuid default auth.uid()
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.is_admin()
    or exists (
      select 1
      from public.conversation_participants cp
      left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
      where cp.conversation_id = p_conversation_id
        and (
          cp.user_id = p_user_id
          or vp.user_id = p_user_id
          or (
            cp.whatsapp_identity_id is not null
            and exists (
              select 1
              from public.whatsapp_identities wi
              where wi.id = cp.whatsapp_identity_id
                and (
                  wi.user_id = p_user_id
                  or exists (
                    select 1 from public.profiles pr
                     where pr.id = p_user_id
                       and pr.phone_e164 is not null
                       and pr.phone_e164 = wi.phone_e164
                  )
                )
            )
          )
        )
    );
$$;

-- ---------------------------------------------------------------------------
-- 5. Attach thread message(s) into the hub (used by process-jobs)
--    Pass p_message_id null to attach every unbound message on the thread.
-- ---------------------------------------------------------------------------
create or replace function public.conversation_attach_thread_message(
  p_thread_id uuid,
  p_message_id uuid default null,
  p_identity_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_thread public.threads%rowtype;
  v_request_id uuid;
  v_conversation_id uuid;
  v_ensured jsonb;
  v_attached int := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_admin() then
    if auth.uid() is not null then
      raise exception 'forbidden';
    end if;
  end if;

  select * into v_thread from public.threads where id = p_thread_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_thread');
  end if;

  if p_message_id is not null and not exists (
    select 1 from public.messages where id = p_message_id
  ) then
    return jsonb_build_object('ok', false, 'reason', 'no_message');
  end if;

  if v_thread.request_id is not null and length(trim(v_thread.request_id)) > 0 then
    begin
      v_request_id := v_thread.request_id::uuid;
    exception when others then
      v_request_id := null;
    end;
  end if;

  select cb.conversation_id into v_conversation_id
    from public.channel_bindings cb
   where cb.channel = 'whatsapp' and cb.external_id = p_thread_id::text
   limit 1;

  if v_conversation_id is null and v_request_id is not null then
    v_ensured := public.conversation_ensure_buyer_concierge(v_request_id);
    v_conversation_id := (v_ensured ->> 'conversation_id')::uuid;
  end if;

  if v_conversation_id is null then
    return jsonb_build_object('ok', false, 'reason', 'no_conversation');
  end if;

  -- Keep buyer participant in sync when the WA identity later links to a user.
  if p_identity_id is not null then
    insert into public.conversation_participants (
      conversation_id, participant_key, role, whatsapp_identity_id, channel_preference
    )
    values (
      v_conversation_id,
      'wa:' || p_identity_id::text,
      'buyer',
      p_identity_id,
      'whatsapp'
    )
    on conflict do nothing;

    update public.conversation_participants cp
       set user_id = wi.user_id
      from public.whatsapp_identities wi
     where cp.conversation_id = v_conversation_id
       and cp.whatsapp_identity_id = p_identity_id
       and wi.id = p_identity_id
       and wi.user_id is not null
       and cp.user_id is distinct from wi.user_id;
  end if;

  insert into public.channel_bindings (conversation_id, channel, external_id, thread_id, metadata)
  values (
    v_conversation_id,
    'whatsapp',
    p_thread_id::text,
    p_thread_id,
    jsonb_build_object('attached', true)
  )
  on conflict (channel, external_id) do update
    set conversation_id = excluded.conversation_id,
        thread_id = excluded.thread_id;

  if p_message_id is not null then
    update public.messages
       set conversation_id = v_conversation_id
     where id = p_message_id
       and (conversation_id is null or conversation_id = v_conversation_id);
    get diagnostics v_attached = row_count;
  else
    update public.messages
       set conversation_id = v_conversation_id
     where thread_id = p_thread_id
       and conversation_id is null;
    get diagnostics v_attached = row_count;
  end if;

  return jsonb_build_object(
    'ok', true,
    'conversation_id', v_conversation_id,
    'message_id', p_message_id,
    'attached', v_attached
  );
end;
$$;

revoke all on function public.conversation_attach_thread_message(uuid, uuid, uuid) from public;
grant execute on function public.conversation_attach_thread_message(uuid, uuid, uuid) to service_role;
