-- Plans and credits, part 1: the catalogue a super admin edits (name, description, bullets, badge, order, ladder rank,
-- price and allowances), the term discounts and the plan settings. Every change needs a reason, applies to new purchases
-- only, is audit logged and tells the super admins without amounts (price_record_change).
-- Down: supabase/rollbacks/20261211000369_plan_catalog.down.sql

alter table public.plans add column if not exists description text not null default '';
alter table public.plans add column if not exists badge text not null default '';
alter table public.plans add column if not exists sort_order integer not null default 0;
alter table public.plans add column if not exists ladder_rank integer not null default 0;
alter table public.plans add column if not exists bullets jsonb not null default '[]'::jsonb;

update public.plans set sort_order = case when id in ('plan_buyer_free', 'plan_vendor_free') then 0 else 10 end,
  ladder_rank = case when id in ('plan_buyer_free', 'plan_vendor_free') then 0 else 1 end,
  badge = case when id = 'plan_buyer_starter' then 'Most popular' else '' end;
update public.plans set description = 'For an occasional request.', bullets = '["Ask verified vendors", "Compare offers in one place"]' where id = 'plan_buyer_free';
update public.plans set description = 'For regular asking.', bullets = '["More requests each month", "Chat with AskAlert on WhatsApp", "Booking fee waived"]' where id = 'plan_buyer_starter';
update public.plans set description = 'Start receiving leads.', bullets = '["Lead alerts on WhatsApp", "Send quotes and chat with buyers"]' where id = 'plan_vendor_free';
update public.plans set description = 'For busy vendors.', bullets = '["Unlimited lead alerts", "Priority matching", "Cover more areas"]' where id = 'plan_vendor_pro';

create table if not exists public.plan_term_discounts (
  months integer primary key check (months between 1 and 6),
  pct    integer not null check (pct between 0 and 50)
);
insert into public.plan_term_discounts (months, pct) values (1, 0), (2, 5), (3, 10), (4, 10), (5, 10), (6, 10)
on conflict (months) do nothing;

create table if not exists public.plan_settings (
  key   text primary key,
  value integer not null,
  min   integer not null,
  max   integer not null,
  check (value between min and max)
);
insert into public.plan_settings (key, value, min, max) values
  ('renew_window_days', 7, 1, 60), ('grace_days', 0, 0, 30), ('rollover', 0, 0, 1), ('low_credit_requests', 3, 0, 100)
on conflict (key) do nothing;

