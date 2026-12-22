-- Migration 171: what the vendor_offer WhatsApp template needs, read in one service-role call by the buyer drain:
-- the request title, the vendor's public business_name (never display_name) and the registry status of askalert_vendor_offer.
-- No contact details, no budget, no amounts. Down: supabase/rollbacks/20261211000171_vendor_offer_template_facts.down.sql

create or replace function public.vendor_offer_template_facts(p_request_id uuid, p_vendor_profile_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'title', (select nullif(btrim(r.need_payload->>'title'), '') from public.requests r where r.id = p_request_id),
    'business_name', (select nullif(btrim(vp.business_name), '') from public.vendor_profiles vp where vp.id = p_vendor_profile_id),
    'template_status', (select t.status from public.whatsapp_templates t where t.name = 'askalert_vendor_offer' and t.language_code = 'en')
  );
end;
$$;
revoke all on function public.vendor_offer_template_facts(uuid, uuid) from public, anon, authenticated;
grant execute on function public.vendor_offer_template_facts(uuid, uuid) to service_role;
