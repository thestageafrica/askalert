-- Plug Track, part 12: what staff see and do. IDs, codes for reasons, counts and money only: no name, number, email or username.
-- Down: supabase/rollbacks/20261211000492_plug_admin.down.sql

-- Everyone on staff reads. Finance reads the money side only.
create function public.plug_staff(p_money boolean)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly'] || case when p_money then array['admin_finance'] else '{}'::text[] end) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
end;
$$;

-- A day in Lagos as a moment. The end day is included.
create function public.plug_day(p_day date, p_end boolean)
returns timestamptz language sql stable set search_path = public as $$
  select case when p_day is null then case when p_end then 'infinity'::timestamptz else '-infinity'::timestamptz end
              else (p_day + case when p_end then 1 else 0 end)::timestamp at time zone 'Africa/Lagos' end;
$$;

create function public.plug_budget_state()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('budget_minor', x.budget, 'spent_minor', b.spent_minor, 'level',
           case when b.spent_minor >= x.budget or b.short_since is not null then 'stopped' when b.spent_minor * 100 >= x.budget * 80 then 'warning' else 'ok' end)
    from public.plug_budget b, (select public.usage_setting('plug_budget', 10000000)::bigint as budget) x;
$$;

-- Staff are told when four fifths of the budget is used. Once for each budget amount in a month.
create function public.plug_budget_warn()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_budget bigint := public.usage_setting('plug_budget', 10000000);
begin
  if v_budget > 0 and new.spent_minor * 100 >= v_budget * 80 and new.spent_minor > old.spent_minor then
    begin
      perform public.notify_admins('system', 'Plug Track budget is almost used', 'At least 80 percent of the rewards budget is used. When it is all used, no new reward is given.',
        'plug', 'plug_budget_80', '/plug/', 'plug_budget_80:' || v_budget || ':' || to_char(now() at time zone 'Africa/Lagos', 'YYYYMM'), 'all', 'warn');
    exception when others then
      perform public.ops_alert('plug_budget', 'warn_failed');
    end;
  end if;
  return null;
end;
$$;
create trigger plug_budget_warn after update of spent_minor on public.plug_budget for each row execute function public.plug_budget_warn();

create function public.admin_plug_referrals(p_status text default null, p_flag text default null, p_mode text default null, p_from date default null, p_to date default null, p_offset integer default 0, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.plug_staff(false);
  return (with x as (
      select r.* from public.plug_referrals r
       where (p_status is null or r.status = p_status) and (p_mode is null or r.referrer_mode = p_mode)
         and (p_flag is null or p_flag = 'any' and r.review_flag or r.review_flag and r.review_reason_code = p_flag)
         and r.created_at >= public.plug_day(p_from, false) and r.created_at < public.plug_day(p_to, true))
    select jsonb_build_object('total', (select count(*) from x), 'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', y.id, 'status', y.status, 'mode', y.referrer_mode, 'source', y.source, 'referrer_id', y.referrer_user_id, 'invitee_id', y.invitee_user_id,
        'created_at', y.created_at, 'cleared_at', y.cleared_at, 'flag', case when y.review_flag then y.review_reason_code end, 'end_reason', y.reverse_reason_code,
        'review_id', (select w.id from public.plug_reviews w where w.referral_id = y.id and w.status = 'OPEN' order by w.created_at, w.reason_code limit 1)) order by y.created_at desc, y.id)
      from (select * from x order by created_at desc, id offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 50), 1), 200)) y), '[]'::jsonb)));
end;
$$;

