-- Plans and credits, part 6: reminders at 7, 3 and 1 days before a plan ends and on the day, nudges at 80% and 100% of the
-- allowance and when credit runs low, and an emailed receipt. Each goes once and none between 21:00 and 07:00 in Lagos
-- (a receipt goes at any time). The two WhatsApp templates are drafts: outside the 24-hour window nothing is sent until they
-- are approved.
-- Down: supabase/rollbacks/20261211000374_plan_reminders.down.sql

insert into public.notification_templates (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values ('plan.notice', null, '{{title}}', '{{body}}', 'mode:plan', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;
insert into public.push_event_allowlist (event_type, mode, key, throttle_minutes)
values ('plan.notice', 'buyer', 'buyer_plan_notice', 0), ('plan.notice', 'vendor', 'vendor_plan_notice', 0)
on conflict (event_type, mode) do nothing;

insert into public.whatsapp_templates (name, language_code, category, body, variable_names, buttons, example_values, audience, notification_event, plan_requirement, status)
values
  ('askalert_plan_ending', 'en', 'UTILITY',
   'Hi {{name}}, your AskAlert {{plan_name}} plan ends on {{end_date}}. It does not renew automatically. To renew, open {{plan_url}}. Reply STOP to stop messages.',
   array['name', 'plan_name', 'end_date', 'plan_url'], '[]'::jsonb,
   '{"name":"Ada","plan_name":"Starter","end_date":"12 Jan 2027","plan_url":"https://www.askalert.com/app/plan/"}'::jsonb, 'buyer', 'plan_ending', null, 'draft'),
  ('askalert_plan_ended', 'en', 'UTILITY',
   'Hi {{name}}, your AskAlert {{plan_name}} plan ended on {{end_date}}. You are now on the free allowance. To renew, open {{plan_url}}. Reply STOP to stop messages.',
   array['name', 'plan_name', 'end_date', 'plan_url'], '[]'::jsonb,
   '{"name":"Ada","plan_name":"Starter","end_date":"12 Jan 2027","plan_url":"https://www.askalert.com/app/plan/"}'::jsonb, 'buyer', 'plan_ended', null, 'draft')
on conflict (name, language_code) do nothing;

-- One row per notice: the key makes it go once, and the row carries its email.
create table if not exists public.plan_notices (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null,
  mode         text not null check (mode in ('buyer', 'vendor')),
  kind         text not null check (kind in ('reminder', 'nudge', 'receipt')),
  dedupe_key   text not null unique,
  title        text not null,
  body         text not null,
  path         text not null,
  email_status text not null check (email_status in ('none', 'queued', 'sending', 'sent', 'skipped', 'failed')),
  attempts     integer not null default 0,
  claimed_at   timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists plan_notices_email_idx on public.plan_notices (created_at) where email_status in ('queued', 'sending');
alter table public.plan_notices enable row level security;
revoke all on public.plan_notices from anon, authenticated;
grant select, insert, update, delete on public.plan_notices to service_role;
create policy plan_notices_service on public.plan_notices to service_role using (true) with check (true);

-- Plan reminders follow the Reminders switch, like the other nudges.
alter function public.notification_group_for(text) rename to notification_group_for_pre374;
revoke all on function public.notification_group_for_pre374(text) from public, anon, authenticated;
create function public.notification_group_for(p_kind text)
returns text language sql immutable security definer set search_path = public as $$
  select case when lower(p_kind) in ('plan_notice', 'plan.notice') then 'reminders' else public.notification_group_for_pre374(p_kind) end;
$$;
revoke all on function public.notification_group_for(text) from public, anon, authenticated;
grant execute on function public.notification_group_for(text) to service_role;

create or replace function public.plan_is_night(p_now timestamptz)
returns boolean language sql immutable set search_path = public as $$
  select extract(hour from p_now at time zone 'Africa/Lagos') not between 7 and 20;
$$;
revoke all on function public.plan_is_night(timestamptz) from public, anon, authenticated;

-- What one more lead costs a vendor; my_extra_lead_price answers it for the signed-in vendor.
create or replace function public.vendor_extra_lead_price(p_user uuid)
returns integer language plpgsql stable security definer set search_path = public as $$
declare v_vendor uuid; v_price integer;
begin
  select id into v_vendor from public.vendor_profiles where user_id = p_user;
  if v_vendor is null then return null; end if;
  if not public.feature_on('lead_pricing') then return public.entitlement_credit_cost('whatsapp_lead_alert'); end if;
  select max(public.price_of('lead_' || public.lead_price_group(c.slug))) into v_price
    from public.vendor_services vs
    join public.services s on s.id = vs.service_id
    join public.categories c on c.id = s.category_id
   where vs.vendor_profile_id = v_vendor and vs.status <> 'archived';
  return coalesce(v_price, public.price_of('lead_home_trades'));
end;
$$;
revoke all on function public.vendor_extra_lead_price(uuid) from public, anon, authenticated;
create or replace function public.my_extra_lead_price()
returns integer language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  return public.vendor_extra_lead_price(auth.uid());
end;
$$;

-- Records a notice and shows it in the app (which pushes it). False when it was sent before.
create or replace function public.plan_tell(p_user uuid, p_mode text, p_kind text, p_key text, p_title text, p_body text, p_email boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_path text := case p_mode when 'vendor' then '/vendor/plan/' else '/app/plan/' end;
begin
  insert into public.plan_notices (user_id, mode, kind, dedupe_key, title, body, path, email_status)
  values (p_user, p_mode, p_kind, p_key, p_title, p_body, v_path, case when p_email then 'queued' else 'none' end)
  on conflict (dedupe_key) do nothing;
  if not found then return false; end if;
  perform public.notify(p_user::text, p_mode, 'plan.notice', jsonb_build_object('title', p_title, 'body', p_body), v_path, p_key);
  return true;
end;
$$;
revoke all on function public.plan_tell(uuid, text, text, text, text, text, boolean) from public, anon, authenticated;

create or replace function public.plan_tell_whatsapp(p_user uuid, p_mode text, p_key text, p_body text, p_plan text, p_date text, p_ended boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  i public.whatsapp_identities;
  v_url text := 'https://www.askalert.com' || case p_mode when 'vendor' then '/vendor/plan/' else '/app/plan/' end;
begin
  if not (public.notification_pref_check(p_user, p_mode, 'whatsapp', 'plan_notice') ->> 'allowed')::boolean then return; end if;
  select * into i from public.whatsapp_identities
   where user_id = p_user and opted_out_at is null and not blocked and not unreachable
   order by last_inbound_at desc nulls last limit 1;
  if i.id is null then return; end if;
  -- Inside the 24-hour window, or through a template that has been approved. Otherwise nothing is queued.
  if coalesce(i.last_inbound_at, '-infinity') <= timezone('utc', now()) - interval '24 hours' and not exists (
    select 1 from public.whatsapp_templates where name = case when p_ended then 'askalert_plan_ended' else 'askalert_plan_ending' end and status = 'approved') then
    return;
  end if;
  insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)
  values (i.id, p_key, jsonb_build_object('channel', 'whatsapp', 'kind', 'text',
      'body', p_body || ' ' || v_url || E'\nReply STOP to stop messages.',
      'templateName', case when p_ended then 'askalert_plan_ended' else 'askalert_plan_ending' end,
      'notificationEvent', case when p_ended then 'plan_ended' else 'plan_ending' end,
      'templateValues', jsonb_build_object('name', coalesce(nullif(i.wa_profile_name, ''), 'there'), 'plan_name', p_plan, 'end_date', p_date, 'plan_url', v_url)),
    'queued')
  on conflict (idempotency_key) do nothing;
end;
$$;
revoke all on function public.plan_tell_whatsapp(uuid, text, text, text, text, text, boolean) from public, anon, authenticated;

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
                   when v_ended then 'It ended on ' || v_date || '. You are now on the free allowance. You can renew at any time.'
                   else 'It ends on ' || v_date || ' and does not renew automatically. Renew to keep your allowance.' end;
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

-- An emailed receipt for every plan or credit purchase, once its receipt number is issued.
create or replace function public.plan_queue_receipt()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.plan_notices (user_id, mode, kind, dedupe_key, title, body, path, email_status)
  values (new.buyer_user_id, coalesce(new.meta ->> 'mode', case new.purpose when 'vendor_pro' then 'vendor' else 'buyer' end), 'receipt',
    'plan-receipt:' || new.id::text, 'Your AskAlert receipt',
    'We received your payment for ' || coalesce(new.description, 'your purchase') || '. Receipt ' || new.receipt_number || '. Open it to see the full breakdown.',
    '/checkout/?id=' || new.id::text, 'queued')
  on conflict (dedupe_key) do nothing;
  return null;
exception when others then
  -- A receipt email must never undo a payment.
  perform public.ops_alert('plan_queue_receipt', sqlstate);
  return null;
end;
$$;
revoke all on function public.plan_queue_receipt() from public, anon, authenticated;
drop trigger if exists payments_queue_plan_receipt on public.payments;
create trigger payments_queue_plan_receipt after update of receipt_number on public.payments
  for each row when (old.receipt_number is null and new.receipt_number is not null and new.status = 'paid' and new.buyer_user_id is not null
    and new.purpose in ('buyer_starter', 'vendor_pro', 'plan', 'credit_topup'))
  execute function public.plan_queue_receipt();

create or replace function public.plan_claim_emails(p_limit integer default 20)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rows jsonb;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
    with due as (
      select id from public.plan_notices
       where (email_status = 'queued' or (email_status = 'sending' and claimed_at < now() - interval '10 minutes'))
         and (kind = 'receipt' or not public.plan_is_night(now()))
       order by created_at limit least(greatest(p_limit, 1), 100) for update skip locked
    ), took as (
      update public.plan_notices n set email_status = 'sending', claimed_at = now(), attempts = n.attempts + 1
        from due where n.id = due.id returning n.*
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'user_id', t.user_id, 'mode', t.mode, 'kind', t.kind, 'title', t.title, 'body', t.body,
      'path', t.path, 'email', u.email)), '[]'::jsonb) into v_rows from took t left join auth.users u on u.id = t.user_id;
  return v_rows;
end;
$$;
revoke all on function public.plan_claim_emails(integer) from public, anon, authenticated;
grant execute on function public.plan_claim_emails(integer) to service_role;

-- 'retry' puts it back until the fifth attempt.
create or replace function public.plan_finish_email(p_id uuid, p_result text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  if p_result not in ('sent', 'skipped', 'retry') then raise exception 'result_invalid' using errcode = '22023'; end if;
  update public.plan_notices set email_status = case when p_result <> 'retry' then p_result when attempts >= 5 then 'failed' else 'queued' end
   where id = p_id and email_status = 'sending';
end;
$$;
revoke all on function public.plan_finish_email(uuid, text) from public, anon, authenticated;
grant execute on function public.plan_finish_email(uuid, text) to service_role;

do $do$ begin
  perform cron.schedule('askalert-plan-reminders', '10 * * * *', $job$select public.plan_run_reminders();$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end $do$;

notify pgrst, 'reload schema';
