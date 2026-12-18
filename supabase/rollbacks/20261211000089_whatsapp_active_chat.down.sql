-- Down for 20261211000089_whatsapp_active_chat.sql
drop trigger if exists whatsapp_active_chat_on_delivery on public.whatsapp_outbox;
drop function if exists public.whatsapp_active_chat_on_delivery();

-- dead letters: put the first version back
drop function if exists public.dead_letter_askalert_job(bigint, jsonb, text, integer);
alter function public.dead_letter_askalert_job_pre89(bigint, jsonb, text, integer) rename to dead_letter_askalert_job;
revoke all on function public.dead_letter_askalert_job(bigint, jsonb, text, integer) from public, anon, authenticated;
grant execute on function public.dead_letter_askalert_job(bigint, jsonb, text, integer) to service_role;

-- relay inbound: the 88 wrapper stays; restore the 85 body is not needed because 89 replaced the same signature,
-- so rebuild it from the _pre88 function the 88 migration kept.
create or replace function public.whatsapp_relay_inbound(
  p_identity_id uuid, p_body text, p_context_wamid text default null, p_conversation_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lead public.vendor_leads; v_conv uuid; v_r jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service_role_only'; end if;
  if p_conversation_id is null and p_context_wamid is not null then
    select l.* into v_lead from public.whatsapp_outbox o
      join public.vendor_leads l on o.idempotency_key = 'vendor-lead:' || l.id::text
     where o.identity_id = p_identity_id and o.provider_wamid = p_context_wamid;
    if found then
      select c.id into v_conv from public.conversations c
        join public.conversation_participants cp on cp.conversation_id = c.id and cp.role = 'vendor'
         and cp.vendor_profile_id = v_lead.vendor_profile_id
       where c.request_id = v_lead.request_id and c.kind = 'buyer_vendor' limit 1;
      if v_conv is null then
        return jsonb_build_object('status', 'lead', 'role', 'vendor', 'is_vendor', true, 'lead_id', v_lead.id);
      end if;
      return public.whatsapp_relay_inbound_pre88(p_identity_id, p_body, null, v_conv);
    end if;
  end if;
  return public.whatsapp_relay_inbound_pre88(p_identity_id, p_body, p_context_wamid, p_conversation_id);
end;
$$;
revoke all on function public.whatsapp_relay_inbound(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_relay_inbound(uuid, text, text, uuid) to service_role;

drop function if exists public.whatsapp_record_inbound_outcome(uuid, uuid, text, text, uuid, text);
drop table if exists public.whatsapp_inbound_outcomes;
drop function if exists public.whatsapp_set_active_chat(uuid, uuid, text);
drop function if exists public.whatsapp_chat_title(uuid, text);
drop function if exists public.whatsapp_chat_role(uuid, uuid);
drop table if exists public.whatsapp_active_chat;

-- pending: the stored 'relay_reply', 'vendor_quote_input' and 'relay_chat_pick' rows go; the old kinds stay
delete from public.whatsapp_pending_actions where kind in ('relay_reply', 'vendor_quote_input', 'relay_chat_pick');
alter table public.whatsapp_pending_actions drop constraint if exists whatsapp_pending_actions_kind_check;
alter table public.whatsapp_pending_actions add constraint whatsapp_pending_actions_kind_check
  check (kind in ('vendor_ask_prompt', 'vendor_lead_pick', 'buyer_ask_prompt', 'assist_edit_prompt', 'booking_input', 'bank_input'));
drop function if exists public.whatsapp_relay_skipped_notice(text, text);
drop function if exists public.whatsapp_flow_yields(uuid);

drop function if exists public.consume_entitlement_or_raise(uuid, text, text, jsonb, text);
alter function public.consume_entitlement_or_raise_pre89(uuid, text, text, jsonb, text) rename to consume_entitlement_or_raise;
revoke all on function public.consume_entitlement_or_raise(uuid, text, text, jsonb, text) from public, anon;
grant execute on function public.consume_entitlement_or_raise(uuid, text, text, jsonb, text) to authenticated, service_role;
drop function if exists public.whatsapp_chat_title_for(uuid, uuid);

-- pending: the previous whatsapp_pending_set (kinds up to bank_input), to match the restored constraint
create or replace function public.whatsapp_pending_set(
  p_identity_id uuid,
  p_kind text,
  p_payload jsonb default '{}'::jsonb,
  p_ttl_minutes integer default 30
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  if p_kind not in ('vendor_ask_prompt', 'vendor_lead_pick', 'buyer_ask_prompt', 'assist_edit_prompt',
                    'booking_input', 'bank_input') then
    raise exception 'invalid_pending_kind';
  end if;
  insert into public.whatsapp_pending_actions (identity_id, kind, payload, expires_at, updated_at)
  values (
    p_identity_id,
    p_kind,
    coalesce(p_payload, '{}'::jsonb),
    timezone('utc', now()) + make_interval(mins => greatest(coalesce(p_ttl_minutes, 30), 1)),
    timezone('utc', now())
  )
  on conflict (identity_id) do update
    set kind = excluded.kind,
        payload = excluded.payload,
        expires_at = excluded.expires_at,
        updated_at = excluded.updated_at;
  return jsonb_build_object('ok', true, 'kind', p_kind);
end;
$$;
grant execute on function public.whatsapp_pending_set(uuid, text, jsonb, integer) to service_role;
