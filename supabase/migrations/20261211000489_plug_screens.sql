-- Plug Track, part 9 (Prompt 161): what the screens read. Every number and status comes from the same rows the rewards come from. No cost to
-- AskAlert, no commission and no number of a friend is ever in an answer; a first name only when that friend turned it on.
-- Down: supabase/rollbacks/20261211000489_plug_screens.down.sql

create table public.plug_people (
  user_id        uuid primary key references public.profiles (id) on delete cascade,
  -- "Let people who invited me see my first name"
  share_name     boolean not null default false,
  banner_until   timestamptz,
  job_card_at    timestamptz,
  rating_card_at timestamptz
);
alter table public.plug_people enable row level security;
revoke all on public.plug_people from public, anon, authenticated, service_role;
create policy plug_people_none on public.plug_people using (false) with check (false);

-- The steps and what each one needs. Step 6 is the Prize Draw and exists only while its switch is on.
create function public.plug_steps(p_user uuid, p_mode text)
returns table (step integer, needs text, need integer, have integer) language sql stable security definer set search_path = public as $$
  with n as (
    select count(*) filter (where status in ('ACTIVE', 'FIRST_JOB_PAID', 'CLEARED'))::integer as active, count(*) filter (where status = 'CLEARED')::integer as cleared
      from public.plug_referrals where referrer_user_id = p_user and referrer_mode = p_mode)
  select s.step, s.needs, s.need, least(s.need, case s.needs when 'active' then n.active when 'cleared' then n.cleared
           else (exists (select 1 from public.verified_phones where user_id = p_user and released_at is null))::integer end)
    from n, (values (1, 'verified', 1), (2, 'active', 1), (3, 'active', 3), (4, 'cleared', 1), (5, 'cleared', 3), (6, 'cleared', 5)) s(step, needs, need)
   where s.step < 6 or public.feature_on('prize_draw_enabled');
$$;
revoke all on function public.plug_steps(uuid, text) from public, anon, authenticated, service_role;

