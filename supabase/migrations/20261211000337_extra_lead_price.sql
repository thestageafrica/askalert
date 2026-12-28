-- What one more lead would cost the signed-in vendor, so the plan screen can say how many their credit covers.
-- plpgsql: the price settings it reads are created by later migrations and are only looked up when it runs.
-- Down: supabase/rollbacks/20261211000337_extra_lead_price.down.sql

create or replace function public.my_extra_lead_price()
returns integer language plpgsql stable security definer set search_path = public as $$
declare v_vendor uuid; v_price integer;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select id into v_vendor from public.vendor_profiles where user_id = auth.uid();
  if v_vendor is null then
    return null;
  end if;
  -- With lead pricing off, the only cost beyond the allowance is the alert itself.
  if not public.feature_on('lead_pricing') then
    return public.entitlement_credit_cost('whatsapp_lead_alert');
  end if;
  -- The dearest group the vendor works in, so the count is never too hopeful.
  select max(public.price_of('lead_' || public.lead_price_group(c.slug))) into v_price
    from public.vendor_services vs
    join public.services s on s.id = vs.service_id
    join public.categories c on c.id = s.category_id
   where vs.vendor_profile_id = v_vendor and vs.status <> 'archived';
  return coalesce(v_price, public.price_of('lead_home_trades'));
end;
$$;
revoke all on function public.my_extra_lead_price() from public, anon;
grant execute on function public.my_extra_lead_price() to authenticated, service_role;

notify pgrst, 'reload schema';
