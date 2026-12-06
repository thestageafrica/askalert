-- Fix WhatsApp → in-app request/chat/lead parity (Prompt 81/84 follow-up).
-- 1. Rebind the open WA thread to the request's concierge chat (stop merging asks).
-- 2. buyer_list/get see phone-matched WA asks the same way chats do.
-- 3. Claim merges buyer_user_id; insert trigger fills it from linked WA identity.
-- 4. In-app vendor leads still land when requests.leads_live is off; WhatsApp stays gated.
-- Down: supabase/rollbacks/20260383000001_wa_request_hub_parity_fix.down.sql

-- ---------------------------------------------------------------------------
-- Shared ownership helper (list + get stay in sync with conversation participants)
-- ---------------------------------------------------------------------------
create or replace function public.buyer_owns_request(p_request_id uuid, p_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    p_user_id is not null
    and exists (
      select 1
      from public.requests r
      where r.id = p_request_id
        and (
          r.buyer_user_id = p_user_id
          or (
            r.whatsapp_identity_id is not null
            and exists (
              select 1
              from public.whatsapp_identities wi
              where wi.id = r.whatsapp_identity_id
                and (
                  wi.user_id = p_user_id
                  or exists (
                    select 1
                    from public.profiles pr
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

revoke all on function public.buyer_owns_request(uuid, uuid) from public;
grant execute on function public.buyer_owns_request(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- buyer_list_requests: phone match parity with conversation_user_is_participant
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
      where public.buyer_owns_request(r.id, v_uid)
    ) q;

  return v_rows;
end;
$$;

-- ---------------------------------------------------------------------------
-- buyer_get_request: same ownership rule
-- ---------------------------------------------------------------------------
create or replace function public.buyer_get_request(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  if not public.buyer_owns_request(p_request_id, v_uid) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  select jsonb_build_object(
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
        'offer_id', q.offer_id,
        'vendor_profile_id', q.vendor_profile_id,
        'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
        'verification_tiers', to_jsonb(vp.verification_tiers),
        'kind', q.kind,
        'amount_minor', q.amount_minor,
        'currency', q.currency,
        'breakdown', q.breakdown,
        'message', coalesce(q.message, ''),
        'status', q.status,
        'revision', q.revision,
        'valid_until', q.valid_until,
        'created_by_channel', q.created_by_channel,
        'created_at', q.created_at
      ) order by q.created_at)
      from public.quotes q
      join public.vendor_profiles vp on vp.id = q.vendor_profile_id
      where q.request_id = r.id
        and q.status in ('sent', 'viewed', 'countered', 'accepted')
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
  )
  into v_row
  from public.requests r
  left join public.missions m on m.request_id = r.id
  where r.id = p_request_id;

  if v_row is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- Attach: always prefer threads.request_id concierge; re-home recent capture msgs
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
  v_previous_conversation_id uuid;
  v_ensured jsonb;
  v_attached int := 0;
  v_request_created_at timestamptz;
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

  select cb.conversation_id into v_previous_conversation_id
    from public.channel_bindings cb
   where cb.channel = 'whatsapp' and cb.external_id = p_thread_id::text
   limit 1;

  -- Prompt 84: one buyer_concierge per request. The open WA thread must follow
  -- threads.request_id, not stay stuck on the first ask's conversation.
  if v_request_id is not null then
    v_ensured := public.conversation_ensure_buyer_concierge(v_request_id);
    v_conversation_id := (v_ensured ->> 'conversation_id')::uuid;
    select created_at into v_request_created_at
      from public.requests where id = v_request_id;
  else
    v_conversation_id := v_previous_conversation_id;
  end if;

  if v_conversation_id is null then
    return jsonb_build_object('ok', false, 'reason', 'no_conversation');
  end if;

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
    jsonb_build_object('attached', true, 'request_id', v_request_id)
  )
  on conflict (channel, external_id) do update
    set conversation_id = excluded.conversation_id,
        thread_id = excluded.thread_id,
        metadata = excluded.metadata;

  if p_message_id is not null then
    update public.messages
       set conversation_id = v_conversation_id
     where id = p_message_id
       and (
         conversation_id is null
         or conversation_id = v_conversation_id
         or (
           v_previous_conversation_id is not null
           and conversation_id = v_previous_conversation_id
           and v_previous_conversation_id is distinct from v_conversation_id
         )
       );
    get diagnostics v_attached = row_count;
  else
    -- Unbound messages always move. When the thread switched requests, also
    -- re-home recent capture taps that landed on the previous concierge chat.
    update public.messages
       set conversation_id = v_conversation_id
     where thread_id = p_thread_id
       and (
         conversation_id is null
         or (
           v_previous_conversation_id is not null
           and conversation_id = v_previous_conversation_id
           and v_previous_conversation_id is distinct from v_conversation_id
           and v_request_created_at is not null
           and created_at >= v_request_created_at - interval '2 hours'
           and created_at <= v_request_created_at + interval '5 minutes'
         )
       );
    get diagnostics v_attached = row_count;
  end if;

  return jsonb_build_object(
    'ok', true,
    'conversation_id', v_conversation_id,
    'previous_conversation_id', v_previous_conversation_id,
    'request_id', v_request_id,
    'message_id', p_message_id,
    'attached', v_attached
  );
end;
$$;

revoke all on function public.conversation_attach_thread_message(uuid, uuid, uuid) from public;
grant execute on function public.conversation_attach_thread_message(uuid, uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- claim_whatsapp_identity_for_user: merge WA-only requests onto the account
-- ---------------------------------------------------------------------------
create or replace function public.claim_whatsapp_identity_for_user(
  p_user_id uuid,
  p_phone_e164 text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_identity_id uuid;
  v_buyer_id uuid;
begin
  if p_phone_e164 is null or p_phone_e164 !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'invalid_phone_e164';
  end if;

  update public.whatsapp_identities wi
  set
    user_id = p_user_id,
    updated_at = timezone('utc', now())
  where wi.phone_e164 = p_phone_e164
    and (wi.user_id is null or wi.user_id = p_user_id)
  returning wi.id into v_identity_id;

  if v_identity_id is null then
    return null;
  end if;

  update public.whatsapp_buyers
  set
    claimed_user_id = p_user_id,
    claimed_at = timezone('utc', now()),
    updated_at = timezone('utc', now())
  where whatsapp_identity_id = v_identity_id
    and (claimed_user_id is null or claimed_user_id = p_user_id)
  returning id into v_buyer_id;

  update public.requests
     set buyer_user_id = p_user_id
   where buyer_user_id is null
     and (
       whatsapp_identity_id = v_identity_id
       or (v_buyer_id is not null and whatsapp_buyer_id = v_buyer_id)
     );

  -- Keep hub participants readable after claim.
  update public.conversation_participants cp
     set user_id = p_user_id
    where cp.whatsapp_identity_id = v_identity_id
      and cp.user_id is distinct from p_user_id;

  update public.profiles
  set
    phone_e164 = coalesce(phone_e164, p_phone_e164),
    phone_verified_at = coalesce(phone_verified_at, timezone('utc', now())),
    updated_at = timezone('utc', now())
  where id = p_user_id;

  insert into public.consents (user_id, type, version, granted, granted_at, source)
  select
    p_user_id,
    c.type,
    c.version,
    c.granted,
    c.granted_at,
    'whatsapp_claim'
  from public.whatsapp_identity_consents c
  where c.identity_id = v_identity_id
  on conflict (user_id, type, version) do nothing;

  return v_identity_id;
end;
$$;

revoke all on function public.claim_whatsapp_identity_for_user(uuid, text) from public;
grant execute on function public.claim_whatsapp_identity_for_user(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Fill buyer_user_id from linked WhatsApp identity on insert (no full RPC rewrite)
-- ---------------------------------------------------------------------------
create or replace function public.requests_fill_buyer_from_identity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if NEW.buyer_user_id is null and NEW.whatsapp_identity_id is not null then
    select wi.user_id into NEW.buyer_user_id
      from public.whatsapp_identities wi
     where wi.id = NEW.whatsapp_identity_id
       and wi.user_id is not null;
  end if;
  return NEW;
end;
$$;

drop trigger if exists requests_fill_buyer_from_identity_trg on public.requests;
create trigger requests_fill_buyer_from_identity_trg
before insert on public.requests
for each row
execute function public.requests_fill_buyer_from_identity();

-- ---------------------------------------------------------------------------
-- In-app leads land even when WhatsApp outreach is not live
-- ---------------------------------------------------------------------------
create or replace function public.request_deliver_match_lead(
  p_match_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match public.request_matches;
  v_r public.requests;
  v_m public.missions;
  v_settings jsonb := public.request_outreach_settings();
  v_daily_cap integer;
  v_sent_today integer;
  v_identity uuid;
  v_lead jsonb;
  v_lead_id uuid;
  v_payload jsonb;
  v_ref text;
  v_summary text;
  v_wa_live boolean := public.requests_leads_live();
begin
  select * into v_match from public.request_matches where id = p_match_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_match');
  end if;
  if v_match.status <> 'selected' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'status', v_match.status);
  end if;

  select * into v_r from public.requests where id = v_match.request_id;
  select * into v_m from public.missions where id = v_match.mission_id;

  v_daily_cap := greatest(coalesce((v_settings->>'dailyLeadCap')::int, 20), 1);
  select count(*)::int into v_sent_today
    from public.vendor_leads l
   where l.vendor_profile_id = v_match.vendor_profile_id
     and l.created_at >= date_trunc('day', timezone('utc', now()));
  if v_sent_today >= v_daily_cap then
    return jsonb_build_object(
      'ok', false,
      'reason', 'daily_cap',
      'sentToday', v_sent_today,
      'cap', v_daily_cap
    );
  end if;

  select vwl.identity_id into v_identity
    from public.vendor_whatsapp_links vwl
   where vwl.vendor_profile_id = v_match.vendor_profile_id
     and coalesce(vwl.alerts_paused, false) = false
   limit 1;

  v_summary := coalesce(
    nullif(btrim(v_r.need_payload->>'summary'), ''),
    nullif(btrim(v_r.need_payload->>'title'), ''),
    'New AskAlert request'
  );
  v_payload := public.request_sanitize_lead_payload(jsonb_build_object(
    'summary', v_summary,
    'categorySlug', v_r.category_slug,
    'areaSlug', v_r.area_slug,
    'budgetMinMinor', v_r.budget_min_minor,
    'budgetMaxMinor', v_r.budget_max_minor,
    'currency', coalesce(v_r.currency, 'NGN'),
    'deadline', v_m.expires_at,
    'requestId', v_r.id,
    'matchRank', v_match.rank,
    'wave', v_match.wave,
    'instantQuoteEligible', v_match.instant_quote_eligible,
    'instantQuoteAmountMinor', v_match.instant_quote_amount_minor,
    'photos', coalesce(v_r.need_payload->'attachments', '[]'::jsonb),
    'transcript', v_r.need_payload->>'transcript'
  ));

  v_ref := 'lead:' || v_match.request_id::text || ':' || v_match.vendor_profile_id::text;
  v_lead := public.create_vendor_lead(
    v_match.vendor_profile_id,
    case when v_wa_live then v_identity else null end,
    v_ref,
    v_payload,
    v_match.mission_id,
    v_match.request_id,
    coalesce(v_m.expires_at, timezone('utc', now()) + interval '24 hours')
  );
  v_lead_id := (v_lead->>'lead_id')::uuid;

  update public.vendor_leads
     set status = 'sent',
         updated_at = timezone('utc', now())
   where id = v_lead_id
     and status = 'pending_send';

  update public.request_matches
     set status = 'contacted', updated_at = timezone('utc', now())
   where id = v_match.id;

  update public.mission_candidates
     set status = 'contacted', contacted_at = timezone('utc', now())
   where mission_id = v_match.mission_id
     and vendor_profile_id = v_match.vendor_profile_id
     and status = 'selected';

  insert into public.notifications (user_id, event_type, title, body, url, data)
  values (
    v_match.vendor_user_id::text,
    'vendor_lead',
    'New lead',
    left(v_summary, 120),
    '/vendor/leads/',
    jsonb_build_object(
      'request_id', v_match.request_id,
      'lead_id', v_lead_id,
      'channel', 'in_app'
    )
  );

  insert into public.lead_delivery_attempts (
    lead_id, request_id, vendor_profile_id, channel, status, reason, details
  ) values (
    v_lead_id, v_match.request_id, v_match.vendor_profile_id,
    'in_app', 'sent', 'notification',
    jsonb_build_object('wave', v_match.wave, 'rank', v_match.rank)
  );

  if v_wa_live and v_identity is not null then
    insert into public.lead_delivery_attempts (
      lead_id, request_id, vendor_profile_id, channel, status, reason, details
    ) values (
      v_lead_id, v_match.request_id, v_match.vendor_profile_id,
      'whatsapp', 'attempted', 'queued_for_outbox',
      jsonb_build_object('identityId', v_identity)
    );
  elsif not v_wa_live then
    insert into public.lead_delivery_attempts (
      lead_id, request_id, vendor_profile_id, channel, status, reason, details
    ) values (
      v_lead_id, v_match.request_id, v_match.vendor_profile_id,
      'whatsapp', 'skipped', 'leads_not_live',
      jsonb_build_object('message', 'In-app lead created; WhatsApp outreach gated')
    );
  end if;

  perform public.request_record_event(
    v_match.request_id, 'lead_sent', 'system', null,
    jsonb_build_object(
      'leadId', v_lead_id,
      'vendorProfileId', v_match.vendor_profile_id,
      'wave', v_match.wave,
      'channel', case
        when v_wa_live and v_identity is not null then 'in_app+whatsapp'
        else 'in_app'
      end,
      'whatsappLive', v_wa_live
    )
  );

  return jsonb_build_object(
    'ok', true,
    'live', true,
    'whatsappLive', v_wa_live,
    'leadId', v_lead_id,
    'wave', v_match.wave,
    'whatsappIdentity', case when v_wa_live then v_identity else null end
  );
end;
$$;

revoke all on function public.request_deliver_match_lead(uuid) from public, anon, authenticated;
grant execute on function public.request_deliver_match_lead(uuid) to service_role;
