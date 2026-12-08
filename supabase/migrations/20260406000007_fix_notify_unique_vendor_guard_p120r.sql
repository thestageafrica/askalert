-- Prompt 120R: Drop notify() 6-arg overload to fix "function not unique" errors,
-- add vendor-active guards on admin RPCs, add admin_get_vendor_state helper.
-- Down: supabase/rollbacks/20260406000007_fix_notify_unique_vendor_guard_p120r.down.sql

-- ---------------------------------------------------------------------------
-- 1. Drop the 6-arg notify() compat overload.
--    With two overloads (6-arg and 8-arg), PostgreSQL cannot choose between
--    them when callers use named params that match both signatures.
--    The 8-arg function already has defaults for p_deep_link/p_id/p_tx_ref,
--    so every existing caller continues to work without any changes.
-- ---------------------------------------------------------------------------
drop function if exists public.notify(text, text, text, jsonb, text, text);

-- Migration test: assert exactly one public.notify() now exists.
do $$
declare v_count integer;
begin
  select count(*) into v_count
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'notify';
  if v_count <> 1 then
    raise exception 'notify() overload check: expected 1, found %', v_count;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. admin_get_vendor_state — returns the vendor state string for a user.
--    Returns: 'none' | 'draft' | 'pending_review' | 'active' |
--             'rejected' | 'suspended'
--    'active' means vendor_profiles.status = 'approved'.
--    'pending_review' covers both 'pending_review' and 'needs_info'.
-- ---------------------------------------------------------------------------
create or replace function public.admin_get_vendor_state(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select case
        when status = 'approved'                       then 'active'
        when status in ('pending_review','needs_info') then 'pending_review'
        else status::text
      end
      from public.vendor_profiles
      where user_id = p_user_id
      limit 1
    ),
    'none'
  );
$$;

revoke all on function public.admin_get_vendor_state(uuid) from public, anon;
grant execute on function public.admin_get_vendor_state(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. assert_vendor_active — shared guard for all vendor-mode admin ops.
--    Raises 'vendor_not_active' if p_mode = 'vendor' and no approved profile.
-- ---------------------------------------------------------------------------
create or replace function public.assert_vendor_active(p_user_id uuid, p_mode text)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_mode = 'vendor' then
    if not exists (
      select 1 from public.vendor_profiles
       where user_id = p_user_id and status = 'approved'
    ) then
      raise exception 'vendor_not_active' using errcode = '22023';
    end if;
  end if;
end;
$$;

-- Called only by security-definer admin RPCs — no external grants.

-- ---------------------------------------------------------------------------
-- 4–8. Rewrite admin RPCs to call assert_vendor_active() before acting.
--      notify() calls now resolve to the single 8-arg overload unambiguously.
-- ---------------------------------------------------------------------------

-- 4. admin_grant_plan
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
  v_plan_name  text;
  v_starts     timestamptz := timezone('utc', now());
  v_ends       timestamptz;
  v_sub_id     uuid;
  v_notif_id   uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then raise exception 'user_required' using errcode = '22023'; end if;
  if p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  if coalesce(p_days, 0) < 1 or p_days > 3650 then raise exception 'days_invalid' using errcode = '22023'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;

  -- Vendor-active guard: refuse vendor-mode ops for users with no active vendor profile.
  perform public.assert_vendor_active(p_user_id, p_mode);

  select p.id, pv.version, p.name
    into v_plan_id, v_version, v_plan_name
    from public.plans p
    join public.plan_versions pv on pv.plan_id = p.id
   where p.slug = p_plan_slug and p.audience = p_mode
     and p.disabled = false and p.slug not in ('buyer_free', 'vendor_free')
   order by pv.version desc limit 1;

  if v_plan_id is null then raise exception 'plan_not_found' using errcode = 'P0002'; end if;

  v_ends := v_starts + make_interval(days => p_days);

  update public.subscriptions
     set status = 'cancelled', ends_at = v_starts, updated_at = timezone('utc', now())
   where user_id = p_user_id and mode = p_mode and status = 'active';

  insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
  values (p_user_id, v_plan_id, v_version, p_mode, v_starts, v_ends, 'active')
  returning id into v_sub_id;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'admin.grant_plan', 'subscriptions', p_user_id,
    jsonb_build_object('mode', p_mode, 'plan_slug', p_plan_slug, 'plan_id', v_plan_id,
                       'days', p_days, 'ends_at', v_ends, 'reason', left(trim(p_reason), 500),
                       'subscription_id', v_sub_id)
  );

  v_notif_id := public.notify(
    p_user_id    := p_user_id::text,
    p_mode       := p_mode,
    p_event_key  := 'admin.grant_plan',
    p_params     := jsonb_build_object(
                      'plan_name', coalesce(v_plan_name, p_plan_slug),
                      'ends_at',   to_char(v_ends at time zone 'Africa/Lagos', 'Mon DD, YYYY')
                    ),
    p_dedupe_key := 'admin.grant_plan:' || v_sub_id::text
  );

  return jsonb_build_object(
    'ok', true, 'subscription_id', v_sub_id, 'plan_id', v_plan_id,
    'plan_slug', p_plan_slug, 'mode', p_mode, 'ends_at', v_ends,
    'notification_id', v_notif_id
  );
