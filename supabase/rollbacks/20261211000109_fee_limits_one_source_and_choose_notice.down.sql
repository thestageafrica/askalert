-- Down for 20261211000109: puts back the earlier bodies (migration 37 trigger and WhatsApp options, migration 5 send) and the accept function of 107.
drop function if exists public.buyer_accept_quote_as(uuid, uuid, text);
alter function public.buyer_accept_quote_as_pre109(uuid, uuid, text) rename to buyer_accept_quote_as;
grant execute on function public.buyer_accept_quote_as(uuid, uuid, text) to service_role;

create or replace function public.quotes_validate_type()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tier jsonb;
  v_slug  text;
  v_rules jsonb;
  v_policy text;
  v_fee_changed boolean;
begin
  new.quote_type := case when new.kind = 'inspection_offer' then 'inspection_first' else 'fixed' end;

  -- Structured terms may arrive in the breakdown from the app or WhatsApp parser.
  if new.includes_materials is null and jsonb_typeof(new.breakdown->'includesMaterials') = 'boolean' then
    new.includes_materials := (new.breakdown->>'includesMaterials')::boolean;
  end if;
  if new.includes_transport is null and jsonb_typeof(new.breakdown->'includesTransport') = 'boolean' then
    new.includes_transport := (new.breakdown->>'includesTransport')::boolean;
  end if;
  if new.earliest_availability is null and jsonb_typeof(new.breakdown->'earliestAvailability') = 'string' then
    new.earliest_availability := left(new.breakdown->>'earliestAvailability', 200);
  end if;
  if new.conditions is null and jsonb_typeof(new.breakdown->'conditions') = 'string' then
    new.conditions := left(new.breakdown->>'conditions', 1000);
  end if;

  if new.status not in ('sent', 'viewed', 'countered') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_fee_changed := true;
  else
    v_fee_changed := new.amount_minor is distinct from old.amount_minor
      or new.kind is distinct from old.kind
      or old.status = 'draft';
  end if;
  if not v_fee_changed then
    return new;
  end if;

  v_slug  := public.quote_service_slug(new.request_id, new.request_item_id);
  v_rules := public.catalog_inspection_rules(
    coalesce(v_slug, ''),
    (select r.category_slug from public.requests r where r.id = new.request_id));
  v_policy := v_rules->>'inspection_policy';

  if new.quote_type = 'fixed' and v_policy = 'required' then
    raise exception 'inspection_required' using errcode = '22023',
      detail = 'this service needs an inspection first';
  end if;
  if new.quote_type = 'inspection_first' then
    if v_policy = 'none' then
      raise exception 'inspection_not_allowed' using errcode = '22023';
    end if;
    -- A limit set for the request's area tier wins over the service's own limits.
    select jsonb_build_object('fee_min_minor', t.min_minor, 'fee_max_minor', t.max_minor) into v_tier
      from public.requests r
      join public.area_fee_tiers a on a.area_slug = r.area_slug
      join public.inspection_fee_tier_limits t on t.tier = a.tier and t.category_slug = r.category_slug and t.service_slug = coalesce(v_slug, '')
     where r.id = new.request_id;
    v_rules := v_rules || coalesce(v_tier, '{}'::jsonb);
    if new.amount_minor < (v_rules->>'fee_min_minor')::integer
       or new.amount_minor > (v_rules->>'fee_max_minor')::integer then
      raise exception 'inspection_fee_out_of_range: allowed % to %',
        public.format_naira_minor((v_rules->>'fee_min_minor')::integer),
        public.format_naira_minor((v_rules->>'fee_max_minor')::integer)
        using errcode = '22023',
              detail = format('allowed %s to %s', (v_rules->>'fee_min_minor'), (v_rules->>'fee_max_minor'));
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.booking_wa_quote_options(p_user_id uuid, p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_opt  jsonb := public.booking_wa_quote_options_pre37(p_user_id, p_lead_id);
  v_tier jsonb;
begin
  if v_opt->>'status' <> 'ok' then
    return v_opt;
  end if;
  select jsonb_build_object('fee_min_minor', t.min_minor, 'fee_max_minor', t.max_minor,
           'fee_default_minor', least(greatest((v_opt->>'fee_default_minor')::integer, t.min_minor), t.max_minor))
    into v_tier
    from public.vendor_leads l
    join public.requests r on r.id = l.request_id
    join public.area_fee_tiers a on a.area_slug = r.area_slug
    join public.inspection_fee_tier_limits t on t.tier = a.tier and t.category_slug = r.category_slug
     and t.service_slug = coalesce(public.quote_service_slug(r.id, null), '')
   where l.id = p_lead_id;
  return v_opt || coalesce(v_tier, '{}'::jsonb);
end;
$$;
revoke all on function public.booking_wa_quote_options(uuid, uuid) from public, anon, authenticated;
grant execute on function public.booking_wa_quote_options(uuid, uuid) to service_role;

create or replace function public.booking_wa_send_quote(
  p_user_id      uuid,
  p_lead_id      uuid,
  p_type         text,          -- 'fixed' | 'inspection'
  p_amount_minor integer,
  p_breakdown    jsonb,
  p_token_hash   text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res jsonb;
  v_opt jsonb;
begin
  if exists (select 1 from public.booking_wa_taps where token_hash = p_token_hash) then
    return jsonb_build_object('status', 'duplicate');
  end if;
  if p_type not in ('fixed', 'inspection') then
    return jsonb_build_object('status', 'error', 'code', 'invalid_type');
  end if;
  v_opt := public.booking_wa_quote_options(p_user_id, p_lead_id);
  if v_opt->>'status' <> 'ok' then
    return v_opt;
  end if;
  if (p_type = 'fixed' and not (v_opt->>'allow_fixed')::boolean)
     or (p_type = 'inspection' and not (v_opt->>'allow_inspection')::boolean) then
    return jsonb_build_object('status', 'error', 'code', 'type_not_allowed');
  end if;
  if p_type = 'inspection' and (p_amount_minor < (v_opt->>'fee_min_minor')::integer
     or p_amount_minor > (v_opt->>'fee_max_minor')::integer) then
    return jsonb_build_object('status', 'error', 'code', 'fee_out_of_range',
      'min_minor', (v_opt->>'fee_min_minor')::integer, 'max_minor', (v_opt->>'fee_max_minor')::integer);
  end if;
  begin
    v_res := public.vendor_send_quote_internal(
      p_lead_id,
      case p_type when 'inspection' then 'inspection_offer' else 'custom' end,
      p_amount_minor,
      coalesce(p_breakdown, '{}'::jsonb),
      '',
      null,
      48,
      'whatsapp',
      p_user_id);
  exception when others then
    return jsonb_build_object('status', 'error', 'code',
      coalesce(nullif(split_part(sqlerrm, ' ', 1), ''), 'failed'), 'message', left(sqlerrm, 120));
  end;
  insert into public.booking_wa_taps (token_hash, lead_id, user_id, action, result)
  values (p_token_hash, p_lead_id, p_user_id, 'send_quote:' || p_type, jsonb_build_object('status', 'ok'))
  on conflict (token_hash) do nothing;
  return jsonb_build_object('status', 'ok');
end;
$$;
revoke all on function public.booking_wa_send_quote(uuid, uuid, text, integer, jsonb, text) from public, anon, authenticated;
grant execute on function public.booking_wa_send_quote(uuid, uuid, text, integer, jsonb, text) to service_role;

drop function if exists public.inspection_fee_limits(uuid, uuid);