do $$
declare t text;
begin
  foreach t in array array['plan_term_discounts', 'plan_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('create policy %I on public.%I to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end $$;

create or replace function public.plan_setting(p_key text)
returns integer language sql stable security definer set search_path = public as $$
  select value from public.plan_settings where key = p_key;
$$;
revoke all on function public.plan_setting(text) from public, anon, authenticated;

create or replace function public.plan_is_free(p_plan_id text)
returns boolean language sql immutable set search_path = public as $$
  select p_plan_id in ('plan_buyer_free', 'plan_vendor_free');
$$;
revoke all on function public.plan_is_free(text) from public, anon, authenticated;

-- Checks a set of allowance figures for one side; returns them ready to merge. Unknown names and bad figures are refused.
create or replace function public.plan_clean_limits(p_plan_id text, p_audience text, p_limits jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare v_key text; v_val jsonb; v_min integer; v_max integer; v_out jsonb := '{}'::jsonb;
begin
  if p_limits is null or jsonb_typeof(p_limits) <> 'object' then
    raise exception 'out_of_bounds: limits' using errcode = '22023';
  end if;
  for v_key, v_val in select * from jsonb_each(p_limits) loop
    if v_key = 'whatsappEnabled' or (p_audience = 'buyer' and v_key = 'bookingFeeWaived') or (p_audience = 'vendor' and v_key = 'allowStatewide') then
      if jsonb_typeof(v_val) <> 'boolean' then raise exception 'out_of_bounds: %', v_key using errcode = '22023'; end if;
    else
      v_min := null; v_max := null;
      if p_audience = 'buyer' then
        case v_key
          when 'requestsPerMonth' then v_min := case when p_plan_id = 'plan_buyer_free' then 0 else 1 end; v_max := case when p_plan_id = 'plan_buyer_free' then 100 else 500 end;
          when 'vendorsPerRequest' then v_min := 1; v_max := 20;
          when 'relayedMessages' then v_min := 0; v_max := 100000;
          when 'aiSuggestions' then v_min := 0; v_max := 100000;
          else null;
        end case;
      else
        case v_key
          when 'maxServiceAreas' then v_min := 1; v_max := 50;
          when 'maxStates' then v_min := 1; v_max := 37;
          when 'leadAlertsPerMonth' then v_min := 0; v_max := 100000;
          when 'chatMessages' then v_min := 0; v_max := 100000;
          else null;
        end case;
      end if;
      if v_min is null or jsonb_typeof(v_val) <> 'number' or (v_val #>> '{}') !~ '^\d{1,7}$' or (v_val #>> '{}')::integer not between v_min and v_max then
        raise exception 'out_of_bounds: %', v_key using errcode = '22023';
      end if;
    end if;
    v_out := v_out || jsonb_build_object(v_key, v_val);
    if v_key = 'maxServiceAreas' then
      v_out := v_out || jsonb_build_object('maxCoverageLocations', v_val);
    end if;
  end loop;
  return v_out;
end;
$$;
revoke all on function public.plan_clean_limits(text, text, jsonb) from public, anon, authenticated;

create or replace function public.admin_publish_plan(p_plan_id text, p_base_version integer, p_price_minor integer, p_limits jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
  v public.plan_versions; v_audience text; v_old_price integer; v_limits jsonb; v_features jsonb;
  v_price_changed boolean; v_requests_changed boolean; v_other_changed boolean;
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
  perform pg_advisory_xact_lock(hashtext('price:' || case p_plan_id when 'plan_buyer_free' then 'buyer_free_requests'
    when 'plan_buyer_starter' then 'buyer_starter_requests' else p_plan_id end));
  select * into v from public.plan_versions where plan_id = p_plan_id order by version desc limit 1;
  if p_base_version is distinct from v.version then
    raise exception 'version_conflict: the plan changed, load it again' using errcode = '40001';
  end if;

  v_old_price := public.plan_checkout_price(p_plan_id);
  v_price_changed := p_price_minor is distinct from v_old_price;
  if v_price_changed then
    if public.plan_is_free(p_plan_id) then
      raise exception 'out_of_bounds: a free plan has no price' using errcode = '22023';
    end if;
    if p_price_minor is null or p_price_minor not between 10000 and 100000000 or p_price_minor % 100 <> 0 then
      raise exception 'out_of_bounds: a price is between 100 and 1,000,000 naira' using errcode = '22023';
    end if;
  end if;

  v_limits := v.limits || public.plan_clean_limits(p_plan_id, v_audience, p_limits);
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
    if p_plan_id in ('plan_buyer_starter', 'plan_vendor_pro') then
      insert into public.app_settings (key, value)
      values (case p_plan_id when 'plan_buyer_starter' then 'buyer_starter_price_minor' else 'vendor_pro_price_minor' end, to_jsonb(p_price_minor))
      on conflict (key) do update set value = excluded.value;
    end if;
    perform public.price_record_change('plan_price:' || p_plan_id, v_old_price::text, p_price_minor::text, v_reason);
  end if;
  if v_requests_changed and p_plan_id in ('plan_buyer_free', 'plan_buyer_starter') then
    perform public.price_record_change(case p_plan_id when 'plan_buyer_free' then 'buyer_free_requests' else 'buyer_starter_requests' end,
      v.limits ->> 'requestsPerMonth', v_limits ->> 'requestsPerMonth', v_reason);
  end if;
  if v_other_changed or (v_requests_changed and p_plan_id not in ('plan_buyer_free', 'plan_buyer_starter')) then
    perform public.price_record_change('plan_limits:' || p_plan_id, 'version ' || v.version, 'version ' || (v.version + 1), v_reason);
  end if;
  return jsonb_build_object('ok', true, 'changed', true, 'version', v.version + 1);
end;
$$;
revoke all on function public.admin_publish_plan(text, integer, integer, jsonb, text) from public, anon;
grant execute on function public.admin_publish_plan(text, integer, integer, jsonb, text) to authenticated, service_role;

create or replace function public.admin_get_plan_catalog()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_finance', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'mode', p.audience, 'name', p.name, 'description', p.description,
        'badge', p.badge, 'sort_order', p.sort_order, 'ladder_rank', p.ladder_rank, 'bullets', p.bullets, 'active', not p.disabled,
        'version', v.version, 'price_minor', public.plan_checkout_price(p.id), 'limits', v.limits)
        order by p.audience, p.sort_order, p.id)
      from public.plans p
      join lateral (select * from public.plan_versions x where x.plan_id = p.id order by x.version desc limit 1) v on true), '[]'::jsonb),
    'discounts', (select jsonb_agg(jsonb_build_object('months', months, 'pct', pct) order by months) from public.plan_term_discounts),
    'settings', (select jsonb_agg(jsonb_build_object('key', key, 'value', value, 'min', min, 'max', max) order by key) from public.plan_settings));
