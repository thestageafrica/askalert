-- Down for 20261211000037. Pending refund requests are lost: decide them first.
-- Rate rows and service fee limits already written stay (they are history and settings).
drop function if exists public.get_booking_plan(uuid);
alter function public.get_booking_plan_pre37(uuid) rename to get_booking_plan;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;
drop function if exists public.admin_update_booking_policy(jsonb, text);
alter function public.admin_update_booking_policy_pre37(jsonb, text) rename to admin_update_booking_policy;
grant execute on function public.admin_update_booking_policy(jsonb, text) to authenticated;
drop function if exists public.admin_update_rate_settings(jsonb, timestamptz, text);
alter function public.admin_update_rate_settings_pre37(jsonb, timestamptz, text) rename to admin_update_rate_settings;
grant execute on function public.admin_update_rate_settings(jsonb, timestamptz, text) to authenticated;
drop function if exists public.process_booking_timers();
alter function public.process_booking_timers_pre37() rename to process_booking_timers;

drop function if exists public.refund_booking_payment(uuid, text, text, integer);
alter function public.refund_booking_payment_now(uuid, text, text, integer) rename to refund_booking_payment;
grant execute on function public.refund_booking_payment(uuid, text, text, integer) to authenticated, service_role;

drop function if exists public.booking_wa_quote_options(uuid, uuid);
alter function public.booking_wa_quote_options_pre37(uuid, uuid) rename to booking_wa_quote_options;

drop function if exists public.admin_resolve_visit_case(uuid, text, integer, text, boolean);
alter function public.admin_resolve_visit_case_pre37(uuid, text, integer, text, boolean) rename to admin_resolve_visit_case;
grant execute on function public.admin_resolve_visit_case(uuid, text, integer, text, boolean) to authenticated;

drop function if exists public.booking_closure_summary(uuid);
alter function public.booking_closure_summary_pre37(uuid) rename to booking_closure_summary;
grant execute on function public.booking_closure_summary(uuid) to authenticated;

update public.notification_templates
   set body_tmpl = 'The vendor did not check in on time. You will get your payment back in full. Open the booking for the next step.'
 where event_key = 'visit_vendor_no_show';
update public.notification_templates
   set body_tmpl = 'Nobody checked in for the visit. The payment is returned in full and the booking is under review.'
 where event_key = 'visit_no_evidence';

drop trigger if exists payout_inspection_gate on public.payouts;
drop function if exists public.payout_inspection_gate();
drop function if exists public.payout_review_required(uuid, uuid);
drop function if exists public.admin_decide_inspection_review(uuid, text, text);
drop function if exists public.admin_list_inspection_reviews();
drop function if exists public.admin_decide_refund_request(uuid, text, text);
drop function if exists public.escalate_money_reviews();
drop function if exists public.inspection_flags(uuid);
drop function if exists public.admin_set_fee_tier(text, text);
drop function if exists public.admin_set_fee_limit(text, text, text, integer, integer);
drop function if exists public.admin_list_fee_limits();

create or replace function public.quotes_validate_type()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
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
    if new.amount_minor < (v_rules->>'fee_min_minor')::integer
       or new.amount_minor > (v_rules->>'fee_max_minor')::integer then
      raise exception 'inspection_fee_out_of_range' using errcode = '22023',
        detail = format('allowed %s to %s',
                        (v_rules->>'fee_min_minor'), (v_rules->>'fee_max_minor'));
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.split_payment(
  p_amount_minor          integer,
  p_purpose               text,
  p_settings              jsonb,
  p_credited_commission   integer default 0,
  p_full_job_price_minor  integer default null
)
returns jsonb
language plpgsql
immutable
as $$
declare
  v_commission_pct           numeric;
  v_vat_enabled              boolean;
  v_vat_pct                  numeric;
  v_prices_include_vat       boolean;
  v_fee_bearer               text;
  v_processor_fee            integer;
  v_insp_platform_share_pct  numeric;
  v_commission               integer;
  v_vat                      integer;
  v_vendor_amount            integer;
  v_total_commission         integer;
  v_processor_vendor_borne   integer;
  v_processor_platform_borne integer;
  v_buyer_vat                boolean;
