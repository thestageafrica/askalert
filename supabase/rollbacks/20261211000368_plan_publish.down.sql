-- Down for 20261211000368: public_prices goes back to the plan version price. Versions already published stay.
-- What the public plans page may show. Public information only.
create or replace function public.public_prices()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'buyer_extra_request_minor', public.price_of('buyer_extra_request'),
    'buyer_free_requests', public.plan_requests('plan_buyer_free'),
    'buyer_starter_requests', public.plan_requests('plan_buyer_starter'),
    'buyer_starter_price_minor', (select price_minor from public.plan_versions where plan_id = 'plan_buyer_starter' order by version desc limit 1));
$$;
revoke all on function public.public_prices() from public;
grant execute on function public.public_prices() to anon, authenticated, service_role;
drop function if exists public.admin_publish_plan(text, integer, integer, jsonb, text);
drop function if exists public.plan_checkout_price(text);
notify pgrst, 'reload schema';
