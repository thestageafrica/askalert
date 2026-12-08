-- Prompt 120: admin user management — plan grant/revoke, usage reset (all meters),
-- credit grant/revoke, expose plan state to admin.
-- Down: supabase/rollbacks/20260406000001_admin_users_plans_p120.down.sql

-- ---------------------------------------------------------------------------
-- 1. Expose get_plan_state_for_user to authenticated admins (was service_role only)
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
  if coalesce(auth.role(), '') <> 'service_role'
     and not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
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
    'requests',        public.usage_count_for_meter(v_uid, v_mode, 'request'),
    'relayedMessages', public.usage_count_for_meter(v_uid, v_mode, 'relay_message'),
    'aiSuggestions',   public.usage_count_for_meter(v_uid, v_mode, 'assist_suggestion')
                     + public.usage_count_for_meter(v_uid, v_mode, 'ai_suggestion'),
    'autopilot',       public.usage_count_for_meter(v_uid, v_mode, 'autopilot_session'),
    'leadAlerts',      public.usage_count_for_meter(v_uid, v_mode, 'lead_alert'),
    'chatMessages',    public.usage_count_for_meter(v_uid, v_mode, 'chat_message'),
    'aiCalls',         public.usage_count_for_meter(v_uid, v_mode, 'ai_call'),
    'sttMinutes',      public.usage_count_for_meter(v_uid, v_mode, 'stt_minute'),
    'whatsappFreeAsks', coalesce((
      select free_requests_used from public.whatsapp_identities where user_id = v_uid
    ), 0)
  );

  return jsonb_build_object(
    'userId',              v_uid,
    'mode',                v_mode,
    'planId',              v_sub.plan_id,
    'planSlug',            v_plan.slug,
    'planName',            v_plan.name,
    'planVersion',         v_sub.version,
    'status',              v_sub.status,
    'startsAt',            v_sub.starts_at,
    'endsAt',              v_sub.ends_at,
    'limits',              v_limits,
    'features',            v_features,
    'usage',               v_usage,
    'bonusLeadAlerts',     v_bonus,
    'walletBalanceMinor',  v_wallet.balance_minor
  );
end;
$$;

revoke all on function public.get_plan_state_for_user(uuid, text) from public, anon;
grant execute on function public.get_plan_state_for_user(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. admin_grant_plan — grant buyer_starter or vendor_pro for N days
-- ---------------------------------------------------------------------------
create or replace function public.admin_grant_plan(
  p_user_id  uuid,
  p_mode     text,
  p_plan_slug text,
  p_days     integer,
  p_reason   text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan_id    text;
  v_version    integer;
  v_starts     timestamptz := timezone('utc', now());
  v_ends       timestamptz;
  v_sub_id     uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'user_required' using errcode = '22023';
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'mode_invalid' using errcode = '22023';
  end if;
  if coalesce(p_days, 0) < 1 or p_days > 3650 then
    raise exception 'days_invalid' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  -- Resolve the plan — must match audience and not be free.
  select p.id, pv.version
    into v_plan_id, v_version
    from public.plans p
    join public.plan_versions pv on pv.plan_id = p.id
   where p.slug = p_plan_slug
     and p.audience = p_mode
     and p.disabled = false
     and p.slug not in ('buyer_free', 'vendor_free')
   order by pv.version desc
   limit 1;

  if v_plan_id is null then
    raise exception 'plan_not_found' using errcode = 'P0002';
  end if;

  v_ends := v_starts + make_interval(days => p_days);

  -- Expire any active plan for this mode so it doesn't overlap.
  update public.subscriptions
     set status = 'cancelled',
         ends_at = v_starts,
         updated_at = timezone('utc', now())
   where user_id = p_user_id
     and mode = p_mode
     and status = 'active';

  insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
  values (p_user_id, v_plan_id, v_version, p_mode, v_starts, v_ends, 'active')
  returning id into v_sub_id;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text),
    'admin.grant_plan',
    'subscriptions',
    p_user_id::text,
    jsonb_build_object(
      'mode', p_mode,
      'plan_slug', p_plan_slug,
      'plan_id', v_plan_id,
      'days', p_days,
      'ends_at', v_ends,
      'reason', left(trim(p_reason), 500),
      'subscription_id', v_sub_id
    )
  );

  return jsonb_build_object(
    'ok', true,
    'subscription_id', v_sub_id,
    'plan_id', v_plan_id,
    'plan_slug', p_plan_slug,
    'mode', p_mode,
    'ends_at', v_ends
  );