create function public.admin_plug_reviews(p_status text default 'OPEN', p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.plug_staff(false);
  if p_status is null or p_status not in ('OPEN', 'APPROVED', 'REJECTED') then raise exception 'invalid_filter' using errcode = '22023'; end if;
  return jsonb_build_object('total', (select count(*) from public.plug_reviews where status = p_status), 'rows', coalesce((select jsonb_agg(jsonb_build_object(
      'id', y.id, 'referral_id', y.referral_id, 'reason_code', y.reason_code, 'evidence', y.evidence, 'note', y.note, 'created_at', y.created_at, 'decided_at', y.decided_at,
      'referral_status', r.status, 'mode', r.referrer_mode, 'referrer_id', r.referrer_user_id, 'invitee_id', r.invitee_user_id) order by y.created_at, y.id)
    from (select * from public.plug_reviews where status = p_status order by created_at, id offset greatest(coalesce(p_offset, 0), 0) limit 50) y
    join public.plug_referrals r on r.id = y.referral_id), '[]'::jsonb));
end;
$$;

-- Ends an invite that is not waiting for review, for example after a complaint. Its rewards are taken back.
create function public.admin_plug_end_referral(p_referral uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.plug_referrals; v_reason text := btrim(coalesce(p_reason, '')); v_next text;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if char_length(v_reason) < 5 or char_length(v_reason) > 300 then raise exception 'reason_required' using errcode = '22023'; end if;
  select * into r from public.plug_referrals where id = p_referral for update;
  if r.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if r.status in ('INVITED', 'REVERSED', 'REJECTED') then raise exception 'already_ended' using errcode = '22023'; end if;
  v_next := case when r.status = 'CLEARED' then 'REVERSED' else 'REJECTED' end;
  update public.plug_reviews set status = 'REJECTED', note = v_reason, decided_by = auth.uid(), decided_at = timezone('utc', now()) where referral_id = r.id and status = 'OPEN';
  perform public.plug_reverse(r.id, v_next, 'staff_ended');
  perform public.plug_refresh(r.referrer_user_id, r.referrer_mode);
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'plug_referral_ended', 'plug_referrals', r.id, jsonb_build_object('from', r.status, 'to', v_next, 'reason', v_reason));
  return jsonb_build_object('ok', true, 'status', v_next);
end;
$$;

-- The code the person reads out. It is turned into its hash here; nothing about the owner comes back.
create function public.admin_plug_find_code(p_code text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  return coalesce((select jsonb_build_object('found', true, 'code_id', c.id, 'status', c.status, 'mode', c.mode, 'created_at', c.created_at, 'revoked_at', c.revoked_at) || (
      select jsonb_build_object('joined', count(*) filter (where r.status <> 'INVITED'), 'cleared', count(*) filter (where r.status = 'CLEARED'),
               'ended', count(*) filter (where r.status in ('REVERSED', 'REJECTED')), 'flagged', count(*) filter (where r.review_flag))
        from public.plug_referrals r where r.code_id = c.id)
    from public.plug_codes c where c.code_hash = public.plug_hash('lookup', coalesce(public.plug_code_clean(p_code), 'none'))), jsonb_build_object('found', false));
end;
$$;

create function public.admin_plug_revoke_code(p_code_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_reason text := btrim(coalesce(p_reason, '')); v_id uuid;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if char_length(v_reason) < 5 or char_length(v_reason) > 300 then raise exception 'reason_required' using errcode = '22023'; end if;
  update public.plug_codes set status = 'REVOKED', revoked_at = timezone('utc', now()) where id = p_code_id and status = 'ACTIVE' returning id into v_id;
  if v_id is null then raise exception 'already_ended' using errcode = '22023'; end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'plug_code_revoked', 'plug_codes', v_id, jsonb_build_object('reason', v_reason));
  return jsonb_build_object('ok', true);
end;
$$;

create function public.admin_plug_rewards(p_event text default null, p_mode text default null, p_from date default null, p_to date default null, p_offset integer default 0, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.plug_staff(true);
  return (with x as (
      select e.*, w.step, w.kind from public.plug_reward_events e join public.plug_rewards w on w.id = e.reward_id
       where (p_event is null or e.event = p_event) and (p_mode is null or e.mode = p_mode)
         and e.created_at >= public.plug_day(p_from, false) and e.created_at < public.plug_day(p_to, true))
    select jsonb_build_object('budget', public.plug_budget_state(), 'total', (select count(*) from x),
      'sums', coalesce((select jsonb_object_agg(s.event, s.n) from (select event, sum(value_minor) as n from x group by event) s), '{}'::jsonb),
      'rows', coalesce((select jsonb_agg(jsonb_build_object('id', y.id, 'reward_id', y.reward_id, 'user_id', y.user_id, 'mode', y.mode, 'step', y.step, 'kind', y.kind,
          'event', y.event, 'value_minor', y.value_minor, 'at', y.created_at) order by y.id desc)
        from (select * from x order by id desc offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 50), 1), 200)) y), '[]'::jsonb)));
end;
$$;

