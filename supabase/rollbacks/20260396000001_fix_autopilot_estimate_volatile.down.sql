-- Rollback: restore STABLE marker (broken for PostgREST — only for reversing this fix).
create or replace function public.buyer_estimate_autopilot_cost(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.requests%rowtype;
  v_wallet public.credit_wallets;
  v_session int := public.entitlement_credit_cost('autopilot_session');
  v_ai int := public.entitlement_credit_cost('ai_call');
  v_expected_ai int := 6;
  v_estimated int;
  v_features jsonb;
  v_sub public.subscriptions;
  v_allowed boolean := false;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_req from public.requests where id = p_request_id;
  if not found or v_req.buyer_user_id is distinct from v_uid then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_sub := public.ensure_plan_assignment(v_uid, 'buyer');
  v_features := public.plan_features_for_subscription(v_sub);
  v_allowed := coalesce((v_features->>'autopilotEnabled')::boolean, false);
  v_wallet := public.ensure_credit_wallet(v_uid, 'buyer');
  v_estimated := greatest(v_session, 0) + greatest(v_ai, 0) * v_expected_ai;

  return jsonb_build_object(
    'ok', true,
    'allowed', v_allowed,
    'estimated_credits', v_estimated,
    'breakdown', jsonb_build_object(
      'autopilot_session', v_session,
      'ai_calls', v_ai * v_expected_ai,
      'expected_ai_calls', v_expected_ai
    ),
    'wallet_balance_minor', v_wallet.balance_minor,
    'remaining_after', greatest(v_wallet.balance_minor - v_estimated, 0),
    'message', case
      when not v_allowed then 'Autopilot needs Starter (or credits). You can use Assist instead.'
      else format(
        'About %s credits for this Autopilot session (session + AI turns). You have %s credits left.',
        v_estimated,
        v_wallet.balance_minor
      )
    end
  );
end;
$$;

revoke all on function public.buyer_estimate_autopilot_cost(uuid) from public;
grant execute on function public.buyer_estimate_autopilot_cost(uuid) to authenticated;
