-- Prompt 99: Engine delivery — real WhatsApp outbox enqueue, instant quotes,
-- delivery outcomes / fallbacks, admin leads_live toggle, quotes in outreach.
-- Down: supabase/rollbacks/20260390000001_engine_delivery_p99.down.sql

-- ---------------------------------------------------------------------------
-- 1. lead_delivery_attempts: allow delivered
-- ---------------------------------------------------------------------------
alter table public.lead_delivery_attempts
  drop constraint if exists lead_delivery_attempts_status_check;

alter table public.lead_delivery_attempts
  add constraint lead_delivery_attempts_status_check
  check (status in ('attempted', 'sent', 'delivered', 'failed', 'skipped'));

-- ---------------------------------------------------------------------------
-- 2. Admin read/write requests.leads_live (audited)
-- ---------------------------------------------------------------------------
create or replace function public.admin_get_leads_live()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'enabled', public.requests_leads_live(),
    'key', 'requests.leads_live'
  );
end;
$$;

revoke all on function public.admin_get_leads_live() from public, anon;
grant execute on function public.admin_get_leads_live() to authenticated;

create or replace function public.admin_set_leads_live(p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_before boolean := public.requests_leads_live();
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_enabled is null then
    raise exception 'invalid_enabled' using errcode = '22023';
  end if;

  insert into public.app_settings (key, value)
  values ('requests.leads_live', jsonb_build_object('enabled', p_enabled))
  on conflict (key) do update set value = excluded.value;

  perform public.admin_write_audit(
    'requests_leads_live_updated',
    'app_settings',
    null,
    jsonb_build_object('before', v_before, 'after', p_enabled)
  );

  return jsonb_build_object('enabled', public.requests_leads_live());
end;
$$;

revoke all on function public.admin_set_leads_live(boolean) from public, anon;
grant execute on function public.admin_set_leads_live(boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Quote list helper (quotes first, then orphan offers)
-- ---------------------------------------------------------------------------
create or replace function public.admin_request_quote_list_json(
  p_request_id uuid,
  p_mission_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(row_to_json(q)::jsonb order by q.created_at, q.id), '[]'::jsonb)
  from (
    select
      q.id,
      coalesce(nullif(vp.business_name, ''), vp.display_name) as vendor_name,
      q.amount_minor,
      q.currency,
      q.status,
      q.kind,
      null::numeric as rank_score,
      ('quote:' || q.kind)::text as rank_reason,
      q.created_at
    from public.quotes q
    join public.vendor_profiles vp on vp.id = q.vendor_profile_id
    where q.request_id = p_request_id
    union all
    select
      f.id,
      coalesce(nullif(vp.business_name, ''), vp.display_name),
      f.amount_minor,
      f.currency,
      f.status::text,
      'offer'::text,
      f.rank_score,
      public.redact_contact_text(f.rank_reason),
      f.created_at
    from public.offers f
    join public.vendor_profiles vp on vp.id = f.vendor_profile_id
    where f.mission_id = p_mission_id
      and not exists (select 1 from public.quotes q2 where q2.offer_id = f.id)
  ) q;
$$;

revoke all on function public.admin_request_quote_list_json(uuid, uuid) from public, anon;
grant execute on function public.admin_request_quote_list_json(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Outreach timeline: quotes + delivery-by-channel summary
-- ---------------------------------------------------------------------------
create or replace function public.admin_request_outreach_timeline(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_matches jsonb;
  v_leads jsonb;
  v_attempts jsonb;
  v_quotes jsonb;
  v_by_channel jsonb;
  v_metrics jsonb;
  v_mission uuid;
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select m.id into v_mission from public.missions m where m.request_id = p_request_id limit 1;

  select coalesce(jsonb_agg(to_jsonb(m) order by m.rank), '[]'::jsonb)
    into v_matches
    from public.request_matches m
   where m.request_id = p_request_id;

  select coalesce(jsonb_agg(to_jsonb(l) order by l.created_at), '[]'::jsonb)
    into v_leads
    from public.vendor_leads l
   where l.request_id = p_request_id;

  select coalesce(jsonb_agg(to_jsonb(a) order by a.created_at), '[]'::jsonb)
    into v_attempts
    from public.lead_delivery_attempts a
   where a.request_id = p_request_id;

  select public.admin_request_quote_list_json(p_request_id, v_mission) into v_quotes;

  select coalesce(jsonb_object_agg(channel, channels), '{}'::jsonb)
    into v_by_channel
    from (
      select channel,
             jsonb_build_object(
               'sent', count(*) filter (where status in ('sent', 'delivered')),
               'delivered', count(*) filter (where status = 'delivered'),
               'failed', count(*) filter (where status = 'failed'),
               'skipped', count(*) filter (where status = 'skipped'),
               'attempted', count(*) filter (where status = 'attempted'),
               'latestStatus', (
                 select a2.status
                   from public.lead_delivery_attempts a2
                  where a2.request_id = p_request_id and a2.channel = a.channel
                  order by a2.created_at desc
                  limit 1
               )
             ) as channels
        from public.lead_delivery_attempts a
       where a.request_id = p_request_id
       group by channel
    ) s;

  select jsonb_build_object(
    'matchRate', case when count(*) = 0 then 0
                      else round(count(*) filter (where status in ('contacted','nudged','responded'))::numeric
                                 / count(*)::numeric, 3) end,
    'timeToFirstQuoteMinutes', (
      select extract(epoch from (min(q.created_at) - min(rm.created_at))) / 60.0
        from public.request_matches rm
        left join public.quotes q
          on q.request_id = rm.request_id and q.status in ('sent', 'viewed', 'countered', 'accepted')
       where rm.request_id = p_request_id
    ),
    'replyRateByVendor', coalesce((
      select jsonb_object_agg(vendor_profile_id::text, reply_rate)
        from (
          select vendor_profile_id,
                 case when count(*) = 0 then 0
                      else round(count(*) filter (where status in ('quoted','viewed'))::numeric
                                 / count(*)::numeric, 3) end as reply_rate
            from public.vendor_leads
           where request_id = p_request_id
           group by vendor_profile_id
        ) s
    ), '{}'::jsonb)
  )
  into v_metrics
  from public.request_matches
  where request_id = p_request_id;

  return jsonb_build_object(
    'matches', v_matches,
    'leads', v_leads,
    'quotes', coalesce(v_quotes, '[]'::jsonb),
    'deliveryAttempts', v_attempts,
    'deliveryByChannel', coalesce(v_by_channel, '{}'::jsonb),
    'metrics', coalesce(v_metrics, '{}'::jsonb),
    'leadsLive', public.requests_leads_live()
  );
end;
$$;

revoke all on function public.admin_request_outreach_timeline(uuid) from public, anon;
grant execute on function public.admin_request_outreach_timeline(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Record delivery outcome (worker / outbox status bridge)
-- ---------------------------------------------------------------------------
create or replace function public.record_lead_delivery_outcome(
  p_lead_id uuid,
  p_channel text,
  p_status text,
  p_reason text default '',
  p_details jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lead public.vendor_leads;
begin
  if p_channel not in ('in_app', 'push', 'whatsapp', 'email') then
    raise exception 'bad_channel' using errcode = '22023';
  end if;
  if p_status not in ('attempted', 'sent', 'delivered', 'failed', 'skipped') then
    raise exception 'bad_status' using errcode = '22023';
  end if;

  select * into v_lead from public.vendor_leads where id = p_lead_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_lead');
  end if;

  insert into public.lead_delivery_attempts (
    lead_id, request_id, vendor_profile_id, channel, status, reason, details
  ) values (
    p_lead_id,
    v_lead.request_id,
    v_lead.vendor_profile_id,
    p_channel,
    p_status,
    coalesce(p_reason, ''),
    coalesce(p_details, '{}'::jsonb)
  );

  return jsonb_build_object('ok', true, 'leadId', p_lead_id, 'channel', p_channel, 'status', p_status);
end;
$$;

revoke all on function public.record_lead_delivery_outcome(uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_lead_delivery_outcome(uuid, text, text, text, jsonb) to service_role;

-- When a lead outbox row finishes, mirror sent/failed/delivered onto lead_delivery_attempts.
create or replace function public.whatsapp_outbox_lead_delivery_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lead_id uuid;
begin
  if new.payload ? 'leadId' then
    begin
      v_lead_id := nullif(new.payload->>'leadId', '')::uuid;
    exception when others then
      v_lead_id := null;
    end;
  end if;
  if v_lead_id is null then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.status is distinct from new.status
     and new.status in ('sent', 'failed', 'skipped') then
    perform public.record_lead_delivery_outcome(
      v_lead_id,
      'whatsapp',
      case new.status
        when 'sent' then 'delivered'
        when 'failed' then 'failed'
        else 'skipped'
      end,
      coalesce(new.error_code, new.status),
      jsonb_build_object('outboxId', new.id, 'providerWamid', new.provider_wamid)
    );
  end if;
  return new;
end;
$$;

drop trigger if exists whatsapp_outbox_lead_delivery_sync on public.whatsapp_outbox;
create trigger whatsapp_outbox_lead_delivery_sync
after update of status on public.whatsapp_outbox
for each row execute function public.whatsapp_outbox_lead_delivery_sync();

-- ---------------------------------------------------------------------------
-- 6. Fallback helper: push then email when WhatsApp did not send
-- ---------------------------------------------------------------------------
create or replace function public.request_lead_channel_fallbacks(
  p_lead_id uuid,
  p_request_id uuid,
  p_vendor_profile_id uuid,
  p_vendor_user_id text,
  p_summary text,
  p_wa_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_has_push boolean := false;
  v_push_status text := 'skipped';
  v_push_reason text := 'no_push_subscription';
  v_email text;
  v_email_status text := 'skipped';
  v_email_reason text := 'no_email';
begin
  if p_vendor_user_id is not null then
    select exists (
      select 1 from public.push_subscriptions ps
       where ps.user_id = p_vendor_user_id
    ) into v_has_push;
    if v_has_push then
      v_push_status := 'sent';
      v_push_reason := 'fallback_after_whatsapp';
      insert into public.notifications (user_id, event_type, title, body, url, data)
      values (
        p_vendor_user_id,
        'vendor_lead',
        'New lead',
        left(coalesce(p_summary, 'New AskAlert request'), 120),
        '/vendor/leads/',
        jsonb_build_object(
          'request_id', p_request_id,
          'lead_id', p_lead_id,
          'channel', 'push',
          'fallbackFrom', 'whatsapp',
          'waReason', p_wa_reason
        )
      );
    end if;
  end if;

  insert into public.lead_delivery_attempts (
    lead_id, request_id, vendor_profile_id, channel, status, reason, details
  ) values (
    p_lead_id, p_request_id, p_vendor_profile_id,
    'push', v_push_status, v_push_reason,
    jsonb_build_object('fallbackFrom', 'whatsapp', 'waReason', p_wa_reason)
  );

  if p_vendor_user_id is not null then
    select nullif(btrim(u.email), '') into v_email
      from auth.users u where u.id = p_vendor_user_id::uuid;
  end if;
  if v_email is not null then
    v_email_status := 'sent';
    v_email_reason := 'fallback_after_whatsapp';
    insert into public.channel_outbox (channel, payload, status)
    values (
      'app',
      jsonb_build_object(
        'kind', 'vendor_lead_email',
        'leadId', p_lead_id,
        'requestId', p_request_id,
        'vendorUserId', p_vendor_user_id,
        'summary', left(coalesce(p_summary, 'New AskAlert request'), 200)
      ),
      'pending'
    );
  end if;

  insert into public.lead_delivery_attempts (
    lead_id, request_id, vendor_profile_id, channel, status, reason, details
  ) values (
    p_lead_id, p_request_id, p_vendor_profile_id,
    'email', v_email_status, v_email_reason,
    jsonb_build_object('fallbackFrom', 'whatsapp', 'waReason', p_wa_reason)
  );

  return jsonb_build_object(
    'push', jsonb_build_object('status', v_push_status, 'reason', v_push_reason),
    'email', jsonb_build_object('status', v_email_status, 'reason', v_email_reason)
  );
end;
$$;

revoke all on function public.request_lead_channel_fallbacks(uuid, uuid, uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.request_lead_channel_fallbacks(uuid, uuid, uuid, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 7. Enqueue WhatsApp lead (interactive vs template; mirrors vendor-lead-delivery)
-- ---------------------------------------------------------------------------
create or replace function public.request_enqueue_vendor_lead_whatsapp(
  p_lead_id uuid,
  p_identity_id uuid,
  p_lead_ref text,
  p_summary text,
  p_category_slug text,
  p_area_slug text,
  p_quantity integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_wi public.whatsapp_identities;
  v_window_open boolean := false;
  v_mode text;
  v_payload jsonb;
  v_outbox_id uuid;
  v_template_ok boolean := false;
  v_qty_text text;
begin
  select * into v_wi from public.whatsapp_identities where id = p_identity_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_identity');
  end if;
  if v_wi.opted_out_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'opted_out');
  end if;
  if coalesce(v_wi.blocked, false) then
    return jsonb_build_object('ok', false, 'reason', 'blocked');
  end if;
  if coalesce(v_wi.unreachable, false) then
    return jsonb_build_object('ok', false, 'reason', 'unreachable');
  end if;

  -- 24h customer-care window minus 5-minute safety margin (send-gate).
  v_window_open := v_wi.last_inbound_at is not null
    and v_wi.last_inbound_at > timezone('utc', now()) - interval '23 hours 55 minutes';

  v_qty_text := greatest(coalesce(p_quantity, 1), 1)::text || ' unit'
    || case when greatest(coalesce(p_quantity, 1), 1) = 1 then '' else 's' end;

  if v_window_open then
    v_mode := 'interactive';
    v_payload := jsonb_build_object(
      'channel', 'whatsapp',
      'kind', 'interactive_buttons',
      'body', left(coalesce(nullif(btrim(p_summary), ''), 'New AskAlert lead'), 900),
      'buttons', jsonb_build_array(
        jsonb_build_object('id', 'lead:quote', 'title', 'Quote'),
        jsonb_build_object('id', 'lead:rate_card', 'title', 'Rate card'),
        jsonb_build_object('id', 'lead:decline', 'title', 'Decline')
      ),
      'leadId', p_lead_id,
      'leadRef', p_lead_ref
    );
  else
    select exists (
      select 1 from public.whatsapp_templates t
       where t.name = 'askalert_vendor_lead'
         and t.language_code = 'en'
         and t.status = 'approved'
    ) into v_template_ok;
    if not v_template_ok then
      return jsonb_build_object('ok', false, 'reason', 'no_approved_template', 'mode', 'template');
    end if;
    v_mode := 'template';
    v_payload := jsonb_build_object(
      'channel', 'whatsapp',
      'kind', 'template',
      'notificationEvent', 'lead_alert',
      'templateName', 'askalert_vendor_lead',
      'leadId', p_lead_id,
      'leadRef', p_lead_ref,
      'templateValues', jsonb_build_object(
        'lead_ref', left(coalesce(p_lead_ref, p_lead_id::text), 60),
        'service', left(coalesce(nullif(btrim(p_category_slug), ''), 'service'), 60),
        'quantity_text', left(v_qty_text, 60),
        'location', left(coalesce(nullif(btrim(p_area_slug), ''), 'your area'), 60)
      )
    );
  end if;

  insert into public.whatsapp_outbox (
    identity_id, idempotency_key, payload, status
  ) values (
    p_identity_id,
    'vendor-lead:' || p_lead_id::text,
    v_payload,
    'queued'
  )
  on conflict (idempotency_key) do update
    set payload = excluded.payload,
        updated_at = timezone('utc', now())
  returning id into v_outbox_id;

  return jsonb_build_object(
    'ok', true,
    'outboxId', v_outbox_id,
    'mode', v_mode,
    'windowOpen', v_window_open
  );
end;
$$;

revoke all on function public.request_enqueue_vendor_lead_whatsapp(uuid, uuid, text, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.request_enqueue_vendor_lead_whatsapp(uuid, uuid, text, text, text, text, integer)
  to service_role;

-- ---------------------------------------------------------------------------
-- 8. request_deliver_match_lead — outbox + instant quote + fallbacks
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
$$;

revoke all on function public.request_deliver_match_lead(uuid) from public, anon, authenticated;
grant execute on function public.request_deliver_match_lead(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 9. admin_get_request: quote_list from quotes (+ orphan offers); timeline quotes
-- ---------------------------------------------------------------------------
create or replace function public.admin_get_request(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_o record;
  v_r public.requests;
  v_m public.missions;
  v_identity uuid;
  v_thread uuid;
  v_candidates jsonb;
  v_leads jsonb;
  v_offers jsonb;
  v_inspections jsonb;
  v_bookings jsonb;
  v_claims jsonb;
  v_actions jsonb;
  v_unmet jsonb;
  v_timeline jsonb;
  v_catalog jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select * into v_o from public.request_overview where id = p_request_id;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  select * into v_r from public.requests where id = p_request_id;
  select * into v_m from public.missions where request_id = p_request_id;

  select coalesce(v_r.whatsapp_identity_id, wb.whatsapp_identity_id) into v_identity
  from (select 1) as one
  left join public.whatsapp_buyers wb on wb.id = v_r.whatsapp_buyer_id;

  if v_identity is not null then
    select t.id into v_thread
    from public.threads t
    where t.whatsapp_identity_id = v_identity
    order by t.updated_at desc
    limit 1;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'vendor_profile_id', c.vendor_profile_id,
      'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
      'status', c.status::text,
      'match_score', c.match_score,
      'contacted_at', c.contacted_at,
      'nudged_at', c.nudged_at,
      'responded_at', c.responded_at
    ) order by c.created_at, c.id), '[]'::jsonb)
  into v_candidates
  from public.mission_candidates c
  join public.vendor_profiles vp on vp.id = c.vendor_profile_id
  where c.mission_id = v_m.id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'lead_ref', l.lead_ref,
      'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
      'status', l.status,
      'sent_at', l.created_at,
      'quoted_amount_minor', l.quoted_amount_minor,
      'currency', l.currency,
      'expires_at', l.expires_at
    ) order by l.created_at, l.id), '[]'::jsonb)
  into v_leads
  from public.vendor_leads l
  join public.vendor_profiles vp on vp.id = l.vendor_profile_id
  where l.mission_id = v_m.id or l.request_id = p_request_id;

  select public.admin_request_quote_list_json(p_request_id, v_m.id) into v_offers;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', ib.id,
      'service_slug', ib.service_slug,
      'state', ib.state,
      'vendor_profile_id', ib.vendor_profile_id,
      'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
      'fee_minor', ib.fee_minor,
      'currency', ib.currency,
      'fee_paid', public.inspection_state_rank(ib.state) >= 4,
      'quote_total_minor', nullif(ib.quote ->> 'totalMinor', '')::integer,
      'job_paid', public.inspection_state_rank(ib.state) >= 8,
      'can_reassign', ib.state in ('INSPECTION_REQUESTED', 'ACCEPTED', 'SCHEDULED', 'FEE_PAID'),
      'created_at', ib.created_at
    ) order by ib.created_at, ib.id), '[]'::jsonb)
  into v_inspections
  from public.inspection_bookings ib
  left join public.vendor_profiles vp on vp.id = ib.vendor_profile_id
  where ib.request_id = p_request_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id,
      'status', b.status::text,
      'total_minor', b.total_minor,
      'currency', b.currency,
      'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
      'created_at', b.created_at
    ) order by b.created_at, b.id), '[]'::jsonb)
  into v_bookings
  from public.bookings b
  join public.vendor_profiles vp on vp.id = b.vendor_profile_id
  where b.mission_id = v_m.id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'booking_id', ib.id,
      'state', ib.state,
      'remedy', public.redact_contact_text(ib.warranty_remedy)
    ) order by ib.created_at, ib.id), '[]'::jsonb)
  into v_claims
  from public.inspection_bookings ib
  where ib.request_id = p_request_id
    and (ib.state = 'WARRANTY' or ib.warranty_remedy is not null);

  select coalesce(jsonb_agg(jsonb_build_object(
      'kind', e.kind,
      'result', e.result,
      'reason', public.redact_contact_text(e.reason),
      'by', coalesce(nullif(p.display_name, ''), 'An admin'),
      'at', e.created_at
    ) order by e.created_at, e.id), '[]'::jsonb)
  into v_actions
  from public.request_events e
  left join public.profiles p on p.id = e.actor
  where e.request_id = p_request_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'matched_count', u.matched_count,
      'required_count', u.required_count,
      'created_at', u.created_at
    ) order by u.created_at, u.id), '[]'::jsonb)
  into v_unmet
  from public.unmet_demand u
  where u.request_id = p_request_id;

  select jsonb_build_object('id', cv.id, 'version_number', cv.version_number) into v_catalog
  from public.catalog_versions cv
  where cv.id = v_r.catalog_version_id;

  select coalesce(jsonb_agg(jsonb_build_object('at', t.at, 'kind', t.kind, 'detail', t.detail)
                           order by t.at, t.kind, t.detail), '[]'::jsonb)
  into v_timeline
  from (
    select v_r.created_at as at, 'request_created'::text as kind, ''::text as detail
    union all
    select c.contacted_at, 'vendor_contacted', coalesce(nullif(vp.business_name, ''), vp.display_name)
    from public.mission_candidates c join public.vendor_profiles vp on vp.id = c.vendor_profile_id
    where c.mission_id = v_m.id and c.contacted_at is not null
    union all
    select c.nudged_at, 'vendor_nudged', coalesce(nullif(vp.business_name, ''), vp.display_name)
    from public.mission_candidates c join public.vendor_profiles vp on vp.id = c.vendor_profile_id
    where c.mission_id = v_m.id and c.nudged_at is not null
    union all
    select c.responded_at, 'vendor_responded', coalesce(nullif(vp.business_name, ''), vp.display_name)
    from public.mission_candidates c join public.vendor_profiles vp on vp.id = c.vendor_profile_id
    where c.mission_id = v_m.id and c.responded_at is not null
    union all
    select f.created_at, 'quote_received', coalesce(nullif(vp.business_name, ''), vp.display_name)
    from public.offers f join public.vendor_profiles vp on vp.id = f.vendor_profile_id
    where f.mission_id = v_m.id
    union all
    select q.created_at, 'quote_received', coalesce(nullif(vp.business_name, ''), vp.display_name)
      || ' · ' || q.kind || ' · ' || q.amount_minor::text || ' kobo'
    from public.quotes q join public.vendor_profiles vp on vp.id = q.vendor_profile_id
    where q.request_id = p_request_id
    union all
    select l.created_at, 'lead_created', coalesce(nullif(vp.business_name, ''), vp.display_name)
    from public.vendor_leads l join public.vendor_profiles vp on vp.id = l.vendor_profile_id
    where l.mission_id = v_m.id or l.request_id = p_request_id
    union all
    select a.created_at, 'lead_delivery_' || a.channel, a.status || case when a.reason <> '' then ' · ' || a.reason else '' end
    from public.lead_delivery_attempts a
    where a.request_id = p_request_id
    union all
    select ie.created_at, 'inspection_' || lower(ie.to_state), ib.service_slug
    from public.inspection_events ie join public.inspection_bookings ib on ib.id = ie.booking_id
    where ib.request_id = p_request_id and ie.event_type not like 'admin\_%'
    union all
    select b.created_at, 'booking_created', b.status::text
    from public.bookings b where b.mission_id = v_m.id
    union all
    select e.created_at, 'admin_' || e.kind, coalesce(public.redact_contact_text(e.reason), '')
    from public.request_events e where e.request_id = p_request_id
  ) t
  where t.at is not null;

  return jsonb_build_object(
    'id', v_o.id,
    'reference', v_o.reference,
    'source', v_o.source,
    'category_slug', v_o.category_slug,
    'type_slug', v_o.type_slug,
    'service_slugs', to_jsonb(v_o.service_slugs),
    'area_slug', v_o.area_slug,
    'status', v_o.status,
    'request_status', v_o.request_status,
    'created_at', v_o.created_at,
    'last_activity_at', v_o.last_activity_at,
    'quotes', v_o.quotes,
    'inspection_state', v_o.inspection_state,
    'buyer_last4', v_o.buyer_last4,
    'waiting_since', v_o.waiting_since,
    'is_waiting', v_o.is_waiting,
    'budget_min_minor', v_r.budget_min_minor,
    'budget_max_minor', v_r.budget_max_minor,
    'currency', v_r.currency,
    'need', public.redact_contact_json(v_r.need_payload),
    'catalog_version', v_catalog,
    'catalog_version_in_request', nullif(v_r.need_payload ->> 'catalogVersion', '0'),
    'mission', case when v_m.id is null then null else jsonb_build_object(
      'id', v_m.id,
      'status', v_m.status::text,
      'top_n', v_m.top_n,
      'matched_count', v_m.matched_count,
      'response_deadline_at', v_m.response_deadline_at,
      'collect_deadline_at', v_m.collect_deadline_at,
      'expires_at', v_m.expires_at,
      'state_entered_at', v_m.state_entered_at
    ) end,
    'can_message_in_app', v_r.buyer_user_id is not null and v_r.request_source <> 'whatsapp',
    'desk_thread_id', v_thread,
    'leads_live', public.requests_leads_live(),
    'vendor_cap', public.request_vendor_cap(v_r.buyer_user_id),
    'candidates', v_candidates,
    'leads', v_leads,
    'quote_list', v_offers,
    'inspections', v_inspections,
    'bookings', v_bookings,
    'claims', v_claims,
    'actions', v_actions,
    'unmet_demand', v_unmet,
    'timeline', v_timeline
  );
end;
$$;

revoke all on function public.admin_get_request(uuid) from public, anon;
grant execute on function public.admin_get_request(uuid) to authenticated;