end;
$$;
revoke all on function public.admin_get_plan_catalog() from public, anon;
grant execute on function public.admin_get_plan_catalog() to authenticated, service_role;

-- Adds a plan, or changes a plan's words, order and whether it is offered. Price and allowances go through admin_publish_plan.
create or replace function public.admin_save_plan(p_plan_id text, p_data jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
  p public.plans; v_name text; v_desc text; v_badge text; v_sort integer; v_rank integer; v_bullets jsonb; v_active boolean;
  v_id text; v_mode text; v_price integer; v_base public.plan_versions;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if length(v_reason) < 10 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  v_name := left(btrim(coalesce(p_data ->> 'name', '')), 40);
  v_desc := left(btrim(coalesce(p_data ->> 'description', '')), 160);
  v_badge := left(btrim(coalesce(p_data ->> 'badge', '')), 24);
  v_sort := coalesce((p_data ->> 'sort_order')::integer, 0);
  v_rank := coalesce((p_data ->> 'ladder_rank')::integer, 0);
  v_bullets := coalesce(p_data -> 'bullets', '[]'::jsonb);
  v_active := coalesce((p_data ->> 'active')::boolean, true);
  if v_name = '' or v_sort not between 0 and 1000 or jsonb_typeof(v_bullets) <> 'array' or jsonb_array_length(v_bullets) > 12
     or exists (select 1 from jsonb_array_elements(v_bullets) b where jsonb_typeof(b) <> 'string' or length(b #>> '{}') not between 1 and 100) then
    raise exception 'out_of_bounds: plan details' using errcode = '22023';
  end if;

  if p_plan_id is null then
    v_mode := p_data ->> 'mode';
    v_price := (p_data ->> 'price_minor')::integer;
    v_id := 'plan_' || v_mode || '_' || btrim(regexp_replace(lower(v_name), '[^a-z0-9]+', '_', 'g'), '_');
    if v_mode is null or v_mode not in ('buyer', 'vendor') or v_rank not between 1 and 100
       or v_price is null or v_price not between 10000 and 100000000 or v_price % 100 <> 0 then
      raise exception 'out_of_bounds: a new plan needs a side, a price of 100 to 1,000,000 naira and a ladder rank of 1 to 100' using errcode = '22023';
    end if;
    if exists (select 1 from public.plans where id = v_id) then
      raise exception 'plan_exists' using errcode = '22023';
    end if;
    -- Starts from the free plan's allowances; publish a version to change them.
    select * into v_base from public.plan_versions where plan_id = 'plan_' || v_mode || '_free' order by version desc limit 1;
    insert into public.plans (id, slug, audience, name, disabled, description, badge, sort_order, ladder_rank, bullets)
    values (v_id, substr(v_id, 6), v_mode, v_name, not v_active, v_desc, v_badge, v_sort, v_rank, v_bullets);
    insert into public.plan_versions (plan_id, version, price_minor, currency, period_days, limits, features, change_note)
    values (v_id, 1, v_price, 'NGN', 30, v_base.limits || public.plan_clean_limits(v_id, v_mode, coalesce(p_data -> 'limits', '{}'::jsonb)),
      jsonb_build_object('label', v_name, 'summary', v_desc, 'enabled', true), v_reason);
    perform public.price_record_change('plan_new:' || v_id, null, v_price::text, v_reason);
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;

  select * into p from public.plans where id = p_plan_id for update;
  if p.id is null then
    raise exception 'plan_unknown' using errcode = '22023';
  end if;
  if public.plan_is_free(p.id) and (not v_active or v_rank <> 0) then
    raise exception 'out_of_bounds: the free plan stays offered, at the bottom of the ladder' using errcode = '22023';
  end if;
  if not public.plan_is_free(p.id) and v_rank not between 1 and 100 then
    raise exception 'out_of_bounds: a paid plan has a ladder rank of 1 to 100' using errcode = '22023';
  end if;
  update public.plans set name = v_name, description = v_desc, badge = v_badge, sort_order = v_sort, ladder_rank = v_rank,
    bullets = v_bullets, disabled = not v_active, updated_at = timezone('utc', now()) where id = p.id;
  perform public.price_record_change('plan_details:' || p.id, p.name || ', rank ' || p.ladder_rank || case when p.disabled then ', not offered' else '' end,
    v_name || ', rank ' || v_rank || case when v_active then '' else ', not offered' end, v_reason);
  return jsonb_build_object('ok', true, 'id', p.id);
end;
$$;
revoke all on function public.admin_save_plan(text, jsonb, text) from public, anon;
grant execute on function public.admin_save_plan(text, jsonb, text) to authenticated, service_role;

create or replace function public.admin_save_term_discount(p_months integer, p_pct integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_reason text := left(btrim(coalesce(p_reason, '')), 300); v_old integer;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if length(v_reason) < 10 then raise exception 'reason_required' using errcode = '22023'; end if;
  select pct into v_old from public.plan_term_discounts where months = p_months for update;
  if v_old is null or p_pct is null or p_pct not between 0 and 50 or (p_months = 1 and p_pct <> 0) then
    raise exception 'out_of_bounds: 2 to 6 months, 0 to 50 percent' using errcode = '22023';
  end if;
  if v_old <> p_pct then
    update public.plan_term_discounts set pct = p_pct where months = p_months;
    perform public.price_record_change('term_discount:' || p_months, v_old::text, p_pct::text, v_reason);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_save_term_discount(integer, integer, text) from public, anon;
grant execute on function public.admin_save_term_discount(integer, integer, text) to authenticated, service_role;

create or replace function public.admin_save_plan_setting(p_key text, p_value integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_reason text := left(btrim(coalesce(p_reason, '')), 300); s public.plan_settings;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if length(v_reason) < 10 then raise exception 'reason_required' using errcode = '22023'; end if;
  select * into s from public.plan_settings where key = p_key for update;
  if s.key is null or p_value is null or p_value not between s.min and s.max then
    raise exception 'out_of_bounds' using errcode = '22023';
  end if;
  if s.value <> p_value then
    update public.plan_settings set value = p_value where key = p_key;
    perform public.price_record_change('plan_setting:' || p_key, s.value::text, p_value::text, v_reason);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_save_plan_setting(text, integer, text) from public, anon;
grant execute on function public.admin_save_plan_setting(text, integer, text) to authenticated, service_role;

notify pgrst, 'reload schema';
