-- Phase 14, prompt 147: feature switches, a locked sandbox purchase, no spending in the wrong mode,
-- and the wallet ledger for staff.
-- Down: supabase/rollbacks/20261211000350_feature_switches_and_wallet_guards.down.sql

create table if not exists public.feature_switches (
  key        text primary key check (key ~ '^[a-z_]{3,60}$'),
  enabled    boolean not null default false,
  reason     text,
  updated_by uuid,
  updated_at timestamptz not null default timezone('utc', now())
);
alter table public.feature_switches enable row level security;
revoke all on public.feature_switches from anon, authenticated;
grant select, insert, update on public.feature_switches to service_role;
drop policy if exists feature_switches_service on public.feature_switches;
create policy feature_switches_service on public.feature_switches to service_role using (true) with check (true);

-- Photo attach is already live, so it starts on. Everything new starts off.
insert into public.feature_switches (key, enabled) values
  ('sandbox_purchases', false), ('credit_packs', false), ('usage_history', false),
  ('chat_photos_buyer', true), ('chat_photos_vendor', true)
on conflict (key) do nothing;

create or replace function public.feature_on(p_key text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select enabled from public.feature_switches where key = p_key), false);
$$;
revoke all on function public.feature_on(text) from public, anon, authenticated;
grant execute on function public.feature_on(text) to service_role;

-- What the screens need to know: on or off, nothing else.
create or replace function public.my_feature_switches()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  return coalesce((select jsonb_object_agg(key, enabled) from public.feature_switches where key <> 'sandbox_purchases'), '{}'::jsonb);
end;
$$;
revoke all on function public.my_feature_switches() from public, anon;
grant execute on function public.my_feature_switches() to authenticated, service_role;

create or replace function public.admin_get_feature_switches()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('key', key, 'enabled', enabled, 'reason', reason, 'updated_at', updated_at) order by key)
                     from public.feature_switches), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_get_feature_switches() from public, anon;
grant execute on function public.admin_get_feature_switches() to authenticated, service_role;

create or replace function public.admin_set_feature_switch(p_key text, p_enabled boolean, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old boolean;
  v_on boolean := coalesce(p_enabled, false);
  v_reason text := left(btrim(coalesce(p_reason, '')), 200);
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'super_admin_required' using errcode = '42501';
  end if;
  select enabled into v_old from public.feature_switches where key = p_key for update;
  if not found then
    raise exception 'switch_not_found' using errcode = '22023';
  end if;
  if length(v_reason) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if v_old = v_on then
    return jsonb_build_object('ok', true, 'enabled', v_on, 'changed', false);
  end if;
  update public.feature_switches set enabled = v_on, reason = v_reason, updated_by = auth.uid(), updated_at = timezone('utc', now())
   where key = p_key;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'feature_switch_changed', 'feature_switches', null,
          jsonb_build_object('key', p_key, 'enabled', v_on, 'reason', v_reason));
  return jsonb_build_object('ok', true, 'enabled', v_on, 'changed', true);
end;
$$;
revoke all on function public.admin_set_feature_switch(text, boolean, text) from public, anon;
grant execute on function public.admin_set_feature_switch(text, boolean, text) to authenticated, service_role;

-- A purchase with no payment: only when a super admin switches it on, and never outside the provider's sandbox.
alter function public.sandbox_complete_plan_purchase(text, text) rename to sandbox_complete_plan_purchase_pre350;
revoke all on function public.sandbox_complete_plan_purchase_pre350(text, text) from public, anon, authenticated;
create function public.sandbox_complete_plan_purchase(p_kind text, p_mode text default 'buyer')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not public.feature_on('sandbox_purchases')
     or not coalesce((select sandbox from public.payment_provider_settings where id = 'default'), false) then
    raise exception 'sandbox_purchases_off' using errcode = '42501';
  end if;
  return public.sandbox_complete_plan_purchase_pre350(p_kind, p_mode);
end;
$$;
revoke all on function public.sandbox_complete_plan_purchase(text, text) from public, anon;
grant execute on function public.sandbox_complete_plan_purchase(text, text) to authenticated, service_role;

-- An action of one mode can no longer be charged to the other mode's allowance or wallet.
alter function public.consume_entitlement(uuid, text, text, jsonb, text) rename to consume_entitlement_pre350;
revoke all on function public.consume_entitlement_pre350(uuid, text, text, jsonb, text) from public, anon, authenticated;
create function public.consume_entitlement(p_user_id uuid, p_mode text, p_action text, p_context jsonb default '{}'::jsonb, p_idempotency_key text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mode text := lower(coalesce(p_mode, ''));
  v_action text := lower(coalesce(p_action, ''));
  v_caller uuid := auth.uid();
begin
  -- The same check the inner function makes, made here so a stranger learns nothing about modes.
  if v_caller is not null and v_caller is distinct from coalesce(p_user_id, v_caller)
     and coalesce(auth.role(), '') <> 'service_role' and not public.is_admin()
     and coalesce(current_setting('askalert.charging_other_party', true), '') <> 'on' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if (v_mode = 'vendor' and v_action in ('create_request', 'start_request', 'contact_vendors', 'autopilot_session'))
     or (v_mode = 'buyer' and v_action in ('whatsapp_lead_alert', 'instant_quote', 'quote_submit', 'select_service_area')) then
    raise exception 'action_wrong_mode' using errcode = '22023';
  end if;
  return public.consume_entitlement_pre350(p_user_id, p_mode, p_action, p_context, p_idempotency_key);
end;
$$;
revoke all on function public.consume_entitlement(uuid, text, text, jsonb, text) from public, anon;
grant execute on function public.consume_entitlement(uuid, text, text, jsonb, text) to authenticated, service_role;

create or replace function public.admin_wallet_ledger(p_user_id uuid, p_mode text, p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'mode_invalid' using errcode = '22023';
  end if;
  perform public.staff_read_record('wallet_ledger', p_user_id);
  return jsonb_build_object(
    'balance_minor', coalesce((select balance_minor from public.credit_wallets where user_id = p_user_id and mode = p_mode), 0),
    'rows', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.created_at desc)
        from (select l.id, l.entry_type, l.amount_credits, l.balance_after, l.reason, l.created_at
                from public.credit_ledger l
               where l.user_id = p_user_id and l.mode = p_mode
               order by l.created_at desc
               limit least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_wallet_ledger(uuid, text, integer) from public, anon;
grant execute on function public.admin_wallet_ledger(uuid, text, integer) to authenticated, service_role;

notify pgrst, 'reload schema';