end;
$$;

revoke all on function public.admin_grant_plan(uuid, text, text, integer, text) from public, anon;
grant execute on function public.admin_grant_plan(uuid, text, text, integer, text) to authenticated;

-- 5. admin_revoke_plan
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
  v_revoked  integer := 0;
  v_notif_id uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then raise exception 'user_required' using errcode = '22023'; end if;
  if p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;

  perform public.assert_vendor_active(p_user_id, p_mode);

  update public.subscriptions
     set status = 'cancelled', ends_at = timezone('utc', now()), updated_at = timezone('utc', now())
   where user_id = p_user_id and mode = p_mode and status = 'active'
     and plan_id not in (select p.id from public.plans p where p.slug in ('buyer_free', 'vendor_free'));
  get diagnostics v_revoked = row_count;

  perform public.ensure_plan_assignment(p_user_id, p_mode);

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'admin.revoke_plan', 'subscriptions', p_user_id,
    jsonb_build_object('mode', p_mode, 'revoked', v_revoked, 'reason', left(trim(p_reason), 500))
  );

  v_notif_id := public.notify(
    p_user_id    := p_user_id::text,
    p_mode       := p_mode,
    p_event_key  := 'admin.revoke_plan',
    p_params     := jsonb_build_object('mode', p_mode),
    p_dedupe_key := 'admin.revoke_plan:' || p_user_id::text || ':' || p_mode || ':' ||
                    to_char(timezone('utc', now()), 'YYYY-MM-DD-HH24')
  );

  return jsonb_build_object('ok', true, 'mode', p_mode, 'revoked', v_revoked, 'notification_id', v_notif_id);
end;
$$;

revoke all on function public.admin_revoke_plan(uuid, text, text) from public, anon;
grant execute on function public.admin_revoke_plan(uuid, text, text) to authenticated;

