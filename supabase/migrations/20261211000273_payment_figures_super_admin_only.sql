-- =============================================================================
-- Migration 273: the payment figures kept outside rate_settings follow the same rule: super admin, a reason, an audit row.
--   * inspection fee limits (admin_set_fee_limit): was also open to admin_operations, took no reason,
--   * refund and cancellation windows (admin_update_booking_policy): now need a reason,
--   * pass, plan and credit pack prices (app_settings): had no screen.
-- And the booking summary says what the processing fee will be before an invoice exists.
-- Down: supabase/rollbacks/20261211000273_payment_figures_super_admin_only.down.sql
-- =============================================================================

alter function public.admin_set_fee_limit(text, text, text, integer, integer) rename to admin_set_fee_limit_pre273;
revoke all on function public.admin_set_fee_limit_pre273(text, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_set_fee_limit_pre273(text, text, text, integer, integer) to service_role;

create or replace function public.admin_set_fee_limit(
  p_category_slug text, p_service_slug text, p_tier text, p_min_minor integer, p_max_minor integer, p_reason text default '')
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_old jsonb;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if p_max_minor > 100000000 then
    raise exception 'out_of_bounds: inspection fee' using errcode = '22023';
  end if;
  v_old := case when coalesce(p_tier, '') = '' then
    (select jsonb_build_object('min_minor', inspection_fee_min_minor, 'max_minor', inspection_fee_max_minor)
       from public.catalog_service_rules where category_slug = p_category_slug and service_slug = p_service_slug)
    else
    (select jsonb_build_object('min_minor', min_minor, 'max_minor', max_minor)
       from public.inspection_fee_tier_limits where category_slug = p_category_slug and service_slug = p_service_slug and tier = p_tier)
    end;
  perform public.admin_set_fee_limit_pre273(p_category_slug, p_service_slug, p_tier, p_min_minor, p_max_minor);
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'payment_figures_changed', 'inspection_fee_limits', null, jsonb_build_object(
    'reason', left(btrim(p_reason), 500), 'category', p_category_slug, 'service', p_service_slug, 'tier', p_tier,
    'old', v_old, 'new', jsonb_build_object('min_minor', p_min_minor, 'max_minor', p_max_minor)));
end;
$$;
revoke all on function public.admin_set_fee_limit(text, text, text, integer, integer, text) from public, anon;
grant execute on function public.admin_set_fee_limit(text, text, text, integer, integer, text) to authenticated, service_role;

alter function public.admin_update_booking_policy(jsonb, text) rename to admin_update_booking_policy_pre273;
revoke all on function public.admin_update_booking_policy_pre273(jsonb, text) from public, anon, authenticated;
grant execute on function public.admin_update_booking_policy_pre273(jsonb, text) to service_role;

create or replace function public.admin_update_booking_policy(p_patch jsonb, p_note text default '')
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_keys constant text[] := array['cancel_free_hours', 'late_cancel_refund_pct', 'no_job_price_days', 'job_auto_confirm_hours'];
  v_old jsonb;
  v_res jsonb;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied: only admin_super may change booking rules' using errcode = '42501';
  end if;
  if p_patch ?| v_keys and char_length(btrim(coalesce(p_note, ''))) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select to_jsonb(s) into v_old from public.booking_policy_settings s where id = 'default';
  v_res := public.admin_update_booking_policy_pre273(p_patch, p_note);
  if p_patch ?| v_keys then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    select auth.uid()::text, 'payment_figures_changed', 'booking_policy_settings', null, jsonb_build_object(
      'reason', left(btrim(p_note), 500),
      'old', (select jsonb_object_agg(k, v_old->k) from unnest(v_keys) k),
      'new', (select jsonb_object_agg(k, to_jsonb(s)->k) from unnest(v_keys) k))
      from public.booking_policy_settings s where id = 'default';
  end if;
  return v_res;
end;
$$;
revoke all on function public.admin_update_booking_policy(jsonb, text) from public, anon;
grant execute on function public.admin_update_booking_policy(jsonb, text) to authenticated, service_role;

create or replace function public.admin_get_payment_prices()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((select jsonb_object_agg(key, (value #>> '{}')::bigint) from public.app_settings
    where key in ('buyer_starter_price_minor', 'vendor_pro_price_minor', 'credit_pack_minor')), '{}'::jsonb);
end;
$$;
revoke all on function public.admin_get_payment_prices() from public, anon;
grant execute on function public.admin_get_payment_prices() to authenticated, service_role;

create or replace function public.admin_set_payment_price(p_key text, p_value_minor integer, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_old jsonb;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_key is null or p_key not in ('buyer_starter_price_minor', 'vendor_pro_price_minor', 'credit_pack_minor') then
    raise exception 'out_of_bounds: unknown price' using errcode = '22023';
  end if;
  if p_value_minor is null or p_value_minor < 10000 or p_value_minor > 100000000 then
    raise exception 'out_of_bounds: a price is between 100 and 1,000,000 naira' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select value into v_old from public.app_settings where key = p_key;
  insert into public.app_settings (key, value) values (p_key, to_jsonb(p_value_minor))
  on conflict (key) do update set value = excluded.value;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'payment_figures_changed', 'app_settings', null,
    jsonb_build_object('reason', left(btrim(p_reason), 500), 'key', p_key, 'old', v_old, 'new', p_value_minor));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_set_payment_price(text, integer, text) from public, anon;
grant execute on function public.admin_set_payment_price(text, integer, text) to authenticated, service_role;

-- The booking summary, before any invoice: the two fee amounts the checkout will offer.
alter function public.get_booking_payment_summary(uuid, text) rename to get_booking_payment_summary_pre273;
revoke all on function public.get_booking_payment_summary_pre273(uuid, text) from public, anon, authenticated;
grant execute on function public.get_booking_payment_summary_pre273(uuid, text) to service_role;

create or replace function public.get_booking_payment_summary(p_booking_id uuid, p_purpose text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  -- The older function checks who is asking.
  v jsonb := public.get_booking_payment_summary_pre273(p_booking_id, p_purpose);
  r public.rate_settings;
  s jsonb;
begin
  if not coalesce((v->>'ok')::boolean, false) then
    return v;
  end if;
  select * into r from public.get_active_rate_settings();
  s := public.processing_snapshot_for(r, p_purpose);
  if not (s->>'enabled')::boolean then
    return v;
  end if;
  return v || jsonb_build_object('processing', jsonb_build_object(
    'local_fee_minor', (public.processing_line(s, (v->>'total_minor')::integer, 'local')->>'fee_minor')::integer,
    'international_fee_minor', (public.processing_line(s, (v->>'total_minor')::integer, 'international')->>'fee_minor')::integer));
end;
$$;
-- Signed-in users stay shut out, as the money lockdown (migration 189) left it.
revoke all on function public.get_booking_payment_summary(uuid, text) from public, anon, authenticated;
grant execute on function public.get_booking_payment_summary(uuid, text) to service_role;
