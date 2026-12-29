-- Plug Track, part 6: the plan discount and the usage history. A step 4 reward takes money off the next plan once: it shows in the quote and
-- on the invoice, and is used up when that plan is paid. The history gains the reward rows that move no credit, each with its naira value.
-- Down: supabase/rollbacks/20261211000486_plug_plan_rewards.down.sql

create function public.plug_plan_discount(p_user uuid, p_mode text)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce((select amount_minor from public.plug_rewards where user_id = p_user and mode = p_mode and kind = 'STARTER_DISCOUNT' and status = 'VESTED'
                      and expires_at > timezone('utc', now()) order by vested_at limit 1), 0);
$$;
create function public.plug_discount_used(p_user uuid, p_mode text, p_payment uuid, p_applied integer)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if coalesce(p_applied, 0) <= 0 or p_payment is null then return; end if;
  update public.plug_rewards set status = 'USED', used_minor = amount_minor, payment_id = p_payment, ended_at = timezone('utc', now())
   where id = (select id from public.plug_rewards where user_id = p_user and mode = p_mode and kind = 'STARTER_DISCOUNT' and status = 'VESTED' order by vested_at limit 1 for update)
  returning id into v_id;
  if v_id is not null then
    insert into public.plug_reward_events (reward_id, user_id, mode, event, value_minor) values (v_id, p_user, p_mode, 'used', p_applied);
  end if;
end;
$$;
revoke all on function public.plug_plan_discount(uuid, text), public.plug_discount_used(uuid, text, uuid, integer) from public, anon, authenticated, service_role;

-- At least ₦100 is always left to pay, so a plan bought with a discount is still a payment. The part that was free is worth nothing later.
select public.migration_patch('486', 'public.plan_quote(uuid, text, integer)', array[
  'v_extra integer := 0; v_payable integer;', 'v_extra integer := 0; v_plug integer := 0; v_payable integer;',
  'v_payable := v_term - v_credit;', 'v_plug := least(public.plug_plan_discount(p_user, p.audience), greatest(v_term - v_credit - 10000, 0));
  v_payable := v_term - v_credit - v_plug;',
  '''credit_minor'', v_credit, ''payable_minor''', '''credit_minor'', v_credit, ''reward_discount_minor'', v_plug, ''payable_minor''',
  '''term_value_minor'', v_term + case', '''term_value_minor'', v_term - v_plug + case']);
select public.migration_patch('486', 'public.create_payment_invoice(text, jsonb, text)', array[
  '''upgrade_credit_minor'', q -> ''credit_minor'',', '''upgrade_credit_minor'', q -> ''credit_minor'', ''reward_discount_minor'', q -> ''reward_discount_minor'',']);
select public.migration_patch('486', 'public.plan_apply(uuid, text, integer, jsonb, uuid)', array[
  'return jsonb_build_object(''ok'', true, ''subscription_id'', v_id,', 'perform public.plug_discount_used(p_user, p.audience, p_payment, (p_money ->> ''reward_discount_minor'')::integer);
  return jsonb_build_object(''ok'', true, ''subscription_id'', v_id,']);

select public.migration_patch('486', 'public.usage_rows(uuid, text)', array[
  'p.amount_minor, l.balance_after,', 'coalesce(p.amount_minor, case when l.meta->>''action'' like ''plug%'' then l.amount_credits end), l.balance_after,',
  '0, v.price_minor, null, ''purchase'', null
    from public.subscriptions s
    left join', '0, coalesce(g.value_minor, v.price_minor), null, case when g.id is null then ''purchase'' else ''earned'' end, null
    from public.subscriptions s
    left join public.plug_rewards g on g.subscription_id = s.id
    left join',
  'v.price_minor > 0 and s.ends_at <= timezone(''utc'', now())', 'v.price_minor > 0 and s.ends_at <= timezone(''utc'', now())
  union all
  -- Plug Track rewards where no credit moved. Credit rows are already above.
  select ''r:'' || e.id, e.created_at, ''reward_'' || e.event, lower(w.kind), null, null, 0, e.value_minor, null, ''earned'', null
    from public.plug_reward_events e join public.plug_rewards w on w.id = e.reward_id
   where e.user_id = p_user and e.mode = p_mode and e.ledger_id is null and not (e.event = ''used'' and w.kind = ''STARTER_PLAN'')']);

notify pgrst, 'reload schema';
