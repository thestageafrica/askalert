-- =============================================================================
-- A buyer's request failed with 'forbidden' when a matched vendor had WhatsApp linked:
-- sending the lead charges the VENDOR's alert allowance while the BUYER is signed in,
-- and consume_entitlement only lets a signed-in person spend their own.
-- The two server steps that charge the other side now say so. A client cannot set this.
-- The chat relay notice has the same shape (the sender pays for the recipient's notice).
-- Down: supabase/rollbacks/20261211000041_charge_other_party_allowance.down.sql
-- =============================================================================
do $$
declare
  v_def text;
  v_old constant text := 'and not public.is_admin() then';
begin
  select pg_get_functiondef(p.oid) into strict v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'consume_entitlement';
  if position(v_old in v_def) = 0 then
    raise exception 'consume_entitlement ownership check not found';
  end if;
  execute replace(v_def, v_old,
    'and not public.is_admin() and coalesce(current_setting(''askalert.charging_other_party'', true), '''') <> ''on'' then');
end $$;

alter function public.request_deliver_match_lead(uuid) rename to request_deliver_match_lead_pre41;
revoke all on function public.request_deliver_match_lead_pre41(uuid) from public, anon, authenticated;
grant execute on function public.request_deliver_match_lead_pre41(uuid) to service_role;

create or replace function public.request_deliver_match_lead(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_before text := coalesce(current_setting('askalert.charging_other_party', true), '');
  v_res jsonb;
begin
  perform set_config('askalert.charging_other_party', 'on', true);
  v_res := public.request_deliver_match_lead_pre41(p_match_id);
  perform set_config('askalert.charging_other_party', v_before, true);
  return v_res;
end;
$$;
revoke all on function public.request_deliver_match_lead(uuid) from public, anon, authenticated;
grant execute on function public.request_deliver_match_lead(uuid) to service_role;

alter function public.conversation_notify_relay(uuid, uuid, text, text, boolean) rename to conversation_notify_relay_pre41;
revoke all on function public.conversation_notify_relay_pre41(uuid, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.conversation_notify_relay_pre41(uuid, uuid, text, text, boolean) to service_role;

create or replace function public.conversation_notify_relay(
  p_conversation_id uuid, p_message_id uuid, p_sender_role text, p_body text, p_filtered boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_before text := coalesce(current_setting('askalert.charging_other_party', true), '');
  v_res jsonb;
begin
  perform set_config('askalert.charging_other_party', 'on', true);
  v_res := public.conversation_notify_relay_pre41(p_conversation_id, p_message_id, p_sender_role, p_body, p_filtered);
  perform set_config('askalert.charging_other_party', v_before, true);
  return v_res;
end;
$$;
revoke all on function public.conversation_notify_relay(uuid, uuid, text, text, boolean) from public, anon, authenticated;
-- Signed-in people could call this directly before; only conversation_send needs it, so they no longer can.
grant execute on function public.conversation_notify_relay(uuid, uuid, text, text, boolean) to service_role;
