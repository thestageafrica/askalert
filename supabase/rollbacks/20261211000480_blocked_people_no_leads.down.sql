-- Takes back migration 480. Blocks themselves stay; only their effect on leads and quotes goes.
drop trigger if exists chat_blocks_stop_waiting on public.chat_blocks;
drop trigger if exists quotes_people_block on public.quotes;
drop function if exists public.chat_blocks_stop_waiting();
drop function if exists public.quotes_people_block();


CREATE OR REPLACE FUNCTION public.request_run_matching(p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_r public.requests;
  v_m public.missions;
  v_settings jsonb := public.request_outreach_settings();
  v_cap integer;
  v_top integer;
  v_min_required integer;
  v_wave1 integer;
  v_wave2 integer;
  v_rank integer := 0;
  v_matched integer := 0;
  v_service text;
  v_qty integer := 1;
  v_type text;
  v_cand record;
  v_quote jsonb;
  v_score numeric;
  v_reasons jsonb;
  v_wave integer;
  v_recent integer;
begin
  select * into v_r from public.requests where id = p_request_id for update;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  select * into v_m from public.missions where request_id = p_request_id for update;
  if not found then
    raise exception 'no_mission' using errcode = 'P0002';
  end if;

  -- Idempotent rematch: clear previous selected matches that were never contacted.
  delete from public.request_matches
   where request_id = p_request_id and status = 'selected';

  v_cap := public.request_vendor_cap(v_r.buyer_user_id);
  v_top := greatest(1, least(coalesce(v_m.top_n, 4), v_cap));
  v_wave1 := greatest(1, least(coalesce((v_settings->>'wave1Size')::int, 3), v_top));
  v_wave2 := greatest(0, least(coalesce((v_settings->>'wave2Size')::int, 3), greatest(v_top - v_wave1, 0)));
  v_min_required := case when v_top >= 2 then least(3, v_top) else 2 end;

  select ri.service_slug, ri.quantity
    into v_service, v_qty
    from public.request_items ri
   where ri.request_id = p_request_id
   order by ri.sort_order, ri.created_at
   limit 1;
  v_type := nullif(btrim(coalesce(v_r.need_payload->>'typeSlug', '')), '');

  for v_cand in
    select
      vp.id as vendor_profile_id,
      vp.user_id as vendor_user_id,
      vp.instant_quote_opt_in,
      coalesce(
        (
          select avg(nullif(l.payload->>'responseScore', '')::numeric)
            from public.vendor_leads l
           where l.vendor_profile_id = vp.id
             and l.created_at > timezone('utc', now()) - interval '90 days'
        ),
        0.7
      ) as response_score,
      (
        select count(*)::int
          from public.vendor_leads l
         where l.vendor_profile_id = vp.id
           and l.created_at > timezone('utc', now()) - interval '7 days'
      ) as recent_leads
      from public.vendor_profiles vp
     where vp.status = 'approved'
       and v_r.category_slug = any (vp.category_slugs)
       and public.vendor_covers_request_area(vp.area_slugs, v_r.area_slug)
       and not exists (
         select 1 from public.request_matches rm
          where rm.request_id = p_request_id
            and rm.vendor_profile_id = vp.id
            and rm.status in ('contacted', 'nudged', 'responded', 'declined', 'ignored')
       )
       -- Soft exclude recently declined / unresponsive on other asks
       and not exists (
         select 1 from public.vendor_leads l
          where l.vendor_profile_id = vp.id
            and l.status = 'declined'
            and l.created_at > timezone('utc', now()) - interval '7 days'
       )
     order by recent_leads asc, vp.created_at asc
  loop
    v_quote := public.request_compute_instant_quote(v_cand.vendor_profile_id, v_service, v_qty);
    v_score := round(
      (0.35 * case when (v_quote->>'eligible')::boolean then 1 else 0.55 end) +
      (0.25 * least(greatest(coalesce(v_cand.response_score, 0.7), 0), 1)) +
      (0.25 * 0.85) + -- proximity proxy once coverage passed
      (0.15 * 0.8),
      4
    );
    -- Fairness: nudge score down slightly when the vendor already got many leads this week.
    v_recent := coalesce(v_cand.recent_leads, 0);
    v_score := greatest(v_score - (v_recent * 0.01), 0);

    v_reasons := jsonb_build_array(
      jsonb_build_object('code', 'approved'),
      jsonb_build_object('code', 'category', 'detail', v_r.category_slug),
      jsonb_build_object('code', 'coverage', 'detail', v_r.area_slug),
      jsonb_build_object('code', case when (v_quote->>'eligible')::boolean then 'instant_quote' else 'custom_quote' end)
    );
    if v_type is not null then
      v_reasons := v_reasons || jsonb_build_array(jsonb_build_object('code', 'type', 'detail', v_type));
    end if;
    if v_service is not null then
      v_reasons := v_reasons || jsonb_build_array(jsonb_build_object('code', 'service', 'detail', v_service));
    end if;

    v_rank := v_rank + 1;
    if v_rank > v_top then
      exit;
    end if;
    v_wave := case when v_rank <= v_wave1 then 1 else 2 end;

    insert into public.request_matches (
      request_id, mission_id, vendor_profile_id, vendor_user_id,
      rank, wave, match_score, reasons,
      instant_quote_eligible, instant_quote_amount_minor, status
    )
    values (
      p_request_id, v_m.id, v_cand.vendor_profile_id, v_cand.vendor_user_id,
      v_rank, v_wave, v_score, v_reasons,
      coalesce((v_quote->>'eligible')::boolean, false)
        and coalesce(v_cand.instant_quote_opt_in, false),
      case when coalesce(v_cand.instant_quote_opt_in, false)
            and coalesce((v_quote->>'eligible')::boolean, false)
           then (v_quote->>'amountMinor')::int
           else null end,
      'selected'
    )
    on conflict (request_id, vendor_profile_id) do update
      set rank = excluded.rank,
          wave = excluded.wave,
          match_score = excluded.match_score,
          reasons = excluded.reasons,
          instant_quote_eligible = excluded.instant_quote_eligible,
          instant_quote_amount_minor = excluded.instant_quote_amount_minor,
          updated_at = timezone('utc', now());

    insert into public.mission_candidates (
      mission_id, vendor_profile_id, vendor_user_id, status, match_score
    )
    values (
      v_m.id, v_cand.vendor_profile_id, v_cand.vendor_user_id, 'selected', v_score
    )
    on conflict (mission_id, vendor_profile_id) do update
      set match_score = excluded.match_score,
          updated_at = timezone('utc', now())
    where mission_candidates.status = 'selected';

    v_matched := v_matched + 1;
  end loop;

  update public.missions
     set matched_count = v_matched,
         top_n = v_top
   where id = v_m.id;

  perform public.request_record_event(
    p_request_id, 'matched', 'system', null,
    jsonb_build_object(
      'matchedCount', v_matched,
      'topN', v_top,
      'wave1Size', v_wave1,
      'wave2Size', v_wave2
    )
  );

  if v_matched = 0 then
    perform public.request_log_unmet_demand(p_request_id, 0, v_min_required);
    -- Escalate only when leads are live; otherwise keep MATCHING so create paths stay stable offline.
    if public.requests_leads_live() then
      update public.requests
         set lifecycle = 'NEEDS_ADMIN'
       where id = p_request_id
         and lifecycle is distinct from 'NEEDS_ADMIN';
      perform public.request_record_event(
        p_request_id, 'admin_action', 'system', null,
        jsonb_build_object('reason', 'no_matches', 'from', 'MATCHING')
      );
      return jsonb_build_object(
        'ok', true, 'matched', 0, 'unmet', true, 'lifecycle', 'NEEDS_ADMIN'
      );
    end if;
    return jsonb_build_object(
      'ok', true, 'matched', 0, 'unmet', true, 'lifecycle', 'MATCHING', 'live', false
    );
  end if;

  if v_matched < v_min_required then
    perform public.request_log_unmet_demand(p_request_id, v_matched, v_min_required);
  end if;

  return jsonb_build_object(
    'ok', true,
    'matched', v_matched,
    'topN', v_top,
    'wave1Size', v_wave1,
    'wave2Size', v_wave2,
    'unmet', v_matched < v_min_required
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.request_deliver_match_lead_pre41(p_match_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  v_ent jsonb;
  v_wa_allowed boolean := false;
  v_opt_in boolean := false;
  v_instant jsonb := null;
  v_wa jsonb := null;
  v_fallback jsonb := null;
  v_wa_reason text := null;
  v_qty integer := 1;
  v_service text;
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

  select coalesce(vp.instant_quote_opt_in, false) into v_opt_in
    from public.vendor_profiles vp
   where vp.id = v_match.vendor_profile_id;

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

  -- In-app lead delivery is NOT metered.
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

  -- WhatsApp: gated by requests.leads_live; metered; real outbox enqueue.
  if v_wa_live and v_identity is not null and v_match.vendor_user_id is not null then
    v_ent := public.consume_entitlement(
      v_match.vendor_user_id::uuid,
      'vendor',
      'whatsapp_lead_alert',
      jsonb_build_object(
        'kind', 'lead_alert',
        'request_id', v_match.request_id::text,
        'lead_id', v_lead_id::text
      ),
      'wa_lead_alert:' || v_lead_id::text
    );
    v_wa_allowed := coalesce(v_ent->>'outcome', '') in ('allow', 'warn');
  end if;

  if v_wa_live and v_identity is not null and v_wa_allowed then
    begin
      v_qty := greatest(
        coalesce(
          nullif((v_r.need_payload #>> '{items,0,quantity}'), '')::int,
          nullif((v_r.need_payload #>> '{structured,items,0,quantity}'), '')::int,
          1
        ),
        1
      );
    exception when others then
      v_qty := 1;
    end;
    v_service := coalesce(
      nullif(v_r.need_payload #>> '{items,0,serviceSlug}', ''),
      nullif(v_r.need_payload #>> '{structured,items,0,serviceSlug}', ''),
      v_r.category_slug
    );

    v_wa := public.request_enqueue_vendor_lead_whatsapp(
      v_lead_id,
      v_identity,
      v_ref,
      v_summary,
      coalesce(v_service, v_r.category_slug),
      v_r.area_slug,
      v_qty
    );

    if coalesce((v_wa->>'ok')::boolean, false) then
      insert into public.lead_delivery_attempts (
        lead_id, request_id, vendor_profile_id, channel, status, reason, details
      ) values (
        v_lead_id, v_match.request_id, v_match.vendor_profile_id,
        'whatsapp', 'sent',
        case when v_wa->>'mode' = 'interactive' then 'interactive_enqueued' else 'template_enqueued' end,
        jsonb_build_object(
          'identityId', v_identity,
          'outboxId', v_wa->>'outboxId',
          'mode', v_wa->>'mode',
          'windowOpen', v_wa->'windowOpen',
          'entitlement', v_ent
        )
      );
    else
      v_wa_reason := coalesce(v_wa->>'reason', 'enqueue_failed');
      insert into public.lead_delivery_attempts (
        lead_id, request_id, vendor_profile_id, channel, status, reason, details
      ) values (
        v_lead_id, v_match.request_id, v_match.vendor_profile_id,
        'whatsapp', 'failed', v_wa_reason,
        jsonb_build_object('identityId', v_identity, 'entitlement', v_ent, 'enqueue', v_wa)
      );
      v_fallback := public.request_lead_channel_fallbacks(
        v_lead_id, v_match.request_id, v_match.vendor_profile_id,
        v_match.vendor_user_id::text, v_summary, v_wa_reason
      );
    end if;
  elsif v_wa_live and v_identity is not null and not v_wa_allowed then
    v_wa_reason := 'entitlement_blocked';
    insert into public.lead_delivery_attempts (
      lead_id, request_id, vendor_profile_id, channel, status, reason, details
    ) values (
      v_lead_id, v_match.request_id, v_match.vendor_profile_id,
      'whatsapp', 'skipped', v_wa_reason,
      jsonb_build_object('entitlement', v_ent)
    );
    v_fallback := public.request_lead_channel_fallbacks(
      v_lead_id, v_match.request_id, v_match.vendor_profile_id,
      v_match.vendor_user_id::text, v_summary, v_wa_reason
    );
  elsif not v_wa_live then
    insert into public.lead_delivery_attempts (
      lead_id, request_id, vendor_profile_id, channel, status, reason, details
    ) values (
      v_lead_id, v_match.request_id, v_match.vendor_profile_id,
      'whatsapp', 'skipped', 'leads_not_live',
      jsonb_build_object('message', 'In-app lead created; WhatsApp outreach gated')
    );
  elsif v_identity is null then
    insert into public.lead_delivery_attempts (
      lead_id, request_id, vendor_profile_id, channel, status, reason, details
    ) values (
      v_lead_id, v_match.request_id, v_match.vendor_profile_id,
      'whatsapp', 'skipped', 'no_whatsapp_link',
      jsonb_build_object('whatsappLive', v_wa_live)
    );
  end if;

  -- Instant quote when rate card fits and vendor opted in (restored from P83).
  if v_match.instant_quote_eligible
     and v_opt_in
     and v_match.instant_quote_amount_minor is not null then
    begin
      v_instant := public.vendor_send_quote_internal(
        v_lead_id,
        'instant',
        v_match.instant_quote_amount_minor,
        '{}'::jsonb,
        'Instant quote from your rate card',
        null,
        24,
        'system',
        v_match.vendor_user_id
      );
    exception when others then
      v_instant := jsonb_build_object('ok', false, 'error', 'instant_quote_failed');
    end;
  end if;

  perform public.request_record_event(
    v_match.request_id, 'lead_sent', 'system', null,
    jsonb_build_object(
      'leadId', v_lead_id,
      'vendorProfileId', v_match.vendor_profile_id,
      'wave', v_match.wave,
      'channel', case
        when v_wa_live and v_identity is not null and v_wa_allowed
             and coalesce((v_wa->>'ok')::boolean, false)
          then 'in_app+whatsapp'
        else 'in_app'
      end,
      'whatsappLive', v_wa_live,
      'whatsapp', v_wa,
      'fallback', v_fallback,
      'instantQuote', v_instant
    )
  );

  return jsonb_build_object(
    'ok', true,
    'live', true,
    'whatsappLive', v_wa_live,
    'whatsappMetered', v_wa_allowed,
    'whatsapp', v_wa,
    'fallback', v_fallback,
    'leadId', v_lead_id,
    'wave', v_match.wave,
    'whatsappIdentity', case
      when v_wa_live and v_wa_allowed and coalesce((v_wa->>'ok')::boolean, false)
        then v_identity
      else null
    end,
    'instantQuote', v_instant
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_vendor_lead(p_vendor_profile_id uuid, p_identity_id uuid, p_lead_ref text, p_payload jsonb DEFAULT '{}'::jsonb, p_mission_id uuid DEFAULT NULL::uuid, p_request_id uuid DEFAULT NULL::uuid, p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_id uuid;
  v_status text;
begin
  if not exists (
    select 1 from public.vendor_profiles vp
    where vp.id = p_vendor_profile_id and vp.status::text = 'approved'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'vendor_not_approved');
  end if;

  if p_mission_id is not null then
    select id, status into v_id, v_status
    from public.vendor_leads
    where mission_id = p_mission_id
      and vendor_profile_id = p_vendor_profile_id;
    if v_id is not null then
      return jsonb_build_object('ok', true, 'lead_id', v_id, 'status', v_status, 'idempotent', true);
    end if;
  end if;

  insert into public.vendor_leads (
    mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at
  )
  values (
    p_mission_id,
    p_request_id,
    p_vendor_profile_id,
    p_identity_id,
    p_lead_ref,
    'pending_send',
    public.request_sanitize_lead_payload(coalesce(p_payload, '{}'::jsonb)),
    coalesce(p_expires_at, timezone('utc', now()) + interval '24 hours')
  )
  on conflict (lead_ref) do update
    set payload = excluded.payload,
        updated_at = timezone('utc', now())
  returning id, status into v_id, v_status;

  return jsonb_build_object('ok', true, 'lead_id', v_id, 'status', v_status, 'idempotent', false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_add_request_vendor(p_request_id uuid, p_vendor_profile_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_reason text;
  v_r public.requests;
  v_m public.missions;
  v_vendor public.vendor_profiles;
  v_match_id uuid;
  v_deliver jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_reason := public.request_admin_reason(p_reason, true);

  select * into v_r from public.requests where id = p_request_id;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  select * into v_m from public.missions where request_id = p_request_id for update;
  if not found then
    raise exception 'no_mission' using errcode = '22023';
  end if;
  if v_r.status <> 'active' or v_m.status in ('BOOKED', 'EXPIRED', 'CANCELLED') then
    raise exception 'not_open' using errcode = '22023';
  end if;

  select * into v_vendor from public.vendor_profiles where id = p_vendor_profile_id;
  if not found then
    raise exception 'no_vendor' using errcode = 'P0002';
  end if;
  if v_vendor.status::text <> 'approved' then
    raise exception 'vendor_not_approved' using errcode = '22023';
  end if;
  if exists (select 1 from public.mission_candidates c
             where c.mission_id = v_m.id and c.vendor_profile_id = p_vendor_profile_id) then
    raise exception 'already_candidate' using errcode = '22023';
  end if;

  if not public.requests_leads_live() then
    perform public.request_admin_record(p_request_id, 'add_vendor', 'not_live', v_reason,
      jsonb_build_object('vendor_profile_id', p_vendor_profile_id));
    return jsonb_build_object('ok', true, 'live', false, 'message', 'Leads are not live yet.');
  end if;

  insert into public.mission_candidates (mission_id, vendor_profile_id, vendor_user_id, status, match_score)
  values (v_m.id, p_vendor_profile_id, v_vendor.user_id, 'selected', 1);

  insert into public.request_matches (
    request_id, mission_id, vendor_profile_id, vendor_user_id,
    rank, wave, match_score, reasons, status
  )
  values (
    p_request_id, v_m.id, p_vendor_profile_id, v_vendor.user_id,
    coalesce((select max(rank) from public.request_matches where request_id = p_request_id), 0) + 1,
    1, 1,
    jsonb_build_array(jsonb_build_object('code', 'approved'), jsonb_build_object('code', 'rotated', 'detail', 'admin_add')),
    'selected'
  )
  returning id into v_match_id;

  -- Leave as selected so ops can nudge/deliver; do not auto-contact on manual add.
  v_deliver := jsonb_build_object('ok', true, 'queued', true, 'matchId', v_match_id);

  perform public.request_admin_record(p_request_id, 'add_vendor', 'done', v_reason,
    jsonb_build_object('vendor_profile_id', p_vendor_profile_id, 'match_id', v_match_id));
  return jsonb_build_object('ok', true, 'live', true, 'match_id', v_match_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.vendor_list_leads_pre84()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_profile uuid;
  v_rows jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select vp.id into v_profile
    from public.vendor_profiles vp
   where vp.user_id = v_uid
   order by vp.created_at desc
   limit 1;
  if v_profile is null then
    return '[]'::jsonb;
  end if;

  select coalesce(jsonb_agg(item order by created_at desc), '[]'::jsonb)
    into v_rows
  from (
    select
      l.created_at,
      jsonb_build_object(
        'id', l.id,
        'lead_ref', l.lead_ref,
        'status', l.status,
        'request_id', l.request_id,
        'mission_id', l.mission_id,
        'payload', l.payload,
        'expires_at', l.expires_at,
        'created_at', l.created_at,
        'updated_at', l.updated_at,
        'category_slug', r.category_slug,
        'area_slug', r.area_slug,
        'budget_min_minor', r.budget_min_minor,
        'budget_max_minor', r.budget_max_minor,
        'currency', r.currency,
        'active_quote', (
          select jsonb_build_object(
            'id', q.id,
            'status', q.status,
            'amount_minor', q.amount_minor,
            'kind', q.kind,
            'valid_until', q.valid_until
          )
          from public.quotes q
          where q.lead_id = l.id
            and q.status not in ('withdrawn', 'declined', 'expired')
          order by q.created_at desc
          limit 1
        )
      ) as item
    from public.vendor_leads l
    left join public.requests r on r.id = l.request_id
    where l.vendor_profile_id = v_profile
      and l.status not in ('pending_send', 'withdrawn')
  ) s;

  return coalesce(v_rows, '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.vendor_dashboard_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_profile uuid;
  v_open_leads integer := 0;
  v_quotes_sent integer := 0;
  v_bookings integer := 0;
  v_resp_rate numeric := 0;
  v_accept_rate numeric := 0;
  v_first_response_min numeric;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select vp.id into v_profile
    from public.vendor_profiles vp
   where vp.user_id = v_uid
   order by vp.created_at desc
   limit 1;
  if v_profile is null then
    return '{}'::jsonb;
  end if;

  select count(*)::int into v_open_leads
    from public.vendor_leads l
   where l.vendor_profile_id = v_profile
     and l.status in ('sent', 'viewed');

  select count(*)::int into v_quotes_sent
    from public.quotes q
   where q.vendor_profile_id = v_profile
     and q.status in ('sent', 'viewed', 'countered', 'accepted');

  select count(*)::int into v_bookings
    from public.bookings b
   where b.vendor_profile_id = v_profile;

  select case when count(*) = 0 then 0
              else round(count(*) filter (where status in ('viewed', 'quoted', 'declined'))::numeric / count(*)::numeric, 3)
         end
    into v_resp_rate
    from public.vendor_leads
   where vendor_profile_id = v_profile
     and status <> 'pending_send';

  select case when count(*) = 0 then 0
              else round(count(*) filter (where status = 'accepted')::numeric / count(*)::numeric, 3)
         end
    into v_accept_rate
    from public.quotes
   where vendor_profile_id = v_profile
     and status in ('sent', 'viewed', 'countered', 'accepted', 'withdrawn', 'declined', 'expired');

  select round(
    extract(epoch from (
      min(q.created_at) - min(l.created_at)
    )) / 60.0,
    2
  )
  into v_first_response_min
  from public.vendor_leads l
  join public.quotes q on q.lead_id = l.id
 where l.vendor_profile_id = v_profile;

  return jsonb_build_object(
    'open_leads', v_open_leads,
    'quotes_sent', v_quotes_sent,
    'bookings', v_bookings,
    'response_rate', coalesce(v_resp_rate, 0),
    'acceptance_rate', coalesce(v_accept_rate, 0),
    'time_to_first_quote_minutes', v_first_response_min,
    'outreach_metrics', (select outreach_metrics from public.vendor_profiles where id = v_profile)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.vendor_get_lead_pre38(p_lead_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_lead public.vendor_leads;
  v_row jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_lead from public.vendor_leads where id = p_lead_id;
  if not found then
    raise exception 'lead_not_found' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.vendor_profiles vp
    where vp.id = v_lead.vendor_profile_id and vp.user_id = v_uid
  ) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  if v_lead.status = 'sent' then
    update public.vendor_leads
       set status = 'viewed', updated_at = timezone('utc', now())
     where id = v_lead.id;
    v_lead.status := 'viewed';
  end if;

  select jsonb_build_object(
    'id', l.id,
    'lead_ref', l.lead_ref,
    'status', l.status,
    'request_id', l.request_id,
    'mission_id', l.mission_id,
    'payload', l.payload,
    'expires_at', l.expires_at,
    'created_at', l.created_at,
    'updated_at', l.updated_at,
    'request', (
      select jsonb_build_object(
        'category_slug', r.category_slug,
        'area_slug', r.area_slug,
        'budget_min_minor', r.budget_min_minor,
        'budget_max_minor', r.budget_max_minor,
        'currency', r.currency,
        'need_payload', public.request_sanitize_lead_payload(r.need_payload)
      )
      from public.requests r where r.id = l.request_id
    ),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', ri.id,
        'service_slug', ri.service_slug,
        'quantity', ri.quantity,
        'attributes', ri.attributes
      ) order by ri.sort_order)
      from public.request_items ri
      where ri.request_id = l.request_id
    ), '[]'::jsonb),
    'quotes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id,
        'status', q.status,
        'kind', q.kind,
        'amount_minor', q.amount_minor,
        'breakdown', q.breakdown,
        'message', q.message,
        'revision', q.revision,
        'valid_until', q.valid_until,
        'created_by_channel', q.created_by_channel,
        'created_at', q.created_at,
        'revisions', coalesce((
          select jsonb_agg(jsonb_build_object(
            'revision', qr.revision,
            'amount_minor', qr.amount_minor,
            'breakdown', qr.breakdown,
            'message', qr.message,
            'created_by_channel', qr.created_by_channel,
            'created_at', qr.created_at
          ) order by qr.revision)
          from public.quote_revisions qr
          where qr.quote_id = q.id
        ), '[]'::jsonb)
      ) order by q.created_at desc)
      from public.quotes q
      where q.lead_id = l.id
    ), '[]'::jsonb)
  )
  into v_row
  from public.vendor_leads l
  where l.id = p_lead_id;

  return v_row;
end;
$function$;

CREATE OR REPLACE FUNCTION public.negotiation_propose_counter(p_request_id uuid, p_vendor_profile_id uuid, p_amount_minor integer, p_message text, p_send boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_req public.requests%rowtype;
  v_settings jsonb;
  v_ceiling int;
  v_session public.negotiation_sessions%rowtype;
  v_session_id uuid;
  v_from text;
  v_to text;
  v_quote public.quotes%rowtype;
  v_conv uuid;
  v_send jsonb;
  v_service boolean := coalesce(auth.role(), '') = 'service_role';
begin
  select * into v_req from public.requests where id = p_request_id for update;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;
  if not v_service and (v_uid is null or v_req.buyer_user_id is distinct from v_uid) and not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'bad_amount' using errcode = '22023';
  end if;

  v_settings := public.negotiation_settings_for(p_request_id);
  v_ceiling := (v_settings->>'ceilingMinor')::int;
  if v_ceiling is not null and p_amount_minor > v_ceiling then
    return jsonb_build_object('ok', false, 'code', 'above_ceiling', 'reason', 'Counter exceeds private walk-away limit.');
  end if;
  if p_message ~* '(\+?\d[\d\s-]{7,}\d)|(ceiling|walk-?away|max(?:imum)?\s*(?:price|budget))' then
    return jsonb_build_object('ok', false, 'code', 'leak', 'reason', 'Message blocked by policy.');
  end if;

  select * into v_quote
    from public.quotes
   where request_id = p_request_id
     and vendor_profile_id = p_vendor_profile_id
     and status in ('sent', 'viewed', 'countered')
   order by created_at desc
   limit 1;

  v_session_id := public.negotiation_ensure_session(p_request_id, p_vendor_profile_id, v_quote.id);
  select * into v_session from public.negotiation_sessions where id = v_session_id for update;

  if v_session.state in ('AGREED', 'WITHDRAWN', 'EXPIRED', 'STALLED') then
    return jsonb_build_object('ok', false, 'code', 'closed', 'reason', 'Negotiation is closed or stalled.');
  end if;
  if v_session.round + 1 > coalesce((v_settings->>'maxRounds')::int, 3) then
    return jsonb_build_object('ok', false, 'code', 'round_limit', 'reason', 'Round limit reached.');
  end if;
  if v_session.last_vendor_amount_minor is not null
     and p_amount_minor < greatest(500000, (v_session.last_vendor_amount_minor * 0.4)::int) then
    return jsonb_build_object('ok', false, 'code', 'below_floor', 'reason', 'Counter is unrealistically low.');
  end if;

  v_from := v_session.state;
  v_to := 'COUNTERED';

  update public.negotiation_sessions
     set state = v_to,
         round = round + 1,
         last_buyer_amount_minor = p_amount_minor,
         rounds_without_movement = case
           when last_vendor_amount_minor is not null
                and last_buyer_amount_minor is not null
                and last_buyer_amount_minor = p_amount_minor
             then rounds_without_movement + 1
           else 0
         end
   where id = v_session_id;

  insert into public.negotiation_events (
    session_id, actor, event, from_state, to_state, amount_minor, payload
  )
  values (
    v_session_id,
    case when v_service then 'agent' else 'buyer' end,
    'buyer_counter',
    v_from,
    v_to,
    p_amount_minor,
    jsonb_build_object('message', left(trim(p_message), 500))
  );

  if p_send then
    select c.id into v_conv
      from public.conversations c
     where c.request_id = p_request_id and c.kind = 'buyer_vendor'
       and exists (
         select 1 from public.conversation_participants cp
          where cp.conversation_id = c.id
            and cp.vendor_profile_id = p_vendor_profile_id
       )
     limit 1;
    if v_conv is not null and coalesce(auth.role(), '') = 'service_role' then
      v_send := public.conversation_send(v_conv, left(trim(p_message), 4096), 'in_app', 'agent');
    end if;
  end if;

  insert into public.agent_decisions (
    request_id, conversation_id, user_id, role, mode, outcome,
    model, input_tokens, output_tokens, flags, summary, metadata
  )
  values (
    p_request_id,
    v_conv,
    v_req.buyer_user_id,
    'negotiator',
    coalesce(v_req.need_payload->>'involvement', 'assist'),
    case when p_send then 'replied' else 'suggestion' end,
    'rules',
    0, 0, '[]'::jsonb,
    left(format('Counter %s kobo', p_amount_minor), 240),
    jsonb_build_object('session_id', v_session_id, 'amount_minor', p_amount_minor)
  );

  return jsonb_build_object(
    'ok', true,
    'session_id', v_session_id,
    'state', v_to,
    'amount_minor', p_amount_minor,
    'requires_approval', not p_send,
    'sent', v_send
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.request_cancel(p_request_id uuid, p_actor uuid, p_channel text, p_reason text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_req public.requests;
  v_mission public.missions;
  v_quotes integer := 0;
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
begin
  select * into v_req from public.requests where id = p_request_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_req.status in ('cancelled', 'closed') or v_req.lifecycle in ('CANCELLED', 'CLOSED', 'COMPLETED') then
    raise exception 'already_closed' using errcode = '22023';
  end if;

  select * into v_mission from public.missions where request_id = p_request_id;
  if found and v_mission.status = 'BOOKED' then
    raise exception 'already_booked' using errcode = '22023';
  end if;
  if v_req.lifecycle in ('BOOKED', 'IN_PROGRESS') then
    raise exception 'already_booked' using errcode = '22023';
  end if;

  select public.request_count_open_quotes(p_request_id) into v_quotes;

  if v_quotes > 0 and v_mission.id is not null then
    update public.offers
       set status = 'declined'
     where mission_id = v_mission.id and status = 'pending';
    update public.quotes
       set status = 'withdrawn', updated_at = timezone('utc', now())
     where request_id = p_request_id
       and status in ('draft', 'sent', 'viewed', 'countered');
    update public.vendor_leads
       set status = 'withdrawn'
     where request_id = p_request_id and status in ('pending_send', 'sent', 'viewed');
  end if;

  update public.requests
     set status = 'cancelled',
         need_payload = need_payload || jsonb_build_object('cancel_reason', v_reason)
   where id = p_request_id;

  if v_mission.id is not null then
    perform public.transition_mission(v_mission.id, 'CANCELLED'::public.mission_status, 'cancel:' || p_request_id::text);
    update public.missions
       set status = 'CANCELLED',
           state_entered_at = timezone('utc', now())
     where id = v_mission.id and status is distinct from 'CANCELLED';
  end if;

  update public.requests
     set lifecycle = 'CANCELLED'
   where id = p_request_id and lifecycle is distinct from 'CANCELLED';

  perform public.request_record_event(
    p_request_id, 'cancelled', p_channel, p_actor,
    jsonb_build_object('reason', v_reason, 'hadQuotes', v_quotes > 0)
  );

  begin
    insert into public.notifications (user_id, event_type, title, body, url)
    select distinct o.vendor_user_id::text,
           'request_cancelled',
           'A request was cancelled',
           'A buyer cancelled a request you were quoting on.',
           '/vendor/leads/'
      from public.offers o
     where o.mission_id = v_mission.id
       and o.vendor_user_id is not null;
  exception when undefined_table or undefined_column then
    null;
  end;

  return jsonb_build_object(
    'request_id', p_request_id,
    'status', 'cancelled',
    'lifecycle', 'CANCELLED',
    'had_quotes', v_quotes > 0
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_cancel_request(p_request_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_reason text;
  v_r public.requests;
  v_m public.missions;
  v_result jsonb;
  v_vendors integer := 0;
  v_buyer_notified boolean := false;
  v_ib record;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_reason := public.request_admin_reason(p_reason, true);

  select * into v_r from public.requests where id = p_request_id for update;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  select * into v_m from public.missions where request_id = p_request_id for update;
  if v_r.status not in ('draft', 'active') or v_m.status in ('BOOKED', 'EXPIRED', 'CANCELLED') then
    raise exception 'not_open' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.inspection_bookings ib
    where ib.request_id = p_request_id
      and public.inspection_state_rank(ib.state) between 4 and 9
  ) or exists (
    select 1 from public.bookings b where b.mission_id = v_m.id and b.status = 'paid'
  ) then
    raise exception 'has_paid_work' using errcode = '22023';
  end if;

  if v_m.id is not null then
    v_result := public.transition_mission(v_m.id, 'CANCELLED'::public.mission_status, 'admin_cancel:' || p_request_id::text);
    if coalesce((v_result ->> 'ok')::boolean, false) is not true then
      raise exception 'not_open' using errcode = '22023';
    end if;
  end if;

  update public.requests set status = 'cancelled' where id = p_request_id;

  -- Visits not yet paid are cancelled. Each gets a line in its own history.
  for v_ib in
    select ib.id, ib.state from public.inspection_bookings ib
    where ib.request_id = p_request_id and ib.state in ('INSPECTION_REQUESTED', 'ACCEPTED', 'SCHEDULED')
  loop
    update public.inspection_bookings set state = 'CANCELLED' where id = v_ib.id;
    insert into public.inspection_events (booking_id, event_id, event_type, from_state, to_state)
    values (v_ib.id, 'admin_cancel:' || p_request_id::text, 'admin_cancelled', v_ib.state, 'CANCELLED');
  end loop;

  if v_r.buyer_user_id is not null and v_r.request_source <> 'whatsapp' then
    insert into public.notifications (user_id, event_type, title, body, url, data)
    values (v_r.buyer_user_id::text, 'request_cancelled', 'Your request was cancelled',
            'We cancelled this request. Open the app to see it or start a new one.', '/app/',
            jsonb_build_object('request_id', p_request_id));
    v_buyer_notified := true;
  end if;

  insert into public.notifications (user_id, event_type, title, body, url, data)
  select distinct v.user_id::text, 'request_cancelled', 'A request was cancelled',
         'The buyer''s request is closed. No action is needed.', '/vendor/leads/',
         jsonb_build_object('request_id', p_request_id)
  from (
    select c.vendor_user_id as user_id
    from public.mission_candidates c
    where c.mission_id = v_m.id and c.status in ('contacted', 'nudged', 'responded')
    union
    select vp.user_id
    from public.inspection_bookings ib
    join public.vendor_profiles vp on vp.id = ib.vendor_profile_id
    where ib.request_id = p_request_id
  ) v;
  get diagnostics v_vendors = row_count;

  update public.vendor_leads set status = 'withdrawn'
  where mission_id = v_m.id and status in ('pending_send', 'sent', 'viewed');

  perform public.request_admin_record(p_request_id, 'cancel', 'done', v_reason,
    jsonb_build_object('buyer_notified', v_buyer_notified, 'vendors_notified', v_vendors));
  return jsonb_build_object(
    'ok', true,
    'status', 'cancelled',
    'buyer_notified', v_buyer_notified,
    'buyer_via_desk', not v_buyer_notified,
    'vendors_notified', v_vendors
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.buyer_accept_quote_as_pre109(p_quote_id uuid, p_buyer uuid, p_source text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := p_buyer;
  v_quote public.quotes;
  v_req public.requests;
  v_offer public.offers;
  v_booking_id uuid;
  v_inspection_id uuid;
  v_service text;
  v_slot text;
  v_held_until timestamptz;
  v_code text;
  v_biz text;
  v_rtitle text;
  v_amt text;
  v_visit text;
  v_visit_at timestamptz;
  v_notice text;
  v_due_data jsonb;
begin
  if p_source not in ('app', 'whatsapp') then
    raise exception 'invalid_source' using errcode = '22023';
  end if;
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select * into v_quote from public.quotes where id = p_quote_id for update;
  if not found then
    raise exception 'quote_not_found' using errcode = 'P0002';
  end if;

  select * into v_req from public.requests where id = v_quote.request_id for update;
  if not found or v_req.buyer_user_id <> v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  -- Idempotent: same buyer re-accepting an already-accepted quote returns the booking.
  if v_quote.status = 'accepted' and v_req.buyer_user_id = v_uid then
    select b.id into v_booking_id
      from public.bookings b
     where b.quote_id = v_quote.id
        or (b.mission_id = v_quote.mission_id and b.offer_id = v_quote.offer_id)
     order by b.created_at desc
     limit 1;
    select ib.id into v_inspection_id
      from public.inspection_bookings ib
     where ib.quote_id = v_quote.id
        or (
          ib.request_id = v_quote.request_id
          and ib.vendor_profile_id = v_quote.vendor_profile_id
          and ib.state not in ('CLOSED', 'DECLINED', 'EXPIRED', 'CANCELLED')
        )
     order by ib.created_at desc
     limit 1;
    if v_booking_id is not null or v_inspection_id is not null then
      return jsonb_build_object(
        'quote_id', v_quote.id,
        'offer_id', v_quote.offer_id,
        'booking_id', v_booking_id,
        'inspection_booking_id', v_inspection_id,
        'total_minor', v_quote.amount_minor,
        'currency', v_quote.currency,
        'idempotent', true
      );
    end if;
  end if;

  if exists (select 1 from public.request_vendor_exclusions x
              where x.request_id = v_quote.request_id and x.vendor_profile_id = v_quote.vendor_profile_id) then
    raise exception 'vendor_excluded' using errcode = '22023';
  end if;

  if v_quote.status not in ('sent', 'viewed', 'countered') then
    raise exception 'quote_not_acceptable' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.bookings b
    where b.mission_id = v_quote.mission_id
      and b.status <> 'cancelled'
      and coalesce(b.current_stage, '') not in ('cancelled', 'expired')
  ) then
    raise exception 'already_booked' using errcode = '22023';
  end if;

  if v_req.lifecycle in ('BOOKED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'CANCELLED') then
    raise exception 'already_booked' using errcode = '22023';
  end if;

  if v_quote.offer_id is null then
    raise exception 'offer_missing' using errcode = '22023';
  end if;

  select * into v_offer from public.offers where id = v_quote.offer_id for update;
  if v_offer.status <> 'pending' then
    raise exception 'offer_not_pending' using errcode = '22023';
  end if;

  v_slot := nullif(btrim(coalesce(v_quote.breakdown->>'slotLabel', '')), '');
  v_held_until := timezone('utc', now()) + interval '48 hours';
  v_code := public.generate_check_in_code(v_quote.id::text || ':' || v_quote.request_id::text);

  update public.quotes
     set status = 'accepted', updated_at = timezone('utc', now())
   where id = v_quote.id;

  update public.offers set status = 'accepted' where id = v_offer.id;

  update public.offers
     set status = 'declined'
   where mission_id = v_quote.mission_id
     and id <> v_offer.id
     and status = 'pending';

  if v_quote.kind = 'inspection_offer' then
    select ri.service_slug into v_service
      from public.request_items ri
     where ri.id = coalesce(
       v_quote.request_item_id,
       (select id from public.request_items where request_id = v_quote.request_id order by sort_order limit 1)
     );
    v_service := coalesce(v_service, 'inspection');

    insert into public.inspection_bookings (
      request_id, buyer_user_id, vendor_profile_id, service_slug, state, fee_minor, currency,
      quote, quote_id, check_in_code, scheduled_at
    )
    values (
      v_quote.request_id,
      v_uid,
      v_quote.vendor_profile_id,
      v_service,
      'ACCEPTED',
      v_quote.amount_minor,
      v_quote.currency,
      jsonb_build_object('quote_id', v_quote.id, 'kind', v_quote.kind, 'slotLabel', v_slot),
      v_quote.id,
      v_code,
      null
    )
    returning id into v_inspection_id;

    insert into public.vendor_slot_holds (
      vendor_profile_id, inspection_booking_id, request_id, slot_label, held_until, status
    ) values (
      v_quote.vendor_profile_id,
      v_inspection_id,
      v_quote.request_id,
      coalesce(v_slot, 'Earliest available'),
      v_held_until,
      'held'
    );
  else
    insert into public.bookings (
      mission_id, offer_id, buyer_user_id, vendor_profile_id, vendor_user_id,
      status, total_minor, currency, quote_id, slot_label, slot_held_until
    )
    values (
      v_quote.mission_id,
      v_offer.id,
      v_uid,
      v_quote.vendor_profile_id,
      v_quote.vendor_user_id,
      'awaiting_payment',
      v_quote.amount_minor,
      v_quote.currency,
      v_quote.id,
      v_slot,
      v_held_until
    )
    returning id into v_booking_id;

    insert into public.vendor_slot_holds (
      vendor_profile_id, booking_id, request_id, slot_label, held_until, status
    ) values (
      v_quote.vendor_profile_id,
      v_booking_id,
      v_quote.request_id,
      coalesce(v_slot, 'Earliest available'),
      v_held_until,
      'held'
    );
  end if;

  update public.missions
     set status = 'BOOKED',
         state_entered_at = timezone('utc', now())
   where id = v_quote.mission_id
     and status is distinct from 'BOOKED';

  update public.quotes q
     set status = 'withdrawn', withdrawn_reason = 'another_chosen', updated_at = timezone('utc', now())
   where q.request_id = v_quote.request_id
     and q.id <> v_quote.id
     and q.status in ('sent', 'viewed', 'countered', 'draft');

  update public.offers o
     set status = 'declined'
   where o.mission_id = v_quote.mission_id
     and o.id <> v_offer.id
     and o.status = 'pending';

  insert into public.notifications (user_id, event_type, title, body, url, data)
  select distinct q.vendor_user_id::text,
         'quote_closed',
         'Another quote was chosen',
         'The buyer accepted another vendor for this request. Thanks for quoting.',
         '/vendor/leads/',
         jsonb_build_object('request_id', v_quote.request_id)
    from public.quotes q
   where q.request_id = v_quote.request_id
     and q.id <> v_quote.id
     and q.status = 'withdrawn'
     and q.vendor_user_id is not null;

  perform public.notify_vendor_booking_event(
    v_quote.vendor_user_id,
    'quote_accepted',
    'Your quote was accepted',
    'A buyer accepted your quote. Open bookings to confirm next steps.',
    '/vendor/bookings/',
    jsonb_build_object(
      'quote_id', v_quote.id,
      'request_id', v_quote.request_id,
      'booking_id', v_booking_id,
      'inspection_booking_id', v_inspection_id,
      'slot_label', v_slot,
      'slot_held_until', v_held_until
    )
  );

  perform public.vendor_touch_outreach_metrics(v_quote.vendor_profile_id, 'quote_accepted');
  perform public.request_record_event(
    v_quote.request_id, 'booked', p_source, v_uid,
    jsonb_build_object(
      'quoteId', v_quote.id,
      'offerId', v_offer.id,
      'bookingId', v_booking_id,
      'inspectionBookingId', v_inspection_id
    )
  );
  -- The one message after Choose. A job quote and an inspection offer read the same on every channel.
  select left(public.mask_contact_text(coalesce(nullif(btrim(vp.business_name), ''), nullif(btrim(vp.display_name), ''), 'your vendor')), 60)
    into v_biz from public.vendor_profiles vp where vp.id = v_quote.vendor_profile_id;
  v_biz := coalesce(v_biz, 'your vendor');
  v_rtitle := left(coalesce(nullif(btrim(v_req.need_payload->>'title'), ''), 'your request'), 80);
  v_amt := '₦' || regexp_replace(to_char(round(v_quote.amount_minor / 100.0, 2), 'FM999,999,999,990.00'), '\.00$', '');
  if v_inspection_id is not null then
    select ib.scheduled_at into v_visit_at from public.inspection_bookings ib where ib.id = v_inspection_id;
    v_visit := case when v_visit_at is null then null
                    else to_char(v_visit_at at time zone 'Africa/Lagos', 'FMDy DD Mon, FMHH12:MI AM') end;
    v_notice := 'You chose ' || v_biz || ' for ' || v_rtitle || '.'
      || case when v_visit is not null then ' Visit: ' || v_visit || '.' else '' end
      || ' Pay the ' || v_amt || ' inspection fee to confirm the visit. It is credited to the job if you hire this vendor.';
  else
    v_notice := 'You chose ' || v_biz || ' for ' || v_rtitle || '. Pay ' || v_amt || ' in the app to confirm your booking.';
  end if;
  v_due_data := jsonb_build_object(
    'quoteId', v_quote.id,
    'bookingId', v_booking_id,
    'inspectionBookingId', v_inspection_id,
    'title', 'Pay to confirm your booking',
    'body', v_notice,
    'visitAt', v_visit_at
  );
  perform public.request_record_event(v_quote.request_id, 'payment_due', p_source, v_uid, v_due_data);

  -- Reminders if it is still unpaid: 30 minutes and 24 hours. Each stops once paid, skipped or cancelled.
  perform public.enqueue_job(jsonb_build_object(
    'type', 'payment_reminder', 'requestId', v_quote.request_id, 'bookingId', v_booking_id,
    'inspectionBookingId', v_inspection_id, 'which', '30m',
    'runAt', timezone('utc', now()) + interval '30 minutes',
    'idempotencyKey', 'payrem30:' || coalesce(v_booking_id, v_inspection_id)::text));
  perform public.enqueue_job(jsonb_build_object(
    'type', 'payment_reminder', 'requestId', v_quote.request_id, 'bookingId', v_booking_id,
    'inspectionBookingId', v_inspection_id, 'which', '24h',
    'runAt', timezone('utc', now()) + interval '24 hours',
    'idempotencyKey', 'payrem24:' || coalesce(v_booking_id, v_inspection_id)::text));

  return jsonb_build_object(
    'quote_id', v_quote.id,
    'offer_id', v_offer.id,
    'booking_id', v_booking_id,
    'inspection_booking_id', v_inspection_id,
    'total_minor', v_quote.amount_minor,
    'currency', v_quote.currency,
    'slot_label', v_slot,
    'slot_held_until', v_held_until,
    'check_in_code', case when v_inspection_id is not null then v_code else null end
  );
end;
$function$;

drop function if exists public.request_people_closed(uuid, uuid);
drop function if exists public.request_people_blocked(uuid, uuid);
