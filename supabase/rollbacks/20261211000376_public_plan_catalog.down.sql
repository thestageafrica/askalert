-- Undo 20261211000376_public_plan_catalog.sql
drop function if exists public.public_plan_catalog();
create or replace function public.public_prices()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'buyer_extra_request_minor', public.price_of('buyer_extra_request'),
    'buyer_free_requests', public.plan_requests('plan_buyer_free'),
    'buyer_starter_requests', public.plan_requests('plan_buyer_starter'),
    'buyer_starter_price_minor', public.plan_checkout_price('plan_buyer_starter'));
$$;
revoke all on function public.public_prices() from public;
grant execute on function public.public_prices() to anon, authenticated, service_role;

notify pgrst, 'reload schema';
