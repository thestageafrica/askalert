-- Prompt 97 (cont): plan snapshot, admin billing RPCs, engine wiring.

-- ---------------------------------------------------------------------------
-- 1. Snapshot + sandbox purchase
-- ---------------------------------------------------------------------------

create or replace function public.get_my_plan_state(p_mode text default 'buyer')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_mode text := lower(coalesce(p_mode, 'buyer'));
  v_sub public.subscriptions;
  v_limits jsonb;
  v_features jsonb;
  v_wallet public.credit_wallets;
  v_plan public.plans;
  v_usage jsonb;
  v_bonus integer := 0;
  v_pack integer := 100000;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if v_mode not in ('buyer', 'vendor') then
    raise exception 'mode_invalid' using errcode = '22023';
  end if;

  v_sub := public.ensure_plan_assignment(v_uid, v_mode);
  v_limits := public.plan_limits_for_subscription(v_sub);
  v_features := public.plan_features_for_subscription(v_sub);
  v_wallet := public.ensure_credit_wallet(v_uid, v_mode);
  select * into v_plan from public.plans where id = v_sub.plan_id;

  begin
    select (value #>> '{}')::integer into v_pack
      from public.app_settings where key = 'credit_pack_minor';
  exception when others then
    v_pack := 100000;
  end;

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
    'walletBalanceMinor', v_wallet.balance_minor,
    'creditPackMinor', coalesce(v_pack, 100000)
  );
end;
$$;

revoke all on function public.get_my_plan_state(text) from public;
grant execute on function public.get_my_plan_state(text) to authenticated, service_role;

