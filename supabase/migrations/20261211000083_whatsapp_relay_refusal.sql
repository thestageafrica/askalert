-- The vendor's WhatsApp and "ask the buyer" paths report a refused message as a refusal.
-- conversation_send answers {"ok": false, "error": "moderator_blocked"}, but service_relay_ask_message and
-- vendor_ask_question wrapped that answer in {"ok": true}: the vendor was told "sent" and the lead was marked as asked.
-- Also adds relay_text_refused: process-jobs asks it before it parks a text while the vendor picks a lead, so that the
-- unmasked text is judged and a refused one is never kept.
-- Down: supabase/rollbacks/20261211000083_whatsapp_relay_refusal.down.sql

-- The refusal condition of conversation_send (a scam or injection rule), without recording anything.
create or replace function public.relay_text_refused(p_body text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((public.moderation_rule_hits(p_body) -> 'flags') ?| array['scam', 'prompt_injection'], false);
$$;
revoke all on function public.relay_text_refused(text) from public, anon, authenticated;
grant execute on function public.relay_text_refused(text) to service_role;

create or replace function public.vendor_ask_question(
  p_request_id uuid,
  p_vendor_profile_id uuid,
  p_body text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_vendor_user uuid;
  v_ensured jsonb;
  v_conversation_id uuid;
  v_sent jsonb;
begin
  select vp.user_id into v_vendor_user
    from public.vendor_profiles vp
   where vp.id = p_vendor_profile_id;
  if v_vendor_user is null then
    raise exception 'vendor_not_found';
  end if;

  if coalesce(auth.role(), '') <> 'service_role'
     and v_vendor_user is distinct from v_uid
     and not public.is_admin() then
    raise exception 'forbidden';
  end if;

  v_ensured := public.conversation_ensure_buyer_vendor(p_request_id, p_vendor_profile_id);
  v_conversation_id := (v_ensured ->> 'conversation_id')::uuid;

  v_sent := public.conversation_send(v_conversation_id, p_body, 'in_app', null);
  -- A refusal is passed on as a refusal, and the lead is not marked as asked.
  if coalesce((v_sent ->> 'ok')::boolean, true) is not true then
    return jsonb_build_object('ok', false, 'error', v_sent ->> 'error', 'conversation_id', v_conversation_id);
  end if;

  -- Mark matching lead questioned when present.
  update public.vendor_leads vl
     set status = 'questioned',
         updated_at = timezone('utc', now())
   where vl.request_id = p_request_id
     and vl.vendor_profile_id = p_vendor_profile_id
     and vl.status in ('pending_send', 'sent', 'viewed', 'questioned');

  return jsonb_build_object(
    'ok', true,
    'conversation_id', v_conversation_id,
    'send', v_sent
  );
exception
  when others then
    if SQLERRM like '%plan_limit_reached%' or SQLERRM like '%entitlement%' then
      return jsonb_build_object(
        'ok', false,
        'error', 'plan_limit_reached',
        'message', 'You have used your chat allowance. Upgrade or wait for the next reset.'
      );
    end if;
    if SQLERRM like '%rate_limited%' then
      return jsonb_build_object(
        'ok', false,
        'error', 'rate_limited',
        'message', 'You are sending too quickly. Wait a moment, then try again.'
      );
    end if;
    raise;
end;
$$;

create or replace function public.service_relay_ask_message(
  p_request_id uuid,
  p_vendor_profile_id uuid,
  p_body text,
  p_sender_role text,
  p_channel text default 'whatsapp'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ensured jsonb;
  v_conversation_id uuid;
  v_sent jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  if p_sender_role not in ('buyer', 'vendor') then
    raise exception 'invalid_sender_role';
  end if;

  v_ensured := public.conversation_ensure_buyer_vendor(p_request_id, p_vendor_profile_id);
  v_conversation_id := (v_ensured ->> 'conversation_id')::uuid;
  v_sent := public.conversation_send(v_conversation_id, p_body, p_channel, p_sender_role);
  -- A refusal is passed on as a refusal, and the lead is not marked as asked.
  if coalesce((v_sent ->> 'ok')::boolean, true) is not true then
    return jsonb_build_object('ok', false, 'error', v_sent ->> 'error', 'conversation_id', v_conversation_id);
  end if;

  if p_sender_role = 'vendor' then
    update public.vendor_leads vl
       set status = 'questioned',
           updated_at = timezone('utc', now())
     where vl.request_id = p_request_id
       and vl.vendor_profile_id = p_vendor_profile_id
       and vl.status in ('pending_send', 'sent', 'viewed', 'questioned');
  end if;

  return jsonb_build_object(
    'ok', true,
    'conversation_id', v_conversation_id,
    'send', v_sent
  );
end;
$$;