create function public.admin_plug_report(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_a timestamptz := public.plug_day(p_from, false); v_b timestamptz := public.plug_day(p_to, true);
begin
  perform public.plug_staff(true);
  return jsonb_build_object(
    -- How far the invites made in these days got, whatever happened to them later.
    'funnel', (select jsonb_build_array(count(*), count(*) filter (where s >= 1), count(*) filter (where s >= 2), count(*) filter (where s >= 3), count(*) filter (where s >= 4), count(*) filter (where s >= 5))
      from (select case when cleared_at is not null then 5 when first_paid_at is not null then 4 when active_at is not null then 3 when verified_at is not null then 2 when joined_at is not null then 1 else 0 end as s
              from public.plug_referrals where created_at >= v_a and created_at < v_b) f),
    -- A reward that was taken back or ran out costs only the part that was used.
    'reward_cost_minor', (select coalesce(sum(case when status = 'CLAWED_BACK' then debt_minor when status = 'EXPIRED' then used_minor else value_minor end), 0)
      from public.plug_rewards where vested_at >= v_a and vested_at < v_b),
    -- Our share of the jobs of friends who still count as cleared, less what was given back.
    'cleared_commission_minor', (select coalesce(sum(round(p.commission_minor::numeric * greatest(p.amount_minor - coalesce(f.back, 0), 0) / nullif(p.amount_minor, 0))), 0)
      from public.payments p join public.bookings b on b.id = p.booking_id
      left join lateral (select sum(amount_minor) as back from public.refunds where payment_id = p.id and covers = 'price' and kind <> 'goodwill_credit' and status <> 'failed') f on true
     where p.paid_at >= v_a and p.paid_at < v_b and p.status in ('paid', 'partially_refunded') and p.commission_minor > 0
       and exists (select 1 from public.plug_referrals r where r.invitee_user_id in (b.buyer_user_id, b.vendor_user_id) and r.status = 'CLEARED')),
    'sign_ups', (select count(*) from public.profiles where created_at >= v_a and created_at < v_b),
    'sources', (select jsonb_object_agg(s.source, (select count(*) from public.plug_referrals r where r.source = s.source and r.joined_at >= v_a and r.joined_at < v_b))
      from unnest(array['LINK', 'TYPED', 'WHATSAPP', 'LATE_ENTRY']) s(source)),
    'joined', (select count(*) from public.plug_referrals where joined_at >= v_a and joined_at < v_b),
    'flagged', (select count(*) from public.plug_referrals r where r.joined_at >= v_a and r.joined_at < v_b and exists (select 1 from public.plug_reviews w where w.referral_id = r.id)),
    'budget', public.plug_budget_state());
end;
$$;

-- For a spreadsheet. No account ID at all, so a file that leaves AskAlert points to nobody.
create function public.admin_plug_export(p_kind text, p_from date default null, p_to date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rows jsonb; v_a timestamptz := public.plug_day(p_from, false); v_b timestamptz := public.plug_day(p_to, true);
begin
  perform public.plug_staff(p_kind = 'rewards');
  if p_kind = 'referrals' then
    select jsonb_agg(jsonb_build_object('id', id, 'status', status, 'mode', referrer_mode, 'source', source, 'created_at', created_at, 'joined_at', joined_at, 'cleared_at', cleared_at,
             'flag', case when review_flag then review_reason_code end, 'end_reason', reverse_reason_code) order by created_at desc) into v_rows
      from (select * from public.plug_referrals where created_at >= v_a and created_at < v_b order by created_at desc limit 5000) r;
  elsif p_kind = 'rewards' then
    select jsonb_agg(jsonb_build_object('id', e.id, 'reward_id', e.reward_id, 'mode', e.mode, 'step', w.step, 'kind', w.kind, 'event', e.event, 'value_minor', e.value_minor, 'at', e.created_at) order by e.id desc) into v_rows
      from (select * from public.plug_reward_events where created_at >= v_a and created_at < v_b order by id desc limit 5000) e join public.plug_rewards w on w.id = e.reward_id;
  else
    raise exception 'invalid_filter' using errcode = '22023';
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'plug_exported', case p_kind when 'rewards' then 'plug_reward_events' else 'plug_referrals' end, null, jsonb_build_object('kind', p_kind, 'rows', coalesce(jsonb_array_length(v_rows), 0)));
  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

revoke all on function public.plug_staff(boolean), public.plug_day(date, boolean), public.plug_budget_state(), public.plug_budget_warn() from public, anon, authenticated, service_role;
do $$
declare f text;
begin
  foreach f in array array['admin_plug_referrals(text, text, text, date, date, integer, integer)', 'admin_plug_reviews(text, integer)', 'admin_plug_end_referral(uuid, text)', 'admin_plug_find_code(text)',
      'admin_plug_revoke_code(uuid, text)', 'admin_plug_rewards(text, text, date, date, integer, integer)', 'admin_plug_report(date, date)', 'admin_plug_export(text, date, date)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