end;
$$;

revoke all on function public.admin_grant_plan(uuid, text, text, integer, text) from public, anon;
grant execute on function public.admin_grant_plan(uuid, text, text, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. admin_revoke_plan — downgrade to free, effective immediately
-- ---------------------------------------------------------------------------
create or replace function public.admin_revoke_plan(
  p_user_id uuid,
  p_mode    text,
  p_reason  text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_revoked integer := 0;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'user_required' using errcode = '22023';
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'mode_invalid' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  update public.subscriptions
     set status = 'cancelled',
         ends_at = timezone('utc', now()),
         updated_at = timezone('utc', now())
   where user_id = p_user_id
     and mode = p_mode
     and status = 'active'
     and plan_id not in (
       select p.id from public.plans p
        where p.slug in ('buyer_free', 'vendor_free')
     );

  get diagnostics v_revoked = row_count;

  -- Ensure a free plan slot is created immediately.
  perform public.ensure_plan_assignment(p_user_id, p_mode);

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text),
    'admin.revoke_plan',
    'subscriptions',
    p_user_id::text,
    jsonb_build_object(
      'mode', p_mode,
      'revoked', v_revoked,
      'reason', left(trim(p_reason), 500)
    )
  );

  return jsonb_build_object(
    'ok', true,
    'mode', p_mode,
    'revoked', v_revoked
  );
end;
$$;

revoke all on function public.admin_revoke_plan(uuid, text, text) from public, anon;
grant execute on function public.admin_revoke_plan(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. admin_grant_credits — adds a 'grant' ledger entry
-- ---------------------------------------------------------------------------
create or replace function public.admin_grant_credits(
  p_user_id       uuid,
  p_mode          text,
  p_amount_credits integer,
  p_reason        text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'user_required' using errcode = '22023';
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'mode_invalid' using errcode = '22023';
  end if;
  if coalesce(p_amount_credits, 0) < 1 then
    raise exception 'amount_invalid' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  v_result := public.credit_ledger_apply(
    p_user_id,
    p_mode,
    'grant',
    p_amount_credits,
    left(trim(p_reason), 500),
    null,
    auth.uid(),
    jsonb_build_object('admin_grant', true)
  );

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text),
    'admin.grant_credits',
    'credit_ledger',
    p_user_id::text,
    jsonb_build_object(
      'mode', p_mode,
      'amount_credits', p_amount_credits,
      'reason', left(trim(p_reason), 500),
      'ledger_id', v_result->>'ledger_id',
      'balance_after', v_result->>'balance_after'
    )
  );

  return v_result;
end;
$$;

revoke all on function public.admin_grant_credits(uuid, text, integer, text) from public, anon;
grant execute on function public.admin_grant_credits(uuid, text, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. admin_revoke_credits — adds a 'void' ledger entry (reduces balance)
-- ---------------------------------------------------------------------------
create or replace function public.admin_revoke_credits(
  p_user_id       uuid,
  p_mode          text,
  p_amount_credits integer,
  p_reason        text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'user_required' using errcode = '22023';
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'mode_invalid' using errcode = '22023';
  end if;
  if coalesce(p_amount_credits, 0) < 1 then
    raise exception 'amount_invalid' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  v_result := public.credit_ledger_apply(
    p_user_id,
    p_mode,
    'void',
    p_amount_credits,
    left(trim(p_reason), 500),
    null,
    auth.uid(),
    jsonb_build_object('admin_revoke', true)
  );

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text),
    'admin.revoke_credits',
    'credit_ledger',
    p_user_id::text,
    jsonb_build_object(
      'mode', p_mode,
      'amount_credits', p_amount_credits,
      'reason', left(trim(p_reason), 500),
      'ledger_id', v_result->>'ledger_id',
      'balance_after', v_result->>'balance_after',
      'ok', v_result->>'ok'
    )
  );

  return v_result;
end;
$$;