-- 6. admin_reset_usage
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

  v_buyer_meters   constant text[] := array[
    'request','relay_message','assist_suggestion','ai_suggestion',
    'autopilot_session','lead_alert','chat_message','ai_call','stt_minute',
    'wa_service','wa_template'
  ];
  v_vendor_meters  constant text[] := array[
    'chat_message','lead_alert','ai_call','stt_minute',
    'relay_message','assist_suggestion','ai_suggestion','autopilot_session'
  ];

  v_meter_map jsonb := '{
    "request":           ["request"],
    "relay_message":     ["relay_message"],
    "chat":              ["relay_message","wa_service","wa_template"],
    "assist_suggestion": ["assist_suggestion","ai_suggestion"],
    "autopilot":         ["autopilot_session"],
    "whatsapp_free_asks":["whatsapp_free_asks"],
    "lead_alert":        ["lead_alert"],
    "chat_message":      ["chat_message"],
    "ai_call":           ["ai_call"],
    "stt":               ["stt_minute"]
  }'::jsonb;

  v_types_to_delete text[];
  v_m               text;
  v_arr             jsonb;
  v_meters_label    text;
  v_notif_id        uuid;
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

  perform public.assert_vendor_active(p_user_id, p_mode);

  v_types_to_delete := '{}';

  if p_meters is null then
    v_types_to_delete := case
      when p_mode = 'buyer' then v_buyer_meters
      else v_vendor_meters
    end;
    v_meters_label := 'All your usage meters were refreshed.';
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
    v_meters_label := 'Refreshed: ' || array_to_string(p_meters, ', ') || '.';
  end if;

  if array_length(v_types_to_delete, 1) > 0 then
    delete from public.usage_events u
     where u.user_id = p_user_id
       and coalesce(u.mode, p_mode) = p_mode
       and u.type = any(v_types_to_delete)
       and u.created_at >= v_period;
    get diagnostics v_deleted = row_count;
  end if;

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
    p_user_id,
    jsonb_build_object(
      'mode', p_mode,
      'meters', coalesce(p_meters, array['all']),
      'types_deleted', v_types_to_delete,
      'deleted', v_deleted,
      'whatsapp_free_reset', v_wa_reset,
      'reason', left(trim(p_reason), 500)
    )
  );

  v_notif_id := public.notify(
    p_user_id    := p_user_id::text,
    p_mode       := p_mode,
    p_event_key  := 'admin.reset_usage',
    p_params     := jsonb_build_object('meters_label', v_meters_label),
    p_dedupe_key := 'admin.reset_usage:' || p_user_id::text || ':' || p_mode || ':' ||
                    to_char(timezone('utc', now()), 'YYYY-MM-DD')
  );

  return jsonb_build_object(
    'ok', true,
    'deleted', v_deleted,
    'whatsapp_free_reset', v_wa_reset,
    'mode', p_mode,
    'meters', coalesce(p_meters, array['all']),
    'notification_id', v_notif_id
  );
end;
$$;

revoke all on function public.admin_reset_usage(uuid, text, text[], text) from public, anon;
grant execute on function public.admin_reset_usage(uuid, text, text[], text) to authenticated;

-- 7. admin_grant_credits
create or replace function public.admin_grant_credits(
  p_user_id        uuid,
  p_mode           text,
  p_amount_credits integer,
  p_reason         text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result   jsonb;
  v_notif_id uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then raise exception 'user_required' using errcode = '22023'; end if;
  if p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  if coalesce(p_amount_credits, 0) < 1 then raise exception 'amount_invalid' using errcode = '22023'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;

  perform public.assert_vendor_active(p_user_id, p_mode);

  v_result := public.credit_ledger_apply(
    p_user_id, p_mode, 'grant', p_amount_credits,
    left(trim(p_reason), 500), null, auth.uid(), jsonb_build_object('admin_grant', true)
  );

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'admin.grant_credits', 'credit_ledger', p_user_id,
    jsonb_build_object('mode', p_mode, 'amount_credits', p_amount_credits,
                       'reason', left(trim(p_reason), 500),
                       'ledger_id', v_result->>'ledger_id', 'balance_after', v_result->>'balance_after')
  );

  v_notif_id := public.notify(
    p_user_id    := p_user_id::text,
    p_mode       := p_mode,
    p_event_key  := 'admin.grant_credits',
    p_params     := jsonb_build_object(
                      'amount_credits', p_amount_credits::text,
                      'balance_after',  coalesce(v_result->>'balance_after', '?')
                    ),
    p_dedupe_key := 'admin.grant_credits:' || coalesce(v_result->>'ledger_id', gen_random_uuid()::text)
  );

  return v_result || jsonb_build_object('notification_id', v_notif_id);
