-- Plan reminder wording. The "plan ended" WhatsApp draft no longer mentions a free allowance, both drafts are marked for buyers
-- and vendors, and a vendor's app notice and email name what they really have next: the Vendor Free plan and its figures.
-- A template that is no longer a draft is left alone.
-- Down: supabase/rollbacks/20261211000377_plan_reminder_words.down.sql

update public.whatsapp_templates set body = 'Hi {{name}}, your AskAlert {{plan_name}} plan ended on {{end_date}}. To renew, open {{plan_url}}. Reply STOP to stop messages.'
 where name = 'askalert_plan_ended' and status = 'draft';
update public.whatsapp_templates set audience = 'both' where name in ('askalert_plan_ending', 'askalert_plan_ended') and status = 'draft';

-- What a person has once a paid plan ends, in words that are true for their side.
create function public.plan_fallback_words(p_mode text)
returns text language sql stable security definer set search_path = public as $$
  select case when p_mode <> 'vendor' then 'You are now on the free allowance.'
    else (select 'You are now on the ' || p.name || ' plan: '
             || case when (v.limits ->> 'leadAlertsPerMonth')::integer >= 100000 then 'unlimited' else v.limits ->> 'leadAlertsPerMonth' end || ' lead alerts and '
             || case when (v.limits ->> 'chatMessages')::integer >= 100000 then 'unlimited' else v.limits ->> 'chatMessages' end || ' chat messages a month.'
            from public.plans p join public.plan_versions v on v.plan_id = p.id
           where p.id = 'plan_vendor_free' order by v.version desc limit 1) end;
$$;
revoke all on function public.plan_fallback_words(text) from public, anon, authenticated;

