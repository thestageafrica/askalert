-- Phase 14, prompt 149: one reading of plan, allowance and credit history per user and mode, over the rows that
-- already exist (nothing is copied or backfilled). Behind the usage_history switch.
-- Down: supabase/rollbacks/20261211000352_usage_history.down.sql

create index if not exists credit_ledger_user_mode_at_idx on public.credit_ledger (user_id, mode, created_at desc);
create index if not exists usage_events_user_mode_at_idx on public.usage_events (user_id, mode, created_at desc);

-- The exact start and end of a range. Presets roll back from now on the Lagos clock.
create or replace function public.usage_range(p_preset text, p_from timestamptz default null, p_to timestamptz default null,
                                              p_now timestamptz default timezone('utc', now()))
returns table (range_from timestamptz, range_to timestamptz)
language plpgsql
stable
set search_path = public
as $$
declare
  v_back interval;
begin
  if p_preset = 'custom' then
    if p_from is null or p_to is null or p_from > p_to
       or p_from < ((p_to at time zone 'Africa/Lagos') - interval '12 months') at time zone 'Africa/Lagos' then
      raise exception 'range_invalid' using errcode = '22023';
    end if;
    return query select p_from, p_to;
    return;
  end if;
  v_back := case p_preset
    when '1d' then interval '1 day' when '2d' then interval '2 days' when '3d' then interval '3 days'
    when '7d' then interval '7 days' when '2w' then interval '14 days' when '3w' then interval '21 days'
    when '1m' then interval '1 month' when '2m' then interval '2 months' when '3m' then interval '3 months'
    when '6m' then interval '6 months' end;
  if v_back is null then
    raise exception 'range_invalid' using errcode = '22023';
  end if;
  return query select ((p_now at time zone 'Africa/Lagos') - v_back) at time zone 'Africa/Lagos', p_now;
end;
$$;
revoke all on function public.usage_range(text, timestamptz, timestamptz, timestamptz) from public, anon, authenticated;

