-- Down for 20261211000083_whatsapp_relay_refusal.sql: the two functions as migration 20260392000001 made them.
drop function if exists public.relay_text_refused(text);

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

  -- Mark matching lead questioned when present.
  update public.vendor_leads vl
     set status = 'questioned',
         updated_at = timezone('utc', now())
   where vl.request_id = p_request_id
     and vl.vendor_profile_id = p_vendor_profile_id
     and vl.status in ('pending_send', 'sent', 'viewed', 'questioned');

  v_sent := public.conversation_send(v_conversation_id, p_body, 'in_app', null);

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