create or replace function public.plan_run_reminders(p_now timestamptz default now(), p_limit integer default 500)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r record; v_days integer; v_stage integer; v_date text; v_title text; v_body text; v_key text;
  v_ended boolean; v_grace integer := coalesce(public.plan_setting('grace_days'), 0);
  v_low integer := coalesce(public.plan_setting('low_credit_requests'), 0);
  v_month text := to_char(timezone('utc', p_now), 'YYYY-MM');
  v_sub public.subscriptions; v_limit integer; v_used integer; v_pct integer; v_price integer; v_word text;
  v_ends integer := 0; v_nudges integer := 0; v_moved integer := 0;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  -- A plan whose time is up falls back to the free allowance, or to the renewal waiting behind it, at any hour.
  for r in select distinct user_id, mode from public.subscriptions
            where status = 'active' and not public.plan_is_free(plan_id) and ends_at <= p_now
            limit greatest(p_limit, 1)
  loop
    perform public.ensure_plan_assignment(r.user_id, r.mode);
    v_moved := v_moved + 1;
  end loop;
  if public.plan_is_night(p_now) then return jsonb_build_object('moved', v_moved, 'endings', 0, 'nudges', 0); end if;

  for r in
    select s.id, s.user_id, s.mode, s.ends_at, p.name
      from public.subscriptions s join public.plans p on p.id = s.plan_id
     where s.status in ('active', 'expired') and not public.plan_is_free(s.plan_id)
       and s.ends_at > p_now - interval '2 days' and s.ends_at < p_now + interval '8 days'
       and not exists (select 1 from public.subscriptions n where n.user_id = s.user_id and n.mode = s.mode and n.id <> s.id
                         and n.status in ('active', 'scheduled') and not public.plan_is_free(n.plan_id) and n.ends_at >= s.ends_at)
     order by s.ends_at limit greatest(p_limit, 1)
  loop
    v_days := (r.ends_at at time zone 'Africa/Lagos')::date - (p_now at time zone 'Africa/Lagos')::date;
    continue when v_days > 7;
    -- A late run sends the nearest one only.
    v_stage := case when v_days <= 0 then 0 when v_days = 1 then 1 when v_days <= 3 then 3 else 7 end;
    v_key := 'plan-end:' || r.id::text || ':' || (r.ends_at at time zone 'Africa/Lagos')::date::text || ':' || v_stage;
    v_ended := r.ends_at <= p_now;
    v_date := to_char(r.ends_at at time zone 'Africa/Lagos', 'FMDD Mon YYYY');
    v_title := case when v_ended then 'Your ' || r.name || ' plan ended' when v_days <= 0 then 'Your ' || r.name || ' plan ends today'
                    when v_days = 1 then 'Your ' || r.name || ' plan ends tomorrow' else 'Your ' || r.name || ' plan ends in ' || v_days || ' days' end;
    v_body := case when v_ended and v_grace > 0 then 'It ended on ' || v_date || '. You can still use it for a few days. Renew to keep it.'
                   when v_ended then 'It ended on ' || v_date || '. ' || public.plan_fallback_words(r.mode) || ' You can renew at any time.'
                   else 'It ends on ' || v_date || ' and does not renew automatically. Renew to keep ' || case r.mode when 'vendor' then r.name else 'your allowance' end || '.' end;
    if public.plan_tell(r.user_id, r.mode, 'reminder', v_key, v_title, v_body, true) then
      perform public.plan_tell_whatsapp(r.user_id, r.mode, v_key, v_title || '. ' || v_body, r.name, v_date, v_ended);
      v_ends := v_ends + 1;
    end if;
  end loop;

  -- Allowance nudges, for people who used something this month.
  for r in
    select u.user_id, u.mode from public.usage_events u
     where u.created_at >= date_trunc('month', timezone('utc', p_now)) and u.user_id is not null
       and ((u.mode = 'buyer' and u.type = 'request') or (u.mode = 'vendor' and u.type = 'lead_alert'))
     group by 1, 2
  loop
    v_word := case r.mode when 'vendor' then 'lead' else 'request' end;
    v_sub := public.ensure_plan_assignment(r.user_id, r.mode);
    v_limit := (public.plan_limits_for_subscription(v_sub) ->> case r.mode when 'vendor' then 'leadAlertsPerMonth' else 'requestsPerMonth' end)::integer;
    if r.mode = 'vendor' then
      v_limit := v_limit + coalesce((select sum(cl.amount_credits)::integer from public.credit_ledger cl
        where cl.user_id = r.user_id and cl.mode = 'vendor' and cl.entry_type = 'earn' and cl.meta ->> 'kind' = 'booking_alert_bonus'
          and cl.created_at >= date_trunc('month', timezone('utc', p_now))), 0);
    end if;
    continue when coalesce(v_limit, 0) <= 0;
    v_used := public.usage_count_for_meter(r.user_id, r.mode, case r.mode when 'vendor' then 'lead_alert' else 'request' end);
    v_pct := v_used * 100 / v_limit;
    continue when v_pct < 80;
    if public.plan_tell(r.user_id, r.mode, 'nudge',
         'plan-use:' || r.user_id::text || ':' || r.mode || ':' || v_month || ':' || coalesce(extract(epoch from v_sub.allowance_from)::bigint::text, '0') || ':' || case when v_pct >= 100 then 100 else 80 end,
         case when v_pct >= 100 then 'You have used this month''s ' || v_word || 's' else 'You have used most of this month''s ' || v_word || 's' end,
         'You have used ' || v_used || ' of ' || v_limit || '. Your allowance starts again next month. Open your plan to see your choices.', false) then
      v_nudges := v_nudges + 1;
    end if;
  end loop;

  -- Low credit, only for people who have been spending it.
  if v_low > 0 then
    for r in
      select w.user_id, w.mode, w.balance_minor from public.credit_wallets w
       where exists (select 1 from public.credit_ledger l where l.user_id = w.user_id and l.mode = w.mode and l.entry_type = 'spend' and l.created_at > p_now - interval '30 days')
    loop
      v_price := case r.mode when 'vendor' then public.vendor_extra_lead_price(r.user_id) else public.price_of('buyer_extra_request') end;
      continue when coalesce(v_price, 0) <= 0 or r.balance_minor >= v_price::bigint * v_low;
      v_word := case r.mode when 'vendor' then 'lead' else 'request' end;
      if public.plan_tell(r.user_id, r.mode, 'nudge', 'plan-credit:' || r.user_id::text || ':' || r.mode || ':' || v_month,
           'Your credit is running low',
           case r.balance_minor / v_price when 0 then 'Your credit does not cover another ' || v_word || '.'
             when 1 then 'Your credit covers 1 more ' || v_word || '.' else 'Your credit covers ' || r.balance_minor / v_price || ' more ' || v_word || 's.' end
             || ' Add credit to carry on after your allowance.', false) then
        v_nudges := v_nudges + 1;
      end if;
    end loop;
  end if;
  return jsonb_build_object('moved', v_moved, 'endings', v_ends, 'nudges', v_nudges);
end;
$$;
revoke all on function public.plan_run_reminders(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.plan_run_reminders(timestamptz, integer) to service_role;

notify pgrst, 'reload schema';
