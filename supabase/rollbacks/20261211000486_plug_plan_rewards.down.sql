-- Down for 20261211000486_plug_plan_rewards.sql. 487 comes off first. A discount that was not used yet can no longer be used.
select public.migration_patch('486 down', 'public.usage_rows(uuid, text)', array[
  'coalesce(p.amount_minor, case when l.meta->>''action'' like ''plug%'' then l.amount_credits end), l.balance_after,', 'p.amount_minor, l.balance_after,',
  '0, coalesce(g.value_minor, v.price_minor), null, case when g.id is null then ''purchase'' else ''earned'' end, null
    from public.subscriptions s
    left join public.plug_rewards g on g.subscription_id = s.id
    left join', '0, v.price_minor, null, ''purchase'', null
    from public.subscriptions s
    left join',
  'v.price_minor > 0 and s.ends_at <= timezone(''utc'', now())
  union all
  -- Plug Track rewards where no credit moved. Credit rows are already above.
  select ''r:'' || e.id, e.created_at, ''reward_'' || e.event, lower(w.kind), null, null, 0, e.value_minor, null, ''earned'', null
    from public.plug_reward_events e join public.plug_rewards w on w.id = e.reward_id
   where e.user_id = p_user and e.mode = p_mode and e.ledger_id is null and not (e.event = ''used'' and w.kind = ''STARTER_PLAN'')', 'v.price_minor > 0 and s.ends_at <= timezone(''utc'', now())']);
select public.migration_patch('486 down', 'public.plan_apply(uuid, text, integer, jsonb, uuid)', array[
  'perform public.plug_discount_used(p_user, p.audience, p_payment, (p_money ->> ''reward_discount_minor'')::integer);
  return jsonb_build_object(''ok'', true, ''subscription_id'', v_id,', 'return jsonb_build_object(''ok'', true, ''subscription_id'', v_id,']);
select public.migration_patch('486 down', 'public.create_payment_invoice(text, jsonb, text)', array[
  '''upgrade_credit_minor'', q -> ''credit_minor'', ''reward_discount_minor'', q -> ''reward_discount_minor'',', '''upgrade_credit_minor'', q -> ''credit_minor'',']);
select public.migration_patch('486 down', 'public.plan_quote(uuid, text, integer)', array[
  'v_extra integer := 0; v_plug integer := 0; v_payable integer;', 'v_extra integer := 0; v_payable integer;',
  'v_plug := least(public.plug_plan_discount(p_user, p.audience), greatest(v_term - v_credit - 10000, 0));
  v_payable := v_term - v_credit - v_plug;', 'v_payable := v_term - v_credit;',
  '''credit_minor'', v_credit, ''reward_discount_minor'', v_plug, ''payable_minor''', '''credit_minor'', v_credit, ''payable_minor''',
  '''term_value_minor'', v_term - v_plug + case', '''term_value_minor'', v_term + case']);
drop function public.plug_discount_used(uuid, text, uuid, integer);
drop function public.plug_plan_discount(uuid, text);
notify pgrst, 'reload schema';