create or replace function public.sandbox_complete_plan_purchase(
  p_kind text,
  p_mode text default 'buyer'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_mode text := lower(coalesce(p_mode, 'buyer'));
  v_kind text := lower(coalesce(p_kind, ''));
  v_pack integer;
  v_ledger jsonb;
  v_plan_id text;
  v_version integer;
  v_period integer := 30;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if v_mode not in ('buyer', 'vendor') then
    raise exception 'mode_invalid' using errcode = '22023';
  end if;
  if v_kind not in ('starter_pass', 'credit_pack') then
    raise exception 'purchase_kind_invalid' using errcode = '22023';
  end if;

  if v_kind = 'credit_pack' then
    begin
      select (value #>> '{}')::integer into v_pack
        from public.app_settings where key = 'credit_pack_minor';
    exception when others then
      v_pack := 100000;
    end;
    v_pack := coalesce(v_pack, 100000);
    v_ledger := public.credit_ledger_apply(
      v_uid, v_mode, 'grant', v_pack,
      'Sandbox credit pack',
      'sandbox_credit_pack:' || v_uid::text || ':' || gen_random_uuid()::text,
      v_uid,
      jsonb_build_object('kind', 'credit_pack', 'sandbox', true)
    );
    return jsonb_build_object(
      'ok', true,
      'kind', v_kind,
      'ledger', v_ledger,
      'state', public.get_my_plan_state(v_mode)
    );
  end if;

  if v_mode <> 'buyer' then
    raise exception 'starter_buyer_only' using errcode = '22023';
  end if;

  update public.subscriptions
     set status = 'cancelled', updated_at = timezone('utc', now())
   where user_id = v_uid and mode = 'buyer' and status = 'active';

  select p.id, pv.version, pv.period_days
    into v_plan_id, v_version, v_period
    from public.plans p
    join public.plan_versions pv on pv.plan_id = p.id
   where p.slug = 'buyer_starter' and p.disabled = false
   order by pv.version desc
   limit 1;

  insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
  values (
    v_uid, v_plan_id, v_version, 'buyer',
    timezone('utc', now()),
    timezone('utc', now()) + make_interval(days => coalesce(v_period, 30)),
    'active'
  );

  return jsonb_build_object('ok', true, 'kind', v_kind, 'state', public.get_my_plan_state('buyer'));
end;
$$;

revoke all on function public.sandbox_complete_plan_purchase(text, text) from public;
grant execute on function public.sandbox_complete_plan_purchase(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Admin usage / cost / grant / void
-- ---------------------------------------------------------------------------

create or replace function public.admin_list_usage_users(p_query text default '')
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_q text := lower(trim(coalesce(p_query, '')));
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(row_to_json(t)::jsonb)
    from (
      select
        s.user_id::text as user_id,
        coalesce(pr.display_name, s.user_id::text) as display_name,
        s.mode as audience,
        s.plan_id,
        s.version as plan_version,
        jsonb_build_object(
          'requests', public.usage_count_for_meter(s.user_id, s.mode, 'request'),
          'relayedMessages', public.usage_count_for_meter(s.user_id, s.mode, 'relay_message'),
          'aiSuggestions', public.usage_count_for_meter(s.user_id, s.mode, 'assist_suggestion'),
          'leadAlerts', public.usage_count_for_meter(s.user_id, s.mode, 'lead_alert'),
          'chatMessages', public.usage_count_for_meter(s.user_id, s.mode, 'chat_message')
        ) as usage,
        coalesce(w.balance_minor, 0) as wallet_balance_minor
      from public.subscriptions s
      left join public.profiles pr on pr.id = s.user_id
      left join public.credit_wallets w on w.user_id = s.user_id and w.mode = s.mode
      where s.status = 'active'
        and (
          v_q = ''
          or lower(coalesce(pr.display_name, '')) like '%' || v_q || '%'
          or s.user_id::text like '%' || v_q || '%'
        )
      order by pr.display_name nulls last
      limit 200
    ) t
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_list_usage_users(text) from public;
grant execute on function public.admin_list_usage_users(text) to authenticated;

create or replace function public.admin_list_usage_events(
  p_user_id uuid default null,
  p_type text default null,
  p_limit integer default 200
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(row_to_json(t)::jsonb)
    from (
      select
        u.id::text as id,
        u.user_id::text as user_id,
        u.type,
        u.units,
        u.est_cost_minor as est_cost_minor,
        u.created_at as created_at,
        u.request_id,
        u.mode,
        u.action
      from public.usage_events u
      where (p_user_id is null or u.user_id = p_user_id)
        and (p_type is null or p_type = '' or p_type = 'all' or u.type = p_type)
      order by u.created_at desc
      limit greatest(least(coalesce(p_limit, 200), 1000), 1)
    ) t
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_list_usage_events(uuid, text, integer) from public;
grant execute on function public.admin_list_usage_events(uuid, text, integer) to authenticated;

create or replace function public.admin_grant_credits(
  p_user_id uuid,
  p_mode text,
  p_amount_credits integer,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ledger jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  v_ledger := public.credit_ledger_apply(
    p_user_id,
    lower(p_mode),
    'grant',
    p_amount_credits,
    trim(p_reason),
    'admin_grant:' || p_user_id::text || ':' || gen_random_uuid()::text,
    auth.uid(),
    jsonb_build_object('source', 'admin')
  );

  perform public.admin_write_audit(
    'grant_credits',
    'credit_ledger',
    p_user_id::text,
    jsonb_build_object('mode', p_mode, 'amount', p_amount_credits, 'reason', left(trim(p_reason), 200))
  );

  return v_ledger;
end;
$$;

revoke all on function public.admin_grant_credits(uuid, text, integer, text) from public;
grant execute on function public.admin_grant_credits(uuid, text, integer, text) to authenticated;

create or replace function public.admin_void_credits(
  p_user_id uuid,
  p_mode text,
  p_amount_credits integer,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ledger jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  v_ledger := public.credit_ledger_apply(
    p_user_id,
    lower(p_mode),
    'void',
    p_amount_credits,
    trim(p_reason),
    'admin_void:' || p_user_id::text || ':' || gen_random_uuid()::text,
    auth.uid(),
    jsonb_build_object('source', 'admin')
  );

  if not coalesce((v_ledger->>'ok')::boolean, false) then
    return v_ledger;
  end if;

  perform public.admin_write_audit(
    'void_credits',
    'credit_ledger',
    p_user_id::text,
    jsonb_build_object('mode', p_mode, 'amount', p_amount_credits, 'reason', left(trim(p_reason), 200))
  );

  return v_ledger;
end;
$$;

revoke all on function public.admin_void_credits(uuid, text, integer, text) from public;
grant execute on function public.admin_void_credits(uuid, text, integer, text) to authenticated;

create or replace function public.admin_get_unit_costs()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((select value from public.app_settings where key = 'unit_costs_minor'), '{}'::jsonb);
end;
$$;

revoke all on function public.admin_get_unit_costs() from public;
grant execute on function public.admin_get_unit_costs() to authenticated;

create or replace function public.admin_set_unit_costs(p_costs jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_costs is null or jsonb_typeof(p_costs) <> 'object' then
    raise exception 'costs_invalid' using errcode = '22023';
  end if;

  insert into public.app_settings (key, value)
  values ('unit_costs_minor', p_costs)
  on conflict (key) do update set value = excluded.value, updated_at = timezone('utc', now());

  perform public.admin_write_audit(
    'set_unit_costs',
    'app_settings',
    '00000000-0000-4000-8000-000000000097',
    jsonb_build_object('updated', true)
  );

  return p_costs;
end;
$$;

revoke all on function public.admin_set_unit_costs(jsonb) from public;
grant execute on function public.admin_set_unit_costs(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Wire request_check_entitlement → consume_entitlement (records usage)
-- ---------------------------------------------------------------------------

create or replace function public.request_check_entitlement(
  p_channel text,
  p_buyer_user_id uuid,
  p_whatsapp_identity_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_allowance integer := 1;
  v_free_used integer;
  v_key text;
begin
  if p_buyer_user_id is not null then
    v_key := 'create_request:' || p_buyer_user_id::text || ':' || coalesce(
      nullif(current_setting('askalert.request_idempotency', true), ''),
      gen_random_uuid()::text
    );
    perform public.consume_entitlement_or_raise(
      p_buyer_user_id,
      'buyer',
      'create_request',
      jsonb_build_object('channel', p_channel),
      v_key
    );
    perform set_config('askalert.consume_create_request', '1', true);
    return;
  end if;

  if p_channel = 'whatsapp' and p_whatsapp_identity_id is not null then
    select coalesce((value ->> 'allowance')::integer, 1) into v_allowance
      from public.app_settings where key = 'whatsapp.new_user_free_requests';
    select free_requests_used into v_free_used
      from public.whatsapp_identities
     where id = p_whatsapp_identity_id;
    if not found then
      raise exception 'buyer_required' using errcode = '22023';
    end if;
    if coalesce(v_free_used, 0) >= coalesce(v_allowance, 1) then
      raise exception 'plan_limit_reached' using errcode = 'P0001';
    end if;
  end if;
end;
$$;

revoke all on function public.request_check_entitlement(text, uuid, uuid) from public, anon, authenticated;

-- Skip duplicate usage_events insert when consume already recorded create_request.
create or replace function public.request_record_create_usage(
  p_buyer_user_id uuid,
  p_request_id text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_buyer_user_id is null then
    return;
  end if;
  if current_setting('askalert.consume_create_request', true) = '1' then
    update public.usage_events u
       set request_id = coalesce(u.request_id, p_request_id)
     where u.id = (
       select e.id
         from public.usage_events e
        where e.user_id = p_buyer_user_id
          and e.type = 'request'
          and coalesce(e.mode, 'buyer') = 'buyer'
          and e.created_at >= timezone('utc', now()) - interval '2 minutes'
          and (e.request_id is null or e.request_id = '')
        order by e.created_at desc
        limit 1
     );
    return;
  end if;
  insert into public.usage_events (user_id, request_id, type, units, est_cost_minor, mode, action)
  values (p_buyer_user_id, p_request_id, 'request', 1, 0, 'buyer', 'create_request');
end;
$$;

revoke all on function public.request_record_create_usage(uuid, text) from public, anon, authenticated;
grant execute on function public.request_record_create_usage(uuid, text) to service_role;
