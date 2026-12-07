-- Fix regressions from Prompt 97 metering:
-- 1) Admin request-quota reset also clears WhatsApp free-ask counters.
-- 2) request_received fans out to WhatsApp (AskAlert status, not buyer chat).
-- 3) Service-role can load a user's plan snapshot for inbound capture gates.
-- Down: supabase/rollbacks/20260397000001_fix_wa_capture_usage_reset.down.sql

-- ---------------------------------------------------------------------------
-- 1. Admin reset: usage_events + WhatsApp free asks for the user
-- ---------------------------------------------------------------------------
create or replace function public.admin_reset_buyer_request_usage(
  p_user_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted int := 0;
  v_wa_reset int := 0;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'user_required' using errcode = '22023';
  end if;
  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  delete from public.usage_events u
   where u.user_id = p_user_id
     and u.type = 'request'
     and coalesce(u.mode, 'buyer') = 'buyer'
     and u.created_at >= date_trunc('month', timezone('utc', now()));

  get diagnostics v_deleted = row_count;

  update public.whatsapp_identities wi
     set free_requests_used = 0
   where wi.user_id = p_user_id
     and coalesce(wi.free_requests_used, 0) > 0;
  get diagnostics v_wa_reset = row_count;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'admin_reset_buyer_request_usage',
    'usage_events',
    p_user_id,
    jsonb_build_object(
      'deleted', v_deleted,
      'whatsapp_free_reset', v_wa_reset,
      'reason', left(trim(p_reason), 500)
    )
  );

  return jsonb_build_object(
    'ok', true,
    'deleted', v_deleted,
    'whatsapp_free_reset', v_wa_reset
  );
end;
$$;