revoke all on function public.admin_revoke_credits(uuid, text, integer, text) from public, anon;
grant execute on function public.admin_revoke_credits(uuid, text, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. admin_reset_usage — replaces admin_reset_buyer_request_usage
--    Meters: request, relay_message, chat_message, assist_suggestion,
--            autopilot, whatsapp_free_asks, lead_alert, ai_call, stt
--    Pass p_meters as a text array; null means all meters for the mode.
-- ---------------------------------------------------------------------------
create or replace function public.admin_reset_usage(
  p_user_id uuid,
  p_mode    text,
  p_meters  text[] default null,
  p_reason  text   default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted   integer := 0;
  v_wa_reset  integer := 0;
  v_period    timestamptz := date_trunc('month', timezone('utc', now()));

  -- type column values that map to each named meter
  v_buyer_meters   constant text[] := array[
    'request','relay_message','assist_suggestion','ai_suggestion',
    'autopilot_session','lead_alert','chat_message','ai_call','stt_minute',
    'wa_service','wa_template'
  ];
  v_vendor_meters  constant text[] := array[
    'chat_message','lead_alert','ai_call','stt_minute',
    'relay_message','assist_suggestion','ai_suggestion','autopilot_session'
  ];

  -- Canonical meter names → usage_events type values
  v_meter_map jsonb := '{
    "request":          ["request"],
    "relay_message":    ["relay_message"],
    "chat":             ["relay_message","wa_service","wa_template"],
    "assist_suggestion":["assist_suggestion","ai_suggestion"],
    "autopilot":        ["autopilot_session"],
    "whatsapp_free_asks":["whatsapp_free_asks"],
    "lead_alert":       ["lead_alert"],
    "chat_message":     ["chat_message"],
    "ai_call":          ["ai_call"],
    "stt":              ["stt_minute"]
  }'::jsonb;

  v_types_to_delete text[];
  v_m               text;
  v_arr             jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'user_required' using errcode = '22023';
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'mode_invalid' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  -- Build the set of usage_events.type values to delete.
  v_types_to_delete := '{}';

  if p_meters is null then
    -- All meters: use the full set for the mode.
    v_types_to_delete := case
      when p_mode = 'buyer' then v_buyer_meters
      else v_vendor_meters
    end;
  else
    foreach v_m in array p_meters loop
      v_arr := v_meter_map -> v_m;
      if v_arr is not null then
        select array_agg(distinct t)
          into v_types_to_delete
          from (
            select unnest(v_types_to_delete)
            union
            select jsonb_array_elements_text(v_arr)
          ) as t(t);
      end if;
    end loop;
  end if;

  -- Delete matching usage_events for the current period.
  if array_length(v_types_to_delete, 1) > 0 then
    delete from public.usage_events u
     where u.user_id = p_user_id
       and coalesce(u.mode, p_mode) = p_mode
       and u.type = any(v_types_to_delete)
       and u.created_at >= v_period;

    get diagnostics v_deleted = row_count;
  end if;

  -- Reset WhatsApp free asks if the meter was requested (or all meters).
  if p_meters is null
     or 'whatsapp_free_asks' = any(p_meters)
     or 'request' = any(p_meters) then
    update public.whatsapp_identities wi
       set free_requests_used = 0
     where wi.user_id = p_user_id
       and coalesce(wi.free_requests_used, 0) > 0;
    get diagnostics v_wa_reset = row_count;
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text),
    'admin.reset_usage',
    'usage_events',
    p_user_id::text,
    jsonb_build_object(
      'mode', p_mode,
      'meters', coalesce(p_meters, array['all']),
      'types_deleted', v_types_to_delete,
      'deleted', v_deleted,
      'whatsapp_free_reset', v_wa_reset,
      'reason', left(trim(p_reason), 500)
    )
  );

  return jsonb_build_object(
    'ok', true,
    'deleted', v_deleted,
    'whatsapp_free_reset', v_wa_reset,
    'mode', p_mode,
    'meters', coalesce(p_meters, array['all'])
  );
end;
$$;

revoke all on function public.admin_reset_usage(uuid, text, text[], text) from public, anon;
grant execute on function public.admin_reset_usage(uuid, text, text[], text) to authenticated;

-- Keep the old name as a thin wrapper so existing callers don't break.
create or replace function public.admin_reset_buyer_request_usage(
  p_user_id uuid,
  p_reason  text
)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.admin_reset_usage(p_user_id, 'buyer', array['request','whatsapp_free_asks'], p_reason);
$$;

revoke all on function public.admin_reset_buyer_request_usage(uuid, text) from public, anon;
grant execute on function public.admin_reset_buyer_request_usage(uuid, text) to authenticated;