begin
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'split_payment: amount_minor must be a positive integer'
      using errcode = '22023';
  end if;
  if p_settings is null then
    raise exception 'split_payment: settings snapshot is required'
      using errcode = '22023';
  end if;

  v_commission_pct          := coalesce((p_settings->>'commission_pct')::numeric, 10);
  v_vat_enabled             := coalesce((p_settings->>'vat_enabled')::boolean, false);
  v_vat_pct                 := coalesce((p_settings->>'vat_pct')::numeric, 7.5);
  v_prices_include_vat      := coalesce((p_settings->>'prices_include_vat')::boolean, false);
  v_fee_bearer              := coalesce(p_settings->>'processor_fee_bearer', 'platform');
  v_processor_fee           := coalesce((p_settings->>'processor_fee_minor')::integer, 0);
  v_insp_platform_share_pct := coalesce((p_settings->>'insp_fee_platform_share_pct')::numeric, 50);
  -- Booking payments: when on, the buyer pays the VAT on top of the stage amount; it is not taken from the vendor.
  v_buyer_vat := v_vat_enabled
                 and coalesce((p_settings->>'buyer_pays_booking_vat')::boolean, false)
                 and p_purpose not in ('buyer_starter', 'vendor_pro', 'credit_topup', 'plan');

  v_processor_vendor_borne   := case when v_fee_bearer = 'vendor'   then v_processor_fee else 0 end;
  v_processor_platform_borne := case when v_fee_bearer = 'platform' then v_processor_fee else 0 end;

  -- Commission and VAT by purpose.
  if p_purpose = 'inspection_fee' then
    -- Platform takes insp_fee_platform_share_pct of the fee. VAT is charged on that commission only.
    v_commission := floor(p_amount_minor * v_insp_platform_share_pct / 100.0 + 0.5)::integer;
    v_vat        := case when v_vat_enabled
                         then floor(v_commission * v_vat_pct / 100.0 + 0.5)::integer
                         else 0 end;
    v_vendor_amount := p_amount_minor - v_commission - case when v_buyer_vat then 0 else v_vat end - v_processor_vendor_borne;

  elsif p_purpose = 'inspection_balance' then
    -- Commission is on the full job price; subtract what was already collected from the fee.
    if p_full_job_price_minor is null then
      raise exception 'split_payment: full_job_price_minor is required for inspection_balance'
        using errcode = '22023';
    end if;
    v_total_commission := floor(p_full_job_price_minor * v_commission_pct / 100.0 + 0.5)::integer;
    v_commission := greatest(0, v_total_commission - coalesce(p_credited_commission, 0));
    v_vat := case when v_vat_enabled
                  then floor(v_commission * v_vat_pct / 100.0 + 0.5)::integer
                  else 0 end;
    v_vendor_amount := p_amount_minor - v_commission - case when v_buyer_vat then 0 else v_vat end - v_processor_vendor_borne;

  elsif p_purpose in ('buyer_starter', 'vendor_pro', 'credit_topup', 'plan') then
    -- Platform revenue: full amount goes to platform, no vendor share.
    if v_vat_enabled and v_prices_include_vat then
      -- VAT already embedded in price: extract it.
      v_vat        := floor(p_amount_minor * v_vat_pct / (100.0 + v_vat_pct) + 0.5)::integer;
      v_commission := p_amount_minor - v_vat;
    elsif v_vat_enabled then
      v_commission := p_amount_minor;
      v_vat        := floor(p_amount_minor * v_vat_pct / 100.0 + 0.5)::integer;
    else
      v_commission := p_amount_minor;
      v_vat        := 0;
    end if;
    v_vendor_amount := 0;

  else
    -- service_payment, change_order, booking_fee, and all other purposes.
    v_commission := floor(p_amount_minor * v_commission_pct / 100.0 + 0.5)::integer;
    v_vat := case when v_vat_enabled
                  then floor(v_commission * v_vat_pct / 100.0 + 0.5)::integer
                  else 0 end;
    v_vendor_amount := p_amount_minor - v_commission - case when v_buyer_vat then 0 else v_vat end - v_processor_vendor_borne;
  end if;

  if v_vendor_amount < 0 then
    raise exception 'split_payment: vendor_amount_minor is negative — commission/VAT/fees exceed payment'
      using errcode = '22023';
  end if;

  return jsonb_build_object(
    'amount_minor',        p_amount_minor,
    'processor_fee_minor', v_processor_fee,
    'commission_minor',    v_commission,
    'vat_minor',           v_vat,
    'vendor_amount_minor', v_vendor_amount,
    'platform_net_minor',  v_commission - v_processor_platform_borne,
    'fee_bearer',          v_fee_bearer,
    'commission_pct',      v_commission_pct,
    'vat_pct',             v_vat_pct,
    'vat_enabled',         v_vat_enabled,
    'vat_on_top',          v_buyer_vat,
    'gross_minor',         p_amount_minor + case when v_buyer_vat then v_vat else 0 end
  );
end;
$$;

drop table if exists public.refund_requests;
drop table if exists public.inspection_fee_tier_limits;
drop table if exists public.area_fee_tiers;
alter table public.rate_settings drop column if exists insp_fee_platform_min_minor;
alter table public.rate_settings alter column insp_fee_platform_share_pct set default 50;
alter table public.payouts
  drop column if exists review_status, drop column if exists review_note, drop column if exists reviewed_by,
  drop column if exists reviewed_at, drop column if exists review_due_at, drop column if exists review_escalated_at;
alter table public.booking_policy_settings
  drop column if exists payout_review_mode, drop column if exists new_vendor_jobs;
