-- WhatsApp: when monthly Free (or any plan) request quota is exhausted, block
-- create_request on the WhatsApp channel. Do not spend credits to slip past.
-- Capture gate also enforces this; this is the server hard stop at submit.
-- Down: supabase/rollbacks/20260398000001_wa_exhausted_free_hard_block.down.sql

create or replace function public.request_check_entitlement(
  p_channel text,
  p_buyer_user_id uuid,
  p_whatsapp_identity_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_allowance integer := 1;
  v_free_used integer;
  v_key text;
  v_sub public.subscriptions;
  v_limits jsonb;
  v_limit integer;
  v_used integer;
begin
  if p_buyer_user_id is not null then
    -- WhatsApp asks cannot burn credits to exceed the plan request allowance.
    if p_channel = 'whatsapp' then
      v_sub := public.ensure_plan_assignment(p_buyer_user_id, 'buyer');
      v_limits := public.plan_limits_for_subscription(v_sub);
      v_limit := coalesce(nullif(v_limits->>'requestsPerMonth', '')::integer, 0);
      v_used := public.usage_count_for_meter(p_buyer_user_id, 'buyer', 'request');
      if v_used >= v_limit then
        raise exception 'plan_limit_reached' using errcode = 'P0001';
      end if;
    end if;

    v_key := 'create_request:' || p_buyer_user_id::text || ':' || coalesce(
      nullif(current_setting('askalert.request_idempotency', true), ''),
      gen_random_uuid()::text
    );
    perform public.consume_entitlement_or_raise(
      p_buyer_user_id,
      'buyer',
      'create_request',
      jsonb_build_object('channel', p_channel),
      v_key
    );
    perform set_config('askalert.consume_create_request', '1', true);
    return;
  end if;

  if p_channel = 'whatsapp' and p_whatsapp_identity_id is not null then
    select coalesce((value ->> 'allowance')::integer, 1) into v_allowance
      from public.app_settings where key = 'whatsapp.new_user_free_requests';
    select free_requests_used into v_free_used
      from public.whatsapp_identities
     where id = p_whatsapp_identity_id;
    if not found then
      raise exception 'buyer_required' using errcode = '22023';
    end if;
    if coalesce(v_free_used, 0) >= coalesce(v_allowance, 1) then
      raise exception 'plan_limit_reached' using errcode = 'P0001';
    end if;
  end if;
end;
$$;

revoke all on function public.request_check_entitlement(text, uuid, uuid) from public, anon, authenticated;
