-- Plug Track, part 5 (Prompt 160): the engine. pg_cron moves each friend along and gives, vests, expires or takes back rewards. Every step
-- can run again without giving twice. Only credit and plan perks are given, never cash. With `plug_enabled` off nothing moves forward and
-- nothing is given; a refunded job still takes a reward back and an old reward still ends.
-- Lock order everywhere: one person's track, then the wallet, then a reward, then the budget.
-- Down: supabase/rollbacks/20261211000485_plug_engine.down.sql

insert into public.notification_templates (event_key, title_tmpl, body_tmpl, deep_link, channels)
values ('plug.notice', '{{title}}', '{{body}}', '/app/plug/', '["in_app","push"]') on conflict (event_key) do nothing;

create function public.plug_tell(p_user uuid, p_mode text, p_title text, p_body text, p_dedupe text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.notify(p_user::text, p_mode, 'plug.notice', jsonb_build_object('title', p_title, 'body', p_body),
    case p_mode when 'vendor' then '/vendor/plug/' else '/app/plug/' end, p_dedupe);
exception when others then
  perform public.ops_alert('plug_tell', sqlstate);
end;
$$;

create function public.plug_person_active(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = p_user and deletion_requested_at is null and deleted_at is null);
$$;

create function public.plug_reward_text(p_kind text, p_mode text, p_amount integer)
returns text language sql stable security definer set search_path = public as $$
  select case p_kind when 'STARTER_DISCOUNT' then public.format_naira_minor(p_amount) || ' off your next plan'
                     when 'STARTER_PLAN' then 'One free month of ' || (select name from public.plans where id = case p_mode when 'vendor' then 'plan_vendor_pro' else 'plan_buyer_starter' end)
                     else public.format_naira_minor(p_amount) || ' credit' end;
$$;

-- A reward that starts to wait. Its value is counted against the person's month and the budget now. Null when either is used up.
create function public.plug_reward_open(p_user uuid, p_mode text, p_step integer, p_kind text, p_amount integer, p_value integer, p_referral uuid, p_vests timestamptz)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_debt integer; v_amount integer := p_amount; v_value integer := p_value; v_now timestamptz := timezone('utc', now()); v_short timestamptz;
begin
  -- What an earlier, reversed reward for this step was already used for is not given a second time.
  select coalesce(sum(debt_minor), 0) into v_debt from public.plug_rewards where user_id = p_user and mode = p_mode and step = p_step and kind = p_kind and status = 'CLAWED_BACK';
  if p_kind = 'STARTER_PLAN' then
    if v_debt > 0 then return null; end if;
  else
    v_amount := p_amount - v_debt;
    v_value := v_amount;
  end if;
  if v_value <= 0 then return null; end if;
  if v_value + (select coalesce(sum(value_minor), 0) from public.plug_rewards where user_id = p_user and status <> 'CLAWED_BACK'
                  and created_at >= date_trunc('month', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos') > public.usage_setting('plug_user_month', 1000000) then
    return null;
  end if;
  update public.plug_budget set spent_minor = spent_minor + v_value, short_since = null, updated_at = v_now
   where spent_minor + v_value <= public.usage_setting('plug_budget', 10000000);
  if not found then
    select short_since into v_short from public.plug_budget for update;
    if v_short is null then
      update public.plug_budget set short_since = v_now;
      perform public.ops_alert('plug_budget', 'used_up');
    end if;
    return null;
  end if;
  insert into public.plug_rewards (user_id, mode, step, kind, amount_minor, value_minor, source_referral_id, vests_at)
  values (p_user, p_mode, p_step, p_kind, v_amount, v_value, p_referral, coalesce(p_vests, v_now)) returning id into v_id;
  insert into public.plug_reward_events (reward_id, user_id, mode, event, value_minor) values (v_id, p_user, p_mode, 'granted', v_value);
  return v_id;
end;
$$;

create function public.plug_reward_vest(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare w public.plug_rewards; v_now timestamptz := timezone('utc', now()); v_out jsonb; v_until timestamptz; v_plan text; v_price integer;
begin
  select * into w from public.plug_rewards where id = p_id and status = 'PENDING_VEST' for update;
  if w.id is null then return; end if;
  v_until := v_now + make_interval(days => public.usage_setting('plug_reward_days', 90));
  if w.kind = 'STARTER_PLAN' then
    v_plan := case w.mode when 'vendor' then 'plan_vendor_pro' else 'plan_buyer_starter' end;
    v_price := public.plan_checkout_price(v_plan);
    -- Worth nothing if it is refunded or changed for another plan: it was free.
    v_out := public.plan_apply(w.user_id, v_plan, 1, jsonb_build_object('paid_minor', 0, 'term_minor', 0, 'term_value_minor', 0, 'discount_minor', v_price), null);
    update public.plug_rewards set status = 'USED', vested_at = v_now, ended_at = v_now, subscription_id = (v_out ->> 'subscription_id')::uuid where id = w.id;
    insert into public.plug_reward_events (reward_id, user_id, mode, event, value_minor) values (w.id, w.user_id, w.mode, 'vested', w.value_minor), (w.id, w.user_id, w.mode, 'used', w.value_minor);
  else
    if w.kind <> 'STARTER_DISCOUNT' then
      v_out := public.credit_ledger_apply(w.user_id, w.mode, 'earn', w.amount_minor, 'Plug Track reward', 'plug_reward:' || w.id::text, null, jsonb_build_object('action', 'plug_reward', 'step', w.step));
    end if;
    update public.plug_rewards set status = 'VESTED', vested_at = v_now, expires_at = v_until where id = w.id;
    insert into public.plug_reward_events (reward_id, user_id, mode, event, value_minor, ledger_id) values (w.id, w.user_id, w.mode, 'vested', w.value_minor, (v_out ->> 'ledger_id')::uuid);
  end if;
  perform public.plug_tell(w.user_id, w.mode, 'You have a new reward',
    public.plug_reward_text(w.kind, w.mode, w.amount_minor) || case when w.kind = 'STARTER_PLAN' then '. It has started, or starts when your current plan ends.'
      else '. Use it by ' || to_char(v_until at time zone 'Africa/Lagos', 'FMDD Mon YYYY') || '.' end, 'plug_reward:' || w.id::text);
end;
$$;

-- Takes a reward back. What is left goes; what was used is written down as a debt that nobody is asked to pay.
create function public.plug_reward_take_back(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare w public.plug_rewards; v_left integer := 0; v_used integer; v_now timestamptz := timezone('utc', now()); v_out jsonb; v_back integer;
begin
  select * into w from public.plug_rewards where id = p_id and status in ('PENDING_VEST', 'VESTED', 'USED') for update;
  if w.id is null then return; end if;
  v_used := case when w.kind = 'STARTER_PLAN' and w.status = 'USED' then w.value_minor else w.used_minor end;
  v_back := w.value_minor - v_used;
  if w.status = 'VESTED' and w.kind not in ('STARTER_DISCOUNT', 'STARTER_PLAN') then
    select least(w.amount_minor - w.used_minor, balance_minor) into v_left from public.credit_wallets where user_id = w.user_id and mode = w.mode;
    v_back := coalesce(v_left, 0);
    if v_back > 0 then
      v_out := public.credit_ledger_apply(w.user_id, w.mode, 'void', v_back, 'Plug Track reward taken back', 'plug_back:' || w.id::text, null, jsonb_build_object('action', 'plug_reward_back', 'step', w.step));
    end if;
    v_used := w.value_minor - v_back;
  end if;
  update public.plug_rewards set status = 'CLAWED_BACK', debt_minor = v_used, ended_at = v_now where id = w.id;
  insert into public.plug_reward_events (reward_id, user_id, mode, event, value_minor, ledger_id) values (w.id, w.user_id, w.mode, 'clawed_back', v_back, (v_out ->> 'ledger_id')::uuid);
  if v_used > 0 then
    insert into public.plug_reward_events (reward_id, user_id, mode, event, value_minor) values (w.id, w.user_id, w.mode, 'debt', v_used);
  end if;
  update public.plug_budget set spent_minor = greatest(spent_minor - v_back, 0), updated_at = v_now;
  if w.status <> 'PENDING_VEST' then
    perform public.plug_tell(w.user_id, w.mode, 'A reward was taken back',
      public.plug_reward_text(w.kind, w.mode, w.amount_minor) || ' no longer counts, because a friend''s job or account did not go through.'
        || case when v_used > 0 then ' You do not owe anything for what you already used.' else '' end, 'plug_back:' || w.id::text);
  end if;
end;
$$;

-- Spending uses reward credit first, the oldest first, so "used" and "ended" are exact.
create function public.plug_reward_spend()
returns trigger language plpgsql security definer set search_path = public as $$
declare w public.plug_rewards; v_left integer := new.amount_credits; v_take integer;
begin
  for w in select * from public.plug_rewards where user_id = new.user_id and mode = new.mode and status = 'VESTED'
              and kind not in ('STARTER_DISCOUNT', 'STARTER_PLAN') order by vested_at, id for update loop
    exit when v_left <= 0;
    v_take := least(v_left, w.amount_minor - w.used_minor);
    v_left := v_left - v_take;
    update public.plug_rewards set used_minor = used_minor + v_take,
        status = case when used_minor + v_take = amount_minor then 'USED' else status end,
        ended_at = case when used_minor + v_take = amount_minor then timezone('utc', now()) end where id = w.id;
    insert into public.plug_reward_events (reward_id, user_id, mode, event, value_minor, ledger_id) values (w.id, w.user_id, w.mode, 'used', v_take, new.id);
  end loop;
  return new;
end;
$$;
create trigger plug_reward_spend after insert on public.credit_ledger for each row when (new.entry_type = 'spend') execute function public.plug_reward_spend();

create function public.plug_reward_expire(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare w public.plug_rewards; v_left integer; v_out jsonb;
begin
  select * into w from public.plug_rewards where id = p_id;
  perform 1 from public.credit_wallets where user_id = w.user_id and mode = w.mode for update;
  select * into w from public.plug_rewards where id = p_id and status = 'VESTED' and expires_at <= timezone('utc', now()) for update;
  if w.id is null then return; end if;
  v_left := w.amount_minor - w.used_minor;
  if w.kind <> 'STARTER_DISCOUNT' then
    v_left := coalesce((select least(v_left, balance_minor) from public.credit_wallets where user_id = w.user_id and mode = w.mode), 0);
    if v_left > 0 then
      v_out := public.credit_ledger_apply(w.user_id, w.mode, 'expire', v_left, 'Plug Track reward ended', 'plug_expire:' || w.id::text, null, jsonb_build_object('action', 'plug_reward_expired', 'step', w.step));
    end if;
  end if;
  update public.plug_rewards set status = 'EXPIRED', ended_at = timezone('utc', now()) where id = w.id;
  insert into public.plug_reward_events (reward_id, user_id, mode, event, value_minor, ledger_id) values (w.id, w.user_id, w.mode, 'expired', v_left, (v_out ->> 'ledger_id')::uuid);
end;
$$;

-- Counts one person's friends on one track and makes the rewards agree with the count.
create function public.plug_refresh(p_user uuid, p_mode text)
returns void language plpgsql security definer set search_path = public as $$
declare
  t public.plug_track_progress; w public.plug_rewards; s record; v_on boolean := public.feature_on('plug_enabled'); v_id uuid; v_met boolean; v_near timestamptz; v_source uuid;
  v_vest interval := make_interval(days => public.usage_setting('plug_vest_days', 7)); v_have integer; v_first boolean; v_step integer;
begin
  if not public.plug_person_active(p_user) then return; end if;
  perform pg_advisory_xact_lock(hashtext('plug_track:' || p_user::text));
  perform 1 from public.credit_wallets where user_id = p_user and mode = p_mode for update;
  insert into public.plug_track_progress (user_id, mode) values (p_user, p_mode) on conflict do nothing;
  v_first := public.plug_identity_is_new(p_user) and not exists (select 1 from public.plug_rewards where user_id = p_user and step = 1 and mode <> p_mode and status <> 'CLAWED_BACK');
  select count(*) filter (where status not in ('INVITED', 'REJECTED', 'REVERSED')), count(*) filter (where status in ('ACTIVE', 'FIRST_JOB_PAID', 'CLEARED')), count(*) filter (where status = 'CLEARED')
    into t.joined_count, t.active_count, t.cleared_count
    from public.plug_referrals where referrer_user_id = p_user and referrer_mode = p_mode;
  v_step := case when t.cleared_count >= 5 then 6 when t.cleared_count >= 3 then 5 when t.cleared_count >= 1 then 4 when t.active_count >= 3 then 3 when t.active_count >= 1 then 2
                 when exists (select 1 from public.verified_phones where user_id = p_user and released_at is null) then 1 else 0 end;
  update public.plug_track_progress set step_reached = v_step, joined_count = t.joined_count, active_count = t.active_count, cleared_count = t.cleared_count, updated_at = timezone('utc', now())
   where user_id = p_user and mode = p_mode;

  for s in select * from (values
      (1, 'WHATSAPP_REQUEST', public.usage_setting('plug_step1_credit', 20000), 'self', 1),
      (2, 'CREDIT', public.usage_setting('plug_step2_credit', 30000), 'active', 1),
      (3, 'FEE_WAIVER', public.usage_setting('plug_step3_credit', 100000), 'active', 3),
      (4, 'STARTER_DISCOUNT', public.usage_setting('plug_step4_discount', 100000), 'cleared', 1),
      (5, 'STARTER_PLAN', case when public.usage_setting('plug_step5_plan', 2) = 2
         then public.plan_checkout_price(case p_mode when 'vendor' then 'plan_vendor_pro' else 'plan_buyer_starter' end) else 0 end, 'cleared', 3),
      (5, 'CREDIT', public.usage_setting('plug_step5_credit', 100000), 'cleared', 3)) x(step, kind, value, needs, friends) order by 1, 2 desc
  loop
    v_near := null; v_source := null;
    v_have := case s.needs when 'active' then t.active_count when 'cleared' then t.cleared_count when 'self' then case when v_step >= 1 and v_first then 1 else 0 end end;
    v_met := v_have >= s.friends;
    if v_met then
      select r.id into v_source from public.plug_referrals r where s.needs <> 'self' and r.referrer_user_id = p_user and r.referrer_mode = p_mode
         and (s.needs = 'active' and r.status in ('ACTIVE', 'FIRST_JOB_PAID', 'CLEARED') or r.status = 'CLEARED')
       order by case s.needs when 'active' then r.active_at else r.cleared_at end, r.id offset s.friends - 1 limit 1;
    elsif s.needs <> 'self' then
      select x.id, x.due into v_source, v_near from (
        -- No date while a friend's job is in dispute or under review: a reward that already waits is paused, not taken away.
        select r.id, case when r.review_flag then null when s.needs = 'active' then r.verified_at + v_vest else r.clears_at end as due from public.plug_referrals r
         where r.referrer_user_id = p_user and r.referrer_mode = p_mode
           and (s.needs = 'active' and r.status = 'VERIFIED' and public.plug_has_activity(r.invitee_user_id) or s.needs = 'cleared' and r.status = 'FIRST_JOB_PAID')) x
       order by x.due nulls last, x.id offset s.friends - v_have - 1 limit 1;
    end if;
    select * into w from public.plug_rewards where user_id = p_user and mode = p_mode and step = s.step and kind = s.kind and status <> 'CLAWED_BACK';
    if w.id is not null and not v_met and (w.status = 'PENDING_VEST' and v_source is null or w.status in ('VESTED', 'USED') and s.needs <> 'self') then
      perform public.plug_reward_take_back(w.id);
      continue;
    end if;
    continue when not v_on or not v_met and v_near is null and w.id is null;
    v_id := w.id;
    if v_id is null then
      v_id := public.plug_reward_open(p_user, p_mode, s.step, s.kind, case when s.kind = 'STARTER_PLAN' then 0 else s.value end, s.value, v_source, v_near);
    elsif w.status = 'PENDING_VEST' then
      update public.plug_rewards set vests_at = case when v_met then vests_at else v_near end, source_referral_id = v_source where id = v_id;
    elsif w.source_referral_id is distinct from v_source then
      update public.plug_rewards set source_referral_id = v_source where id = v_id;
    end if;
    if v_met and v_id is not null then perform public.plug_reward_vest(v_id); end if;
  end loop;
end;
$$;

-- A request that was really sent, or a booking on either side.
create function public.plug_has_activity(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.bookings where p_user in (buyer_user_id, vendor_user_id) and current_stage not in ('cancelled', 'expired'))
      or public.usage_setting('plug_activity', 1) = 1 and exists (
        select 1 from public.requests where buyer_user_id = p_user and status::text not in ('draft', 'needs_clarification', 'waiting_for_account'));
$$;

-- A friend's first paid job, on either side of it: the first that is large enough, or else the first. `state` is none, waiting, clear or reverse.
create function public.plug_job(p_user uuid, p_booking uuid, out booking_id uuid, out paid_at timestamptz, out clears_at timestamptz, out state text, out reason text)
language plpgsql stable security definer set search_path = public as $$
declare v_min integer := public.usage_setting('plug_min_job', 500000); v_gross bigint; v_back bigint; b public.bookings; v_request uuid;
begin
  state := 'none';
  select x.id, x.first_paid, x.gross into booking_id, paid_at, v_gross from (
    select k.id, min(p.paid_at) as first_paid, sum(coalesce(p.base_minor, p.amount_minor)) as gross
      from public.bookings k join public.payments p on p.booking_id = k.id
     where p_user in (k.buyer_user_id, k.vendor_user_id) and (p_booking is null or k.id = p_booking) and p.paid_at is not null
       and p.purpose in ('booking', 'inspection_fee', 'job_balance', 'milestone', 'service_payment', 'inspection_balance', 'change_order')
     group by k.id) x
   order by x.gross < v_min, x.first_paid, x.id limit 1;
  if booking_id is null then return; end if;
  state := 'waiting';
  select * into b from public.bookings where id = booking_id;
  select m.request_id into v_request from public.missions m where m.id = b.mission_id;
  select coalesce(sum(f.amount_minor), 0) into v_back from public.refunds f join public.payments p on p.id = f.payment_id
   where p.booking_id = b.id and f.covers = 'price' and f.kind <> 'goodwill_credit' and f.status <> 'failed';
  reason := case
    when exists (select 1 from public.payment_fee_events e join public.payments p on p.id = e.payment_id where p.booking_id = b.id and e.kind = 'chargeback') then 'chargeback'
    when exists (select 1 from public.claims c where (c.booking_id = b.id or c.booking_id is null and c.request_id = v_request) and c.status in ('resolved', 'closed') and c.decision = 'refund_full') then 'dispute_lost'
    when v_back > 0 and v_gross - v_back <= 0 then 'refunded'
    when v_back > 0 and v_gross >= v_min and v_gross - v_back < v_min then 'below_minimum' end;
  if reason is not null then state := 'reverse'; return; end if;
  if v_gross < v_min or b.current_stage is distinct from 'done' or b.completed_at is null
     or exists (select 1 from public.claims c where (c.booking_id = b.id or c.booking_id is null and c.request_id = v_request) and c.status in ('open', 'under_review'))
     or exists (select 1 from public.payouts o where o.booking_id = b.id and (o.frozen or o.review_status in ('pending', 'info_requested', 'rejected'))) then
    return;
  end if;
  clears_at := greatest(b.completed_at + make_interval(days => public.usage_setting('plug_warranty_days', 7)), b.warranty_ends_at);
  if clears_at <= timezone('utc', now()) then state := 'clear'; end if;
end;
$$;

create function public.plug_reverse(p_id uuid, p_status text, p_reason text)
returns void language sql security definer set search_path = public as $$
  update public.plug_referrals set status = p_status, reverse_reason_code = p_reason, reversed_at = timezone('utc', now()), clears_at = null where id = p_id;
$$;

-- Moves one friend as far as the facts allow.
create function public.plug_check(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare r public.plug_referrals; v_now timestamptz := timezone('utc', now()); j record; v_on boolean := public.feature_on('plug_enabled'); v_bonus integer; v_reward uuid; v_mode text;
begin
  select * into r from public.plug_referrals where id = p_id for update;
  if r.id is null or r.status in ('INVITED', 'REVERSED', 'REJECTED') then return r.status; end if;
  update public.plug_referrals set checked_at = v_now where id = r.id;

  if r.status <> 'CLEARED' and not public.plug_person_active(r.invitee_user_id) then
    perform public.plug_reverse(r.id, 'REJECTED', 'account_closed');
    perform public.plug_refresh(r.referrer_user_id, r.referrer_mode);
    return 'REJECTED';
  end if;

  if r.status = 'JOINED' and v_on and not r.review_flag then
    select verified_at into r.verified_at from public.verified_phones where user_id = r.invitee_user_id and released_at is null order by verified_at limit 1;
    if r.verified_at is not null and not public.plug_identity_is_new(r.invitee_user_id) then
      perform public.plug_reverse(r.id, 'REJECTED', 'seen_before');
      perform public.plug_refresh(r.referrer_user_id, r.referrer_mode);
      return 'REJECTED';
    elsif r.verified_at is not null then
      r.status := 'VERIFIED';
      update public.plug_referrals set status = r.status, verified_at = r.verified_at where id = r.id;
      perform public.plug_tell(r.referrer_user_id, r.referrer_mode, 'A friend joined', 'Someone joined AskAlert with your code. See your Plug Track.', 'plug_joined:' || r.id::text);
    end if;
  end if;

  if r.status = 'VERIFIED' and v_on and not r.review_flag and r.verified_at + make_interval(days => public.usage_setting('plug_vest_days', 7)) <= v_now and public.plug_has_activity(r.invitee_user_id) then
    r.status := 'ACTIVE';
    update public.plug_referrals set status = r.status, active_at = v_now where id = r.id;
  end if;

  if r.status in ('ACTIVE', 'FIRST_JOB_PAID', 'CLEARED') then
    j := public.plug_job(r.invitee_user_id, case when r.status = 'CLEARED' then r.first_paid_booking_id end);
    if j.state = 'reverse' then
      update public.plug_referrals set first_paid_booking_id = j.booking_id, first_paid_at = j.paid_at where id = r.id;
      perform public.plug_reverse(r.id, 'REVERSED', j.reason);
      r.status := 'REVERSED';
    elsif r.status <> 'CLEARED' and j.state <> 'none' and v_on then
      r.status := case when j.state = 'clear' and not r.review_flag then 'CLEARED' else 'FIRST_JOB_PAID' end;
      update public.plug_referrals set status = r.status, first_paid_booking_id = j.booking_id, first_paid_at = j.paid_at, clears_at = j.clears_at,
             cleared_at = case when r.status = 'CLEARED' then v_now end where id = r.id;
    end if;
  end if;
  perform public.plug_refresh(r.referrer_user_id, r.referrer_mode);

  -- Off by default. The new person's own welcome, once.
  v_bonus := public.usage_setting('plug_invitee_bonus', 0);
  if v_bonus > 0 and v_on and not r.review_flag and r.status in ('VERIFIED', 'ACTIVE', 'FIRST_JOB_PAID', 'CLEARED')
     and not exists (select 1 from public.plug_rewards where user_id = r.invitee_user_id and step = 0) then
    v_mode := case when r.mode_of_signup = 'vendor' and exists (select 1 from public.vendor_profiles where user_id = r.invitee_user_id) then 'vendor' else 'buyer' end;
    perform pg_advisory_xact_lock(hashtext('plug_track:' || r.invitee_user_id::text));
    v_reward := public.plug_reward_open(r.invitee_user_id, v_mode, 0, 'CREDIT', v_bonus, v_bonus, r.id, null);
    if v_reward is not null then perform public.plug_reward_vest(v_reward); end if;
  end if;
  return r.status;
end;
$$;

-- One pass: the friends looked at longest ago, then the rewards whose time is up. One that fails is reported and does not stop the rest.
create function public.plug_run(p_limit integer default 300)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_checked integer := 0; v_expired integer := 0; v_failed integer := 0;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  if not pg_try_advisory_xact_lock(hashtext('plug_run')) then return jsonb_build_object('busy', true); end if;
  -- An invite that no account took up is forgotten after the cookie time.
  delete from public.plug_referrals where status = 'INVITED' and created_at < timezone('utc', now()) - make_interval(days => public.usage_setting('plug_cookie_days', 30));
  for v_id in select id from public.plug_referrals where status not in ('INVITED', 'REVERSED', 'REJECTED') order by checked_at nulls first, id limit greatest(p_limit, 1) loop
    begin
      perform public.plug_check(v_id);
      v_checked := v_checked + 1;
    exception when others then
      v_failed := v_failed + 1;
      perform public.ops_alert('plug_check', sqlstate);
      update public.plug_referrals set checked_at = timezone('utc', now()) where id = v_id;
    end;
  end loop;
  for v_id in select id from public.plug_rewards where status = 'VESTED' and expires_at <= timezone('utc', now()) order by expires_at limit greatest(p_limit, 1) loop
    begin
      perform public.plug_reward_expire(v_id);
      v_expired := v_expired + 1;
    exception when others then
      v_failed := v_failed + 1;
      perform public.ops_alert('plug_expire', sqlstate);
    end;
  end loop;
  return jsonb_build_object('checked', v_checked, 'expired', v_expired, 'failed', v_failed);
end;
$$;

revoke all on function public.plug_tell(uuid, text, text, text, text), public.plug_person_active(uuid), public.plug_reward_text(text, text, integer),
  public.plug_reward_open(uuid, text, integer, text, integer, integer, uuid, timestamptz), public.plug_reward_vest(uuid), public.plug_reward_take_back(uuid),
  public.plug_reward_spend(), public.plug_reward_expire(uuid), public.plug_refresh(uuid, text), public.plug_has_activity(uuid), public.plug_job(uuid, uuid),
  public.plug_reverse(uuid, text, text), public.plug_check(uuid) from public, anon, authenticated, service_role;
revoke all on function public.plug_run(integer) from public, anon, authenticated;
grant execute on function public.plug_run(integer) to service_role;

select cron.schedule('askalert-plug-track', '*/5 * * * *', $job$select public.plug_run();$job$);

notify pgrst, 'reload schema';
