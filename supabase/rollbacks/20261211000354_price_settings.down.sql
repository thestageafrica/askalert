CREATE OR REPLACE FUNCTION public.entitlement_credit_cost(p_action text)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_costs jsonb;
  v_val integer;
begin
  select value into v_costs from public.app_settings where key = 'entitlement_credit_costs';
  v_val := nullif(v_costs ->> p_action, '')::integer;
  return greatest(coalesce(v_val, 0), 0);
end;
$function$;
drop function if exists public.admin_save_price(text, integer, text);
drop function if exists public.price_record_change(text, text, text, text);
drop function if exists public.admin_get_pricing();
drop function if exists public.public_prices();
drop function if exists public.plan_requests(text);
drop function if exists public.price_of(text);
drop table if exists public.price_changes;
drop table if exists public.price_settings;
-- Plan versions added from the Pricing page stay: running subscriptions point at them.
notify pgrst, 'reload schema';