-- The banner on a home screen. Light: it is asked for each time the screen opens.
create function public.my_plug_banner(p_mode text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s record;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not public.feature_on('plug_enabled') then return jsonb_build_object('on', false); end if;
  v_uid := public.plug_caller(p_mode);
  if exists (select 1 from public.plug_people where user_id = v_uid and banner_until > timezone('utc', now())) then return jsonb_build_object('on', false); end if;
  select x.*, (select max(t.step) from public.plug_steps(v_uid, p_mode) t) as total into s from public.plug_steps(v_uid, p_mode) x where x.have < x.need order by x.step limit 1;
  if s.step is null then return jsonb_build_object('on', false); end if;
  return jsonb_build_object('on', true, 'step', s.step, 'total', s.total, 'needs', s.needs, 'have', s.have, 'need', s.need);
end;
$$;

create function public.my_plug_track(p_mode text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_steps jsonb; v_friends jsonb; v_next integer; v_budget boolean; v_new boolean;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not public.feature_on('plug_enabled') then return jsonb_build_object('on', false); end if;
  v_uid := public.plug_caller(p_mode);
  perform public.plug_refresh(v_uid, p_mode);
  select min(step) into v_next from public.plug_steps(v_uid, p_mode) where have < need;
  v_new := public.plug_identity_is_new(v_uid);
  v_budget := (select b.short_since is not null or b.spent_minor >= public.usage_setting('plug_budget', 10000000) from public.plug_budget b);

  with offered (step, kind, amount) as (values
      (1, 'WHATSAPP_REQUEST', public.usage_setting('plug_step1_credit', 20000)), (2, 'CREDIT', public.usage_setting('plug_step2_credit', 30000)),
      (3, 'FEE_WAIVER', public.usage_setting('plug_step3_credit', 100000)), (4, 'STARTER_DISCOUNT', public.usage_setting('plug_step4_discount', 100000)),
      (5, 'STARTER_PLAN', case when public.usage_setting('plug_step5_plan', 2) = 2 then 1 else 0 end), (5, 'CREDIT', public.usage_setting('plug_step5_credit', 100000))
  ), r as (
    select o.step, o.kind, coalesce(w.amount_minor, o.amount) as amount, w.status, w.vests_at, w.expires_at, w.vested_at is not null and w.seen_at is null as fresh
      from offered o
      left join lateral (select * from public.plug_rewards g where g.user_id = v_uid and g.mode = p_mode and g.step = o.step and g.kind = o.kind
                          order by g.status = 'CLAWED_BACK', g.created_at desc limit 1) w on true
     where o.amount > 0 or w.id is not null
  ), shown as (
    select s.step, s.needs, s.need, s.have, r.kind, r.amount, r.vests_at, r.expires_at, coalesce(r.fresh and r.status = 'VESTED', false) as fresh,
           case when r.status = 'PENDING_VEST' then 'waiting' when r.status = 'VESTED' then 'earned' when r.status = 'USED' then 'used' when r.status = 'EXPIRED' then 'expired'
                when r.status = 'CLAWED_BACK' then 'reversed' when s.have < s.need then case when s.step = v_next then 'in_progress' else 'locked' end
                when s.step = 1 and not v_new then 'not_new' else 'not_given' end as status
      from public.plug_steps(v_uid, p_mode) s left join r on r.step = s.step
  )
  select jsonb_agg(x.j order by x.step) into v_steps from (
    select step, jsonb_build_object('step', step, 'needs', needs, 'need', need, 'have', have,
             'rewards', coalesce(jsonb_agg(jsonb_build_object('text', public.plug_reward_text(kind, p_mode, amount), 'status', status, 'date', case status when 'waiting' then vests_at when 'earned' then expires_at end, 'new', fresh)
                                 order by kind desc) filter (where kind is not null), '[]'::jsonb),
             'status', case when step = v_next then 'in_progress' when have < need then 'locked' else 'done' end) as j
      from shown group by step, needs, need, have) x;

  select coalesce(jsonb_agg(jsonb_build_object('n', f.n, 'status', f.status, 'name', f.name) order by f.n desc), '[]'::jsonb) into v_friends from (
    select row_number() over (order by g.joined_at, g.id) as n,
           case g.status when 'VERIFIED' then 'JOINED' else g.status end as status,
           case when h.share_name and public.plug_person_active(g.invitee_user_id) then nullif(left(split_part(btrim(coalesce(p.display_name, '')), ' ', 1), 30), '') end as name
      from public.plug_referrals g left join public.plug_people h on h.user_id = g.invitee_user_id left join public.profiles p on p.id = g.invitee_user_id
     where g.referrer_user_id = v_uid and g.referrer_mode = p_mode and g.status not in ('INVITED', 'REJECTED')
     order by 1 desc limit 50) f;

  return jsonb_build_object('on', true, 'next', v_next, 'steps', v_steps, 'friends', v_friends,
    -- New friends cannot join while the code switch is off. What was earned stays.
    'paused', not public.feature_on('plug_referral_code_field'), 'budget_used', coalesce(v_budget, false),
    'share_name', coalesce((select share_name from public.plug_people where user_id = v_uid), false), 'invited', exists (select 1 from public.plug_referrals where invitee_user_id = v_uid and status <> 'REJECTED'));
end;
$$;

create function public.plug_seen_reward(p_mode text)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.plug_caller(p_mode);
begin
  update public.plug_rewards set seen_at = timezone('utc', now()) where user_id = v_uid and mode = p_mode and vested_at is not null and seen_at is null;
end;
$$;

create function public.plug_hide_banner()
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  insert into public.plug_people as x (user_id, banner_until) values (auth.uid(), timezone('utc', now()) + interval '7 days')
  on conflict (user_id) do update set banner_until = excluded.banner_until;
end;
$$;

-- Works with the switches off too: a person can always turn their name off again.
create function public.plug_share_name(p_on boolean)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  insert into public.plug_people as x (user_id, share_name) values (auth.uid(), coalesce(p_on, false))
  on conflict (user_id) do update set share_name = excluded.share_name;
  return coalesce(p_on, false);
end;
$$;

-- "Invite a friend", once after the first finished job and once after a rating. Saying yes uses it up.
create function public.plug_invite_card(p_moment text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_moment is null or p_moment not in ('job', 'rating') then raise exception 'moment_invalid' using errcode = '22023'; end if;
  if not public.plug_field_on() or not exists (select 1 from public.verified_phones where user_id = v_uid and released_at is null) then return false; end if;
  if not exists (select 1 from public.bookings where buyer_user_id = v_uid and completed_at is not null) then return false; end if;
  if p_moment = 'rating' and not exists (select 1 from public.reviews where buyer_user_id = v_uid) then return false; end if;
  insert into public.plug_people (user_id) values (v_uid) on conflict do nothing;
  if p_moment = 'job' then update public.plug_people set job_card_at = timezone('utc', now()) where user_id = v_uid and job_card_at is null;
  else update public.plug_people set rating_card_at = timezone('utc', now()) where user_id = v_uid and rating_card_at is null; end if;
  return found;
end;
$$;

revoke all on function public.my_plug_banner(text), public.my_plug_track(text), public.plug_seen_reward(text), public.plug_hide_banner(), public.plug_share_name(boolean),
  public.plug_invite_card(text) from public, anon, service_role;
grant execute on function public.my_plug_banner(text), public.my_plug_track(text), public.plug_seen_reward(text), public.plug_hide_banner(), public.plug_share_name(boolean),
  public.plug_invite_card(text) to authenticated;

notify pgrst, 'reload schema';