end;
$$;

revoke all on function public.admin_grant_credits(uuid, text, integer, text) from public, anon;
grant execute on function public.admin_grant_credits(uuid, text, integer, text) to authenticated;

-- 8. admin_revoke_credits
create or replace function public.admin_revoke_credits(
  p_user_id        uuid,
  p_mode           text,
  p_amount_credits integer,
  p_reason         text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result   jsonb;
  v_notif_id uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then raise exception 'user_required' using errcode = '22023'; end if;
  if p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  if coalesce(p_amount_credits, 0) < 1 then raise exception 'amount_invalid' using errcode = '22023'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;

  perform public.assert_vendor_active(p_user_id, p_mode);

  v_result := public.credit_ledger_apply(
    p_user_id, p_mode, 'void', p_amount_credits,
    left(trim(p_reason), 500), null, auth.uid(), jsonb_build_object('admin_revoke', true)
  );

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'admin.revoke_credits', 'credit_ledger', p_user_id,
    jsonb_build_object('mode', p_mode, 'amount_credits', p_amount_credits,
                       'reason', left(trim(p_reason), 500),
                       'ledger_id', v_result->>'ledger_id', 'balance_after', v_result->>'balance_after',
                       'ok', v_result->>'ok')
  );

  v_notif_id := public.notify(
    p_user_id    := p_user_id::text,
    p_mode       := p_mode,
    p_event_key  := 'admin.revoke_credits',
    p_params     := jsonb_build_object(
                      'amount_credits', p_amount_credits::text,
                      'balance_after',  coalesce(v_result->>'balance_after', '?')
                    ),
    p_dedupe_key := 'admin.revoke_credits:' || coalesce(v_result->>'ledger_id', gen_random_uuid()::text)
  );

  return v_result || jsonb_build_object('notification_id', v_notif_id);
end;
$$;

revoke all on function public.admin_revoke_credits(uuid, text, integer, text) from public, anon;
grant execute on function public.admin_revoke_credits(uuid, text, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Update admin_list_users to include vendor_state so the detail page can
--    read it without an extra round-trip.
--    Must drop first because adding a column changes the return type.
-- ---------------------------------------------------------------------------
drop function if exists public.admin_list_users(text);

create or replace function public.admin_list_users(p_query text default '')
returns table (
  user_id      uuid,
  email        text,
  display_name text,
  phone_e164   text,
  roles        text[],
  created_at   timestamptz,
  vendor_state text
)
language sql
security definer
set search_path = public
as $$
  select
    p.id,
    coalesce(au.email, ''),
    coalesce(p.display_name, ''),
    coalesce(p.phone_e164, ''),
    coalesce(
      (
        select array_agg(ur.role order by ur.role)
        from public.user_roles ur
        where ur.user_id = p.id
      ),
      '{}'::text[]
    ),
    p.created_at,
    coalesce(
      (
        select case
          when vp.status = 'approved'                       then 'active'
          when vp.status in ('pending_review','needs_info') then 'pending_review'
          else vp.status::text
        end
        from public.vendor_profiles vp
        where vp.user_id = p.id
        limit 1
      ),
      'none'
    )
  from public.profiles p
  left join auth.users au on au.id = p.id
  where public.is_admin()
    and (
      coalesce(p_query, '') = ''
      or p.display_name ilike '%' || p_query || '%'
      or coalesce(p.phone_e164, '') ilike '%' || p_query || '%'
      or coalesce(au.email, '') ilike '%' || p_query || '%'
    )
  order by p.created_at desc
  limit 100;
$$;

revoke all on function public.admin_list_users(text) from public;
grant execute on function public.admin_list_users(text) to authenticated;