-- Every row of one user in one mode. Internal: it takes the user, so no browser may call it.
create or replace function public.usage_rows(p_user uuid, p_mode text)
returns table (id text, occurred_at timestamptz, kind text, feature_key text, request_id text,
               quantity integer, credits integer, value_minor integer, balance_after integer, source text, payment_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select 'c:' || l.id, l.created_at,
         case when l.entry_type = 'spend' then 'credits_spent'
              when l.entry_type = 'earn' then 'credits_earned'
              when l.idempotency_key like 'credit_topup:%' then 'credits_bought'
              else 'credits_adjusted' end,
         l.meta->>'action', null::text, null::integer,
         case when l.entry_type in ('spend', 'expire', 'void') then -l.amount_credits else l.amount_credits end,
         p.amount_minor, l.balance_after,
         case when l.entry_type = 'earn' then 'earned'
              when l.idempotency_key like 'credit_topup:%' then 'purchase'
              else 'credits' end,
         p.id
    from public.credit_ledger l
    left join public.payments p
      on l.idempotency_key like 'credit_topup:%' and p.id::text = substr(l.idempotency_key, 14) and p.buyer_user_id = l.user_id
   where l.user_id = p_user and l.mode = p_mode
  union all
  -- Allowance use only. The cost figures in usage_events are AskAlert's own and are never read here.
  select 'u:' || u.id, u.created_at, 'allowance_used', u.type, u.request_id, u.units, 0, null, null, 'allowance', null
    from public.usage_events u
   where u.user_id = p_user and coalesce(u.mode, 'buyer') = p_mode
     and u.type in ('request', 'vendor_contact', 'relay_message', 'assist_suggestion', 'ai_suggestion', 'lead_alert',
                    'chat_message', 'wa_service', 'wa_template', 'autopilot_session', 'photo_read')
  union all
  select 's:' || s.id, s.starts_at,
         case when exists (select 1 from public.subscriptions o where o.user_id = s.user_id and o.mode = s.mode
                             and o.plan_id = s.plan_id and o.starts_at < s.starts_at) then 'plan_renewed' else 'plan_started' end,
         s.plan_id, null, null, 0, v.price_minor, null, 'purchase', null
    from public.subscriptions s
    left join public.plan_versions v on v.plan_id = s.plan_id and v.version = s.version
   where s.user_id = p_user and s.mode = p_mode
  union all
  select 'e:' || s.id, s.ends_at, 'plan_expired', s.plan_id, null, null, 0, null, null, 'purchase', null
    from public.subscriptions s
    join public.plan_versions v on v.plan_id = s.plan_id and v.version = s.version
   where s.user_id = p_user and s.mode = p_mode and v.price_minor > 0 and s.ends_at <= timezone('utc', now());
$$;
revoke all on function public.usage_rows(uuid, text) from public, anon, authenticated;

create or replace function public.usage_caller(p_mode text)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'mode_invalid' using errcode = '22023';
  end if;
  if not public.feature_on('usage_history') then
    raise exception 'feature_off' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;
revoke all on function public.usage_caller(text) from public, anon, authenticated;

create or replace function public.get_usage_history(
  p_mode text, p_preset text default '1m', p_from timestamptz default null, p_to timestamptz default null,
  p_kind text default null, p_feature text default null,
  p_cursor_at timestamptz default null, p_cursor_id text default null, p_limit integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.usage_caller(p_mode);
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 200);
  r record;
  v_rows jsonb;
begin
  select * into r from public.usage_range(p_preset, p_from, p_to);
  select coalesce(jsonb_agg(to_jsonb(x) order by x.occurred_at desc, x.id desc), '[]'::jsonb) into v_rows
    from (select u.* from public.usage_rows(v_uid, p_mode) u
           where u.occurred_at between r.range_from and r.range_to
             and (p_kind is null
                  or (p_kind = 'plan' and u.kind like 'plan\_%')
                  or u.kind = p_kind)
             and (p_feature is null or u.feature_key = p_feature)
             and (p_cursor_at is null or (u.occurred_at, u.id) < (p_cursor_at, coalesce(p_cursor_id, '')))
           order by u.occurred_at desc, u.id desc
           limit v_limit) x;
  return jsonb_build_object('mode', p_mode, 'from', r.range_from, 'to', r.range_to, 'rows', v_rows,
                            'more', jsonb_array_length(v_rows) = v_limit);
end;
$$;
revoke all on function public.get_usage_history(text, text, timestamptz, timestamptz, text, text, timestamptz, text, integer) from public, anon;
grant execute on function public.get_usage_history(text, text, timestamptz, timestamptz, text, text, timestamptz, text, integer) to authenticated, service_role;

create or replace function public.get_usage_summary(
  p_mode text, p_preset text default '1m', p_from timestamptz default null, p_to timestamptz default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.usage_caller(p_mode);
  r record;
  v_out jsonb;
begin
  select * into r from public.usage_range(p_preset, p_from, p_to);
  select jsonb_build_object(
      'spent', coalesce(-sum(u.credits) filter (where u.kind = 'credits_spent'), 0),
      'bought', coalesce(sum(u.credits) filter (where u.kind = 'credits_bought'), 0),
      'earned', coalesce(sum(u.credits) filter (where u.kind = 'credits_earned'), 0),
      'allowance_used', coalesce(sum(u.quantity) filter (where u.kind = 'allowance_used'), 0))
    into v_out
    from public.usage_rows(v_uid, p_mode) u
   where u.occurred_at between r.range_from and r.range_to;
  return v_out || jsonb_build_object(
    'mode', p_mode, 'from', r.range_from, 'to', r.range_to,
    'paid_minor', coalesce((select sum(p.amount_minor) from public.payments p
                             where p.buyer_user_id = v_uid and p.status = 'paid'
                               and p.purpose in ('buyer_starter', 'vendor_pro', 'credit_topup')
                               and coalesce(p.meta->>'mode', 'buyer') = p_mode
                               and p.paid_at between r.range_from and r.range_to), 0),
    'daily', coalesce((select jsonb_agg(jsonb_build_object('day', d.day, 'spent', d.spent, 'used', d.used) order by d.day)
                         from (select (u.occurred_at at time zone 'Africa/Lagos')::date as day,
                                      coalesce(-sum(u.credits) filter (where u.kind = 'credits_spent'), 0) as spent,
                                      coalesce(sum(u.quantity) filter (where u.kind = 'allowance_used'), 0) as used
                                 from public.usage_rows(v_uid, p_mode) u
                                where u.occurred_at between r.range_from and r.range_to
                                  and u.kind in ('credits_spent', 'allowance_used')
                                group by 1) d), '[]'::jsonb),
    'plan', public.get_my_plan_state(p_mode));
end;
$$;
revoke all on function public.get_usage_summary(text, text, timestamptz, timestamptz) from public, anon;
grant execute on function public.get_usage_summary(text, text, timestamptz, timestamptz) to authenticated, service_role;

-- Wallets whose movements do not add up to the balance. It reports; it changes nothing.
create or replace function public.admin_wallet_mismatches()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', w.user_id, 'mode', w.mode, 'balance_minor', w.balance_minor, 'ledger_minor', coalesce(l.total, 0)))
      from public.credit_wallets w
      left join (select user_id, mode, sum(case when entry_type in ('spend', 'expire', 'void') then -amount_credits else amount_credits end) as total
                   from public.credit_ledger group by user_id, mode) l using (user_id, mode)
     where w.balance_minor <> coalesce(l.total, 0)), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_wallet_mismatches() from public, anon;
grant execute on function public.admin_wallet_mismatches() to authenticated, service_role;

notify pgrst, 'reload schema';
