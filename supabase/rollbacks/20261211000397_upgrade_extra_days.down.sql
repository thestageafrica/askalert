-- Undo 20261211000397_upgrade_extra_days.sql. Plans that already have extra days keep their end date.
do $do$
declare
  c record; v_def text;
begin
  for c in select * from (values
    ('public.my_plan_hub(text)', $a$w.name || ' plan, paid with unused days',$a$,
      $b$w.name || ' plan, paid with unused days' || case when s.extra_days > 0 then '. Extra days from your old plan: ' || s.extra_days else '' end,$b$),
    ('public.buyer_apply_covered_upgrade(text, integer)', $a$  begin
    perform public.notify($a$, $b$  begin
    insert into public.plan_notices (user_id, mode, kind, dedupe_key, title, body, path, email_status)
    values (v_uid, v_mode, 'receipt', 'plan-receipt:' || (v_done ->> 'subscription_id'), 'Your AskAlert receipt',
      'Your ' || (v_done ->> 'plan_name') || ' plan started. The unused days of your old plan paid for it, so there was nothing to pay.'
        || case when (q ->> 'extra_days')::integer > 0 then ' Extra days from your old plan: ' || (q ->> 'extra_days') || '.' else '' end
        || ' It ends on ' || to_char((v_done ->> 'ends_at')::timestamptz at time zone 'Africa/Lagos', 'FMDD Mon YYYY') || '.',
      case v_mode when 'vendor' then '/vendor/plan/' else '/app/plan/' end, 'queued')
    on conflict (dedupe_key) do nothing;
    perform public.notify($b$),
    ('public.plan_apply(uuid, text, integer, jsonb, uuid)', $a$p_payment, v_replaced, v_from)$a$, $b$p_payment, v_replaced, v_from, v_extra)$b$),
    ('public.plan_apply(uuid, text, integer, jsonb, uuid)', $a$    (p_money ->> 'term_minor')::integer, $a$,
      $b$    coalesce(p_money ->> 'term_value_minor', p_money ->> 'term_minor')::integer, $b$),
    ('public.plan_apply(uuid, text, integer, jsonb, uuid)', $a$payment_id, replaced_id, allowance_from)$a$, $b$payment_id, replaced_id, allowance_from, extra_days)$b$),
    ('public.plan_apply(uuid, text, integer, jsonb, uuid)', $a$  v_ends := v_starts + make_interval(months => p_months);$a$,
      $b$  v_extra := coalesce((p_money ->> 'extra_days')::integer, 0);
  v_ends := v_starts + make_interval(months => p_months, days => v_extra);$b$),
    ('public.plan_apply(uuid, text, integer, jsonb, uuid)', $a$v_id uuid; v_ends timestamptz;$a$, $b$v_id uuid; v_ends timestamptz; v_extra integer;$b$),
    ('public.plan_quote(uuid, text, integer)', $a$'ends_at', v_starts + make_interval(months => p_months))$a$,
      $b$'ends_at', v_starts + make_interval(months => p_months, days => v_extra), 'extra_days', v_extra,
    'term_value_minor', v_term + case when v_extra > 0 then floor(v_term::numeric * v_extra / v_days)::integer else 0 end)$b$),
    ('public.plan_quote(uuid, text, integer)', $a$  if v_kind = 'upgrade' then v_credit := least(public.plan_upgrade_credit(p_user, p.audience), v_term); end if;$a$,
      $b$  if v_kind = 'upgrade' then
    v_left := public.plan_upgrade_credit(p_user, p.audience);
    v_credit := least(v_left, v_term);
    v_left := v_left - v_credit;
    v_days := ((v_now + make_interval(months => p_months)) at time zone 'Africa/Lagos')::date - (v_now at time zone 'Africa/Lagos')::date;
    v_extra := floor(v_left::numeric * v_days / v_term)::integer;
  end if;$b$),
    ('public.plan_quote(uuid, text, integer)', $a$  v_credit integer := 0; $a$, $b$  v_credit integer := 0; v_left integer := 0; v_days integer; v_extra integer := 0; $b$)
  ) as x(fn, was, becomes) loop
    v_def := pg_get_functiondef(c.fn::regprocedure);
    if position(c.becomes in v_def) = 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, c.becomes, c.was);
  end loop;
end $do$;
alter table public.subscriptions drop column if exists extra_days;
notify pgrst, 'reload schema';
