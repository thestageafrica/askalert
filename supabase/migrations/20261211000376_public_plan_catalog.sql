-- Public plan catalogue: what the landing page and the public plans page show, from the same rows as the in-app compare page.
-- Public information only; it reads nothing about a person. Prices are the ones checkout charges.
-- Down: supabase/rollbacks/20261211000376_public_plan_catalog.down.sql

create function public.public_plan_catalog()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_rates public.rate_settings; v_plans jsonb;
begin
  v_rates := public.get_active_rate_settings();
  select jsonb_object_agg(m.mode, coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'description', x.description, 'badge', x.badge,
               'bullets', x.bullets, 'rank', x.ladder_rank, 'free', public.plan_is_free(x.id), 'price_minor', public.plan_checkout_price(x.id), 'limits', v.limits)
               order by x.sort_order, x.ladder_rank, x.id)
        from public.plans x
        join lateral (select limits from public.plan_versions y where y.plan_id = x.id order by y.version desc limit 1) v on true
       where x.audience = m.mode and not x.disabled), '[]'::jsonb))
    into v_plans from (values ('buyer'), ('vendor')) as m(mode);
  return v_plans || jsonb_build_object(
    'discounts', (select coalesce(jsonb_agg(jsonb_build_object('months', months, 'pct', pct) order by months), '[]'::jsonb) from public.plan_term_discounts),
    'extra_request_minor', public.price_of('buyer_extra_request'),
    -- VAT that checkout adds on top; null when prices already include it or VAT is off.
    'vat_added_pct', case when v_rates.vat_enabled and not v_rates.prices_include_vat then v_rates.vat_pct end);
end;
$$;
revoke all on function public.public_plan_catalog() from public;
grant execute on function public.public_plan_catalog() to anon, authenticated, service_role;

-- Adds what one more chat message costs from credit once the allowance is used, so the app can say whether credit covers it.
create or replace function public.public_prices()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'buyer_extra_request_minor', public.price_of('buyer_extra_request'),
    'buyer_free_requests', public.plan_requests('plan_buyer_free'),
    'buyer_starter_requests', public.plan_requests('plan_buyer_starter'),
    'buyer_starter_price_minor', public.plan_checkout_price('plan_buyer_starter'),
    'extra_chat_message_minor', public.entitlement_credit_cost('relay_message'));
$$;
revoke all on function public.public_prices() from public;
grant execute on function public.public_prices() to anon, authenticated, service_role;

notify pgrst, 'reload schema';
