-- Two fixes on top of migrations 37, 107 (not edited; this file replaces functions from their latest versions).
--   1. Inspection fee limits come from ONE function, inspection_fee_limits(request, item): the service rules, then the limit set
--      for the request's area tier. The quote trigger (web and WhatsApp), the WhatsApp offer options and the WhatsApp send all
--      use it, so a fee that is inside the limits on one channel is inside them on the other, and the prompt shows the same range.
--   2. After Choose on WhatsApp the confirmation is sent straight away by the Choose handler. The accept function (WhatsApp
--      source only) hands the handler the notice text and marks the queued WhatsApp delivery of that notice as skipped
--      ('sent_on_choose') in the same transaction, so the drain never sends it a second time. In-app, push and email are
--      untouched. A muted request, an opted-out buyer or a repeated accept returns no notice and marks nothing.
-- Down: supabase/rollbacks/20261211000109_fee_limits_one_source_and_choose_notice.down.sql

-- 1. One source for the limits ----------------------------------------------------------------------
create or replace function public.inspection_fee_limits(p_request_id uuid, p_request_item_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_slug  text := public.quote_service_slug(p_request_id, p_request_item_id);
  v_rules jsonb;
  v_tier  jsonb;
begin
  v_rules := public.catalog_inspection_rules(
    coalesce(v_slug, ''),
    (select r.category_slug from public.requests r where r.id = p_request_id));
  -- A limit set for the request's area tier wins over the service's own limits.
  select jsonb_build_object('fee_min_minor', t.min_minor, 'fee_max_minor', t.max_minor,
           'fee_default_minor', least(greatest((v_rules->>'fee_default_minor')::integer, t.min_minor), t.max_minor))
    into v_tier
    from public.requests r
    join public.area_fee_tiers a on a.area_slug = r.area_slug
    join public.inspection_fee_tier_limits t
      on t.tier = a.tier and t.category_slug = r.category_slug and t.service_slug = coalesce(v_slug, '')
   where r.id = p_request_id;
  return v_rules || coalesce(v_tier, '{}'::jsonb);
end;
$$;
revoke all on function public.inspection_fee_limits(uuid, uuid) from public, anon, authenticated;
grant execute on function public.inspection_fee_limits(uuid, uuid) to service_role;

-- The quote trigger, from the version in migration 37, with the limits read from the one function.
create or replace function public.quotes_validate_type()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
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

  v_rules := public.inspection_fee_limits(new.request_id, new.request_item_id);
  v_policy := v_rules->>'inspection_policy';

  if new.quote_type = 'fixed' and v_policy = 'required' then
    raise exception 'inspection_required' using errcode = '22023',
      detail = 'this service needs an inspection first';
  end if;
  if new.quote_type = 'inspection_first' then
    if v_policy = 'none' then
      raise exception 'inspection_not_allowed' using errcode = '22023';
    end if;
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

-- WhatsApp options: the policy from the function underneath, the fee range and default from the one limits function.
create or replace function public.booking_wa_quote_options(p_user_id uuid, p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_opt jsonb := public.booking_wa_quote_options_pre37(p_user_id, p_lead_id);
  v_lim jsonb;
begin
  if v_opt->>'status' <> 'ok' then
    return v_opt;
  end if;
  select public.inspection_fee_limits(l.request_id, null) into v_lim
    from public.vendor_leads l where l.id = p_lead_id;
  return v_opt || jsonb_build_object(
    'fee_min_minor', (v_lim->>'fee_min_minor')::integer,
    'fee_max_minor', (v_lim->>'fee_max_minor')::integer,
    'fee_default_minor', (v_lim->>'fee_default_minor')::integer);
end;
$$;
revoke all on function public.booking_wa_quote_options(uuid, uuid) from public, anon, authenticated;
grant execute on function public.booking_wa_quote_options(uuid, uuid) to service_role;

-- The WhatsApp send, from migration 5. Same body; a fee the trigger refuses is answered as fee_out_of_range with the range.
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
    if sqlerrm like 'inspection_fee_out_of_range%' then
      return jsonb_build_object('status', 'error', 'code', 'fee_out_of_range',
        'min_minor', (v_opt->>'fee_min_minor')::integer, 'max_minor', (v_opt->>'fee_max_minor')::integer);
    end if;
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

-- 2. Choose on WhatsApp: the confirmation is sent now, once ------------------------------------------
-- The rename runs once. If this file is run again the earlier body is already kept under the _pre109 name.
do $$
begin
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.proname = 'buyer_accept_quote_as_pre109') then
    alter function public.buyer_accept_quote_as(uuid, uuid, text) rename to buyer_accept_quote_as_pre109;
  end if;
end;
$$;
revoke all on function public.buyer_accept_quote_as_pre109(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.buyer_accept_quote_as_pre109(uuid, uuid, text) to service_role;

create or replace function public.buyer_accept_quote_as(p_quote_id uuid, p_buyer uuid, p_source text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Every check and the booking itself happen in the function underneath (migration 107).
  v_res    jsonb := public.buyer_accept_quote_as_pre109(p_quote_id, p_buyer, p_source);
  v_req    uuid;
  v_body   text;
  v_marked integer;
begin
  if p_source <> 'whatsapp' or coalesce((v_res->>'idempotent')::boolean, false) then
    return v_res;
  end if;
  select q.request_id into v_req from public.quotes q where q.id = p_quote_id;
  if coalesce((select (r.buyer_feedback->>'muted')::boolean from public.requests r where r.id = v_req), false) then
    return v_res;
  end if;
  if not exists (select 1 from public.whatsapp_identities wi where wi.user_id = p_buyer and wi.opted_out_at is null) then
    return v_res;
  end if;
  select e.data->>'body' into v_body
    from public.request_events e
   where e.request_id = v_req and e.kind = 'payment_due'
   order by e.created_at desc limit 1;
  if v_body is null then
    return v_res;
  end if;
  update public.buyer_update_deliveries d
     set status = 'skipped', reason = 'sent_on_choose', updated_at = timezone('utc', now())
   where d.request_id = v_req and d.milestone = 'payment_due' and d.channel = 'whatsapp'
     and d.status = 'queued' and d.created_at >= clock_timestamp() - interval '10 seconds';
  get diagnostics v_marked = row_count;
  if v_marked = 0 then
    return v_res;
  end if;
  return v_res || jsonb_build_object('notice', v_body);
end;
$$;
revoke all on function public.buyer_accept_quote_as(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.buyer_accept_quote_as(uuid, uuid, text) to service_role;