revoke all on function public.admin_reset_buyer_request_usage(uuid, text) from public, anon;
grant execute on function public.admin_reset_buyer_request_usage(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Fan-out: request_received includes WhatsApp
-- ---------------------------------------------------------------------------
create or replace function public.buyer_fanout_milestone(
  p_request_id uuid,
  p_milestone text,
  p_payload jsonb default '{}'::jsonb,
  p_force boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.requests;
  v_copy jsonb;
  v_muted boolean;
  v_last timestamptz;
  v_interval interval;
  v_channels text[] := array['in_app'];
  v_channel text;
  v_status text;
  v_ids uuid[] := '{}';
  v_id uuid;
  v_title text;
  v_body text;
  v_event_type text;
  v_url text;
  v_notification_id uuid;
begin
  select * into v_req from public.requests where id = p_request_id for update;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;

  v_muted := coalesce((v_req.buyer_feedback->>'muted')::boolean, false);
  v_copy := public.buyer_milestone_copy(p_milestone);
  v_title := coalesce(p_payload->>'title', v_copy->>'title');
  v_body := coalesce(p_payload->>'body', v_copy->>'body');
  v_event_type := coalesce(v_copy->>'event_type', 'reminder');
  v_url := '/app/request/' || p_request_id::text;

  if not p_force and p_milestone in ('shortlist_reminder', 'nothing_yet', 'shortlist_ready', 'quotes_ready') then
    v_interval := case p_milestone
      when 'shortlist_reminder' then interval '24 hours'
      when 'nothing_yet' then interval '2 hours'
      else interval '1 hour'
    end;
    v_last := nullif(v_req.buyer_feedback #>> array['lastNudgeAtByMilestone', p_milestone], '')::timestamptz;
    if v_last is not null and v_last > timezone('utc', now()) - v_interval then
      return jsonb_build_object('ok', false, 'reason', 'nudge_limited', 'milestone', p_milestone);
    end if;
  end if;

  if p_milestone = 'request_received' then
    v_channels := array['in_app', 'whatsapp'];
  elsif p_milestone = 'shortlist_ready' then
    v_channels := array['in_app', 'push', 'email', 'whatsapp'];
  elsif p_milestone in (
    'payment_due', 'deal_agreed', 'booking_confirmed',
    'job_completed', 'review_request', 'inspection_scheduled',
    'check_in_code', 'quote_ready_approve', 'job_started', 'claim_update'
  ) then
    v_channels := array['in_app', 'push', 'email', 'whatsapp'];
  elsif p_milestone in ('first_quote', 'quotes_ready', 'vendors_contacted', 'negotiation_update') then
    v_channels := array['in_app', 'push', 'email', 'whatsapp'];
  elsif p_milestone = 'admin_update' then
    v_channels := array['in_app', 'admin'];
  end if;

  if v_req.buyer_user_id is not null then
    insert into public.notifications (user_id, event_type, title, body, url, data)
    values (
      v_req.buyer_user_id::text,
      v_event_type,
      v_title,
      v_body,
      v_url,
      jsonb_build_object(
        'request_id', p_request_id,
        'milestone', p_milestone,
        'payload', coalesce(p_payload, '{}'::jsonb),
        'muted', v_muted
      )
    )
    returning id into v_notification_id;
  end if;

  foreach v_channel in array v_channels loop
    if v_muted and v_channel <> 'in_app' then
      v_status := 'muted';
    else
      v_status := case when v_channel = 'in_app' then 'sent' else 'queued' end;
    end if;

    if v_status = 'queued' and exists (
      select 1 from public.buyer_update_deliveries d
       where d.request_id = p_request_id
         and d.milestone = p_milestone
         and d.channel = v_channel
         and d.status = 'queued'
    ) then
      continue;
    end if;

    insert into public.buyer_update_deliveries (
      request_id, buyer_user_id, milestone, channel, status, title, body, payload, reason,
      notification_id
    ) values (
      p_request_id,
      v_req.buyer_user_id,
      p_milestone,
      v_channel,
      v_status,
      v_title,
      v_body,
      coalesce(p_payload, '{}'::jsonb) || jsonb_build_object('url', v_url),
      case when v_status = 'muted' then 'request_muted' else null end,
      v_notification_id
    )
    returning id into v_id;

    v_ids := array_append(v_ids, v_id);
  end loop;

  update public.requests
     set buyer_feedback = coalesce(buyer_feedback, '{}'::jsonb)
       || jsonb_build_object(
            'lastNudgeAtByMilestone',
            coalesce(buyer_feedback->'lastNudgeAtByMilestone', '{}'::jsonb)
              || jsonb_build_object(p_milestone, timezone('utc', now())::text)
          ),
         updated_at = timezone('utc', now())
   where id = p_request_id;

  return jsonb_build_object(
    'ok', true,
    'milestone', p_milestone,
    'delivery_ids', to_jsonb(v_ids),
    'muted', v_muted,
    'channels', to_jsonb(v_channels),
    'notification_id', v_notification_id
  );
end;
$$;

revoke all on function public.buyer_fanout_milestone(uuid, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.buyer_fanout_milestone(uuid, text, jsonb, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Service-role plan snapshot for inbound capture
-- ---------------------------------------------------------------------------
create or replace function public.get_plan_state_for_user(
  p_user_id uuid,
  p_mode text default 'buyer'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := p_user_id;
  v_mode text := lower(coalesce(p_mode, 'buyer'));
  v_sub public.subscriptions;
  v_limits jsonb;
  v_features jsonb;
  v_wallet public.credit_wallets;
  v_plan public.plans;
  v_usage jsonb;
  v_bonus integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_uid is null then
    raise exception 'user_required' using errcode = '22023';
  end if;
  if v_mode not in ('buyer', 'vendor') then
    raise exception 'mode_invalid' using errcode = '22023';
  end if;

  v_sub := public.ensure_plan_assignment(v_uid, v_mode);
  v_limits := public.plan_limits_for_subscription(v_sub);
  v_features := public.plan_features_for_subscription(v_sub);
  v_wallet := public.ensure_credit_wallet(v_uid, v_mode);
  select * into v_plan from public.plans where id = v_sub.plan_id;

  if v_mode = 'vendor' then
    v_bonus := coalesce((
      select sum(cl.amount_credits)::integer
        from public.credit_ledger cl
       where cl.user_id = v_uid and cl.mode = 'vendor'
         and cl.entry_type = 'earn'
         and cl.meta->>'kind' = 'booking_alert_bonus'
         and cl.created_at >= date_trunc('month', timezone('utc', now()))
    ), 0);
  end if;

  v_usage := jsonb_build_object(
    'requests', public.usage_count_for_meter(v_uid, v_mode, 'request'),
    'vendorContacts', public.usage_count_for_meter(v_uid, v_mode, 'vendor_contact'),
    'relayedMessages', public.usage_count_for_meter(v_uid, v_mode, 'relay_message'),
    'aiSuggestions', public.usage_count_for_meter(v_uid, v_mode, 'assist_suggestion')
      + public.usage_count_for_meter(v_uid, v_mode, 'ai_suggestion'),
    'whatsappMessages', public.usage_count_for_meter(v_uid, v_mode, 'wa_service')
      + public.usage_count_for_meter(v_uid, v_mode, 'wa_template'),
    'leadAlerts', public.usage_count_for_meter(v_uid, v_mode, 'lead_alert'),
    'chatMessages', public.usage_count_for_meter(v_uid, v_mode, 'chat_message'),
    'autopilotSessions', public.usage_count_for_meter(v_uid, v_mode, 'autopilot_session')
  );

  return jsonb_build_object(
    'userId', v_uid,
    'mode', v_mode,
    'planId', v_sub.plan_id,
    'planSlug', v_plan.slug,
    'planName', v_plan.name,
    'planVersion', v_sub.version,
    'status', v_sub.status,
    'startsAt', v_sub.starts_at,
    'endsAt', v_sub.ends_at,
    'limits', v_limits,
    'features', v_features,
    'usage', v_usage,
    'bonusLeadAlerts', v_bonus,
    'walletBalanceMinor', v_wallet.balance_minor
  );
end;
$$;

revoke all on function public.get_plan_state_for_user(uuid, text) from public, anon, authenticated;
grant execute on function public.get_plan_state_for_user(uuid, text) to service_role;
