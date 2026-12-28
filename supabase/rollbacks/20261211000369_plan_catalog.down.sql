-- Down for 20261211000369. Plans added after it stay (subscriptions may point at them); publishing goes back to 368.
drop function if exists public.admin_get_plan_catalog();
drop function if exists public.admin_save_plan(text, jsonb, text);
drop function if exists public.admin_save_term_discount(integer, integer, text);
drop function if exists public.admin_save_plan_setting(text, integer, text);
create or replace function public.admin_publish_plan(p_plan_id text, p_base_version integer, p_price_minor integer, p_limits jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
  v public.plan_versions; v_audience text; v_old_price integer; v_new jsonb := '{}'::jsonb; v_limits jsonb; v_features jsonb;
  v_key text; v_val jsonb; v_min integer; v_max integer; v_price_changed boolean; v_requests_changed boolean; v_other_changed boolean;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if length(v_reason) < 10 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select audience into v_audience from public.plans where id = p_plan_id;
  if v_audience is null then
    raise exception 'plan_unknown' using errcode = '22023';
  end if;
  -- The Pricing page writes the same allowance, so both take the same lock.
  perform pg_advisory_xact_lock(hashtext('price:' || case p_plan_id when 'plan_buyer_free' then 'buyer_free_requests'
    when 'plan_buyer_starter' then 'buyer_starter_requests' else p_plan_id end));
  select * into v from public.plan_versions where plan_id = p_plan_id order by version desc limit 1;
  if p_base_version is distinct from v.version then
    raise exception 'version_conflict: the plan changed, load it again' using errcode = '40001';
  end if;

  v_old_price := public.plan_checkout_price(p_plan_id);
  v_price_changed := p_price_minor is distinct from v_old_price;
  if v_price_changed then
    if p_plan_id not in ('plan_buyer_starter', 'plan_vendor_pro') then
      raise exception 'out_of_bounds: a free plan has no price' using errcode = '22023';
    end if;
    if p_price_minor is null or p_price_minor not between 10000 and 100000000 or p_price_minor % 100 <> 0 then
      raise exception 'out_of_bounds: a price is between 100 and 1,000,000 naira' using errcode = '22023';
    end if;
  end if;

  if p_limits is null or jsonb_typeof(p_limits) <> 'object' then
    raise exception 'out_of_bounds: limits' using errcode = '22023';
  end if;
  for v_key, v_val in select * from jsonb_each(p_limits) loop
    if v_audience = 'vendor' and v_key = 'allowStatewide' then
      if jsonb_typeof(v_val) <> 'boolean' then raise exception 'out_of_bounds: %', v_key using errcode = '22023'; end if;
    else
      v_min := null; v_max := null;
      if v_audience = 'buyer' and v_key = 'requestsPerMonth' then
        v_min := case p_plan_id when 'plan_buyer_free' then 0 else 1 end;
        v_max := case p_plan_id when 'plan_buyer_free' then 100 else 500 end;
      elsif v_audience = 'vendor' and v_key = 'maxServiceAreas' then v_min := 1; v_max := 50;
      elsif v_audience = 'vendor' and v_key = 'maxStates' then v_min := 1; v_max := 37;
      elsif v_audience = 'vendor' and v_key = 'leadAlertsPerMonth' then v_min := 0; v_max := 100000;
      end if;
      if v_min is null or jsonb_typeof(v_val) <> 'number' or (v_val #>> '{}') !~ '^\d{1,7}$' or (v_val #>> '{}')::integer not between v_min and v_max then
        raise exception 'out_of_bounds: %', v_key using errcode = '22023';
      end if;
    end if;
    v_new := v_new || jsonb_build_object(v_key, v_val);
    if v_key = 'maxServiceAreas' then
      v_new := v_new || jsonb_build_object('maxCoverageLocations', v_val);
    end if;
  end loop;
  v_limits := v.limits || v_new;
  v_requests_changed := (v_limits -> 'requestsPerMonth') is distinct from (v.limits -> 'requestsPerMonth');
  v_other_changed := (v_limits - 'requestsPerMonth') is distinct from (v.limits - 'requestsPerMonth');
  if not (v_price_changed or v_requests_changed or v_other_changed) then
    return jsonb_build_object('ok', true, 'changed', false);
  end if;

  v_features := v.features;
  if v_features ? 'summary' then
    v_features := v_features || jsonb_build_object('summary', regexp_replace(regexp_replace(v_features ->> 'summary',
      '\d+ requests', coalesce(v_limits ->> 'requestsPerMonth', '0') || ' requests'),
      '\d+ WhatsApp lead alerts', coalesce(v_limits ->> 'leadAlertsPerMonth', '0') || ' WhatsApp lead alerts'));
  end if;
  insert into public.plan_versions (plan_id, version, price_minor, currency, period_days, limits, features, change_note)
  values (p_plan_id, v.version + 1, p_price_minor, v.currency, v.period_days, v_limits, v_features, v_reason);

  if v_price_changed then
    insert into public.app_settings (key, value)
    values (case p_plan_id when 'plan_buyer_starter' then 'buyer_starter_price_minor' else 'vendor_pro_price_minor' end, to_jsonb(p_price_minor))
    on conflict (key) do update set value = excluded.value;
    perform public.price_record_change('plan_price:' || p_plan_id, v_old_price::text, p_price_minor::text, v_reason);
  end if;
  if v_requests_changed then
    perform public.price_record_change(case p_plan_id when 'plan_buyer_free' then 'buyer_free_requests' else 'buyer_starter_requests' end,
      v.limits ->> 'requestsPerMonth', v_limits ->> 'requestsPerMonth', v_reason);
  end if;
  if v_other_changed then
    perform public.price_record_change('plan_limits:' || p_plan_id, 'version ' || v.version, 'version ' || (v.version + 1), v_reason);
  end if;
  return jsonb_build_object('ok', true, 'changed', true, 'version', v.version + 1);
end;
$$;
revoke all on function public.admin_publish_plan(text, integer, integer, jsonb, text) from public, anon;
grant execute on function public.admin_publish_plan(text, integer, integer, jsonb, text) to authenticated, service_role;
drop function if exists public.plan_clean_limits(text, text, jsonb);
drop function if exists public.plan_is_free(text);
drop function if exists public.plan_setting(text);
drop table if exists public.plan_settings;
drop table if exists public.plan_term_discounts;
alter table public.plans drop column if exists description, drop column if exists badge, drop column if exists sort_order,
  drop column if exists ladder_rank, drop column if exists bullets;
notify pgrst, 'reload schema';
