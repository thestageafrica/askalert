-- Down for 20261211000041_charge_other_party_allowance.
drop function if exists public.conversation_notify_relay(uuid, uuid, text, text, boolean);
alter function public.conversation_notify_relay_pre41(uuid, uuid, text, text, boolean) rename to conversation_notify_relay;
grant execute on function public.conversation_notify_relay(uuid, uuid, text, text, boolean) to service_role, authenticated;
drop function if exists public.request_deliver_match_lead(uuid);
alter function public.request_deliver_match_lead_pre41(uuid) rename to request_deliver_match_lead;
do $$
declare
  v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'consume_entitlement';
  execute replace(v_def, ' and coalesce(current_setting(''askalert.charging_other_party'', true), '''') <> ''on''', '');
end $$;
