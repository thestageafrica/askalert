-- Prize Draw, part 3: tickets for cleared friends, taking them back, and the freeze before the draw. Off.
-- Down: supabase/rollbacks/20261211000495_prize_entries.down.sql

alter table public.prize_entries add column seen_at timestamptz;

-- The friend's first job is worth enough for this draw, after what was given back.
create function public.prize_job_ok(r public.plug_referrals, p_min bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select p_min = 0 or coalesce((select sum(coalesce(p.base_minor, p.amount_minor)) from public.payments p where p.booking_id = r.first_paid_booking_id and p.paid_at is not null
           and p.purpose in ('booking', 'inspection_fee', 'job_balance', 'milestone', 'service_payment', 'inspection_balance', 'change_order')), 0)
       - coalesce((select sum(f.amount_minor) from public.refunds f join public.payments p on p.id = f.payment_id
           where p.booking_id = r.first_paid_booking_id and f.covers = 'price' and f.kind <> 'goodwill_credit' and f.status <> 'failed'), 0) >= p_min;
$$;

-- Brings one person's tickets in line with their friends. p_final is the last check at the freeze: it only takes away.
create function public.prize_refresh(p_user uuid, p_campaign uuid, p_final boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare c public.prize_campaigns; v_ok boolean; v_ids uuid[]; v_id uuid; v_cleared integer; v_now timestamptz := timezone('utc', now()); e record;
begin
  select * into c from public.prize_campaigns where id = p_campaign for share;
  if c.id is null or c.status <> 'LIVE' or c.frozen_at is not null or not (p_final or public.prize_open(c)) then return; end if;
  -- Nothing is made before the person has said they are 18 and have read the terms.
  if not exists (select 1 from public.prize_consents where campaign_id = c.id and user_id = p_user) then return; end if;
  perform pg_advisory_xact_lock(hashtext('prize_user:' || p_user::text));
  v_ok := public.prize_eligible(p_user, c);
  for e in
    select x.id from public.prize_entries x where x.campaign_id = c.id and x.user_id = p_user and x.status = 'ACTIVE'
       and (not v_ok or x.source = 'REFERRAL' and (select count(*) from public.prize_entry_friends f join public.plug_referrals r on r.id = f.referral_id
              where f.entry_id = x.id and r.status = 'CLEARED' and r.referrer_user_id = p_user and public.prize_job_ok(r, c.min_job_value_kobo)) < c.entries_per_referrals)
  loop
    update public.prize_entries set status = 'REMOVED', removed_reason = case when v_ok then 'friend_lost' else 'not_eligible' end, removed_at = v_now where id = e.id;
    -- The other friends are free to count again.
    delete from public.prize_entry_friends where entry_id = e.id;
    insert into public.audit_log (actor, action, table_name, record_id, payload) values ('system', 'prize_entry_removed', 'prize_entries', e.id, jsonb_build_object('campaign_id', c.id, 'reason', case when v_ok then 'friend_lost' else 'not_eligible' end));
  end loop;
  if p_final or not v_ok then return; end if;
  select count(*) into v_cleared from public.plug_referrals where referrer_user_id = p_user and status = 'CLEARED' and c.eligible_mode in (referrer_mode, 'both');
  while (select count(*) from public.prize_entries where campaign_id = c.id and user_id = p_user and status = 'ACTIVE') < c.max_entries_per_user loop
    select array_agg(q.id) into v_ids from (
      select r.id from public.plug_referrals r where r.referrer_user_id = p_user and r.status = 'CLEARED' and not r.review_flag and c.eligible_mode in (r.referrer_mode, 'both')
         and public.prize_job_ok(r, c.min_job_value_kobo) and not exists (select 1 from public.prize_entry_friends f where f.referral_id = r.id)
       order by r.cleared_at, r.id limit c.entries_per_referrals) q;
    exit when coalesce(cardinality(v_ids), 0) < c.entries_per_referrals;
    v_id := public.prize_entry_add(c.id, p_user, 'REFERRAL', v_cleared);
    insert into public.prize_entry_friends (referral_id, entry_id) select x, v_id from unnest(v_ids) x;
  end loop;
end;
$$;

create function public.prize_touch()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.feature_on('prize_draw_enabled') then return null; end if;
  for v_id in select c.id from public.prize_campaigns c join public.prize_consents s on s.campaign_id = c.id and s.user_id = new.referrer_user_id where c.status = 'LIVE' and c.frozen_at is null loop
    begin
      perform public.prize_refresh(new.referrer_user_id, v_id);
    exception when others then
      -- A friend's job never fails because of a draw. The freeze checks every ticket again.
      perform public.ops_alert('prize_refresh', sqlstate);
    end;
  end loop;
  return null;
end;
$$;
create trigger prize_touch after update of status, review_flag on public.plug_referrals for each row
  when (old.status is distinct from new.status or old.review_flag is distinct from new.review_flag) execute function public.prize_touch();

-- The tickets in the draw, smallest first, and their SHA-256: the numbers joined by commas.
create function public.prize_tickets(p_campaign uuid)
returns integer[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(ticket_number order by ticket_number), '{}') from public.prize_entries where campaign_id = p_campaign and status = 'ACTIVE';
$$;
create function public.prize_sha(p_text text)
returns text language sql immutable set search_path = public, extensions as $$
  select encode(extensions.digest(p_text, 'sha256'), 'hex');
$$;
-- drand "quicknet": round 1 came out at 1692803367, and one more every 3 seconds. The first round at or after a moment.
create function public.prize_round_at(p_at timestamptz)
returns bigint language sql immutable set search_path = public as $$
  select ceil((extract(epoch from p_at) - 1692803367) / 3)::bigint + 1;
$$;

create function public.prize_freeze(p_campaign uuid)
returns text language plpgsql security definer set search_path = public as $$
declare c public.prize_campaigns; v_user uuid; v_tickets integer[]; v_now timestamptz := timezone('utc', now()); v_hash text; v_round bigint;
begin
  select * into c from public.prize_campaigns where id = p_campaign for update;
  if c.id is null or c.status <> 'LIVE' or c.frozen_at is not null or v_now < public.prize_closes_at(c) then return 'not_due'; end if;
  if exists (select 1 from public.prize_entries e join public.prize_entry_friends f on f.entry_id = e.id join public.plug_referrals r on r.id = f.referral_id where e.campaign_id = c.id and e.status = 'ACTIVE' and r.review_flag) then
    perform public.ops_alert('prize_freeze', 'reviews_open');
    return 'reviews_open';
  end if;
  for v_user in select distinct user_id from public.prize_entries where campaign_id = c.id and status = 'ACTIVE' loop perform public.prize_refresh(v_user, c.id, true); end loop;
  v_tickets := public.prize_tickets(c.id);
  v_hash := public.prize_sha(array_to_string(v_tickets, ','));
  -- A public number that does not exist yet: an hour after the end, or an hour from now if this is late.
  v_round := public.prize_round_at(greatest(c.ends_at, v_now) + interval '1 hour');
  update public.prize_campaigns set frozen_at = v_now, entries_count = cardinality(v_tickets), entries_hash = v_hash, drand_round = v_round, updated_at = v_now where id = c.id;
  perform public.prize_audit('prize_entries_frozen', c.id, jsonb_build_object('entries_count', cardinality(v_tickets), 'entries_hash', v_hash, 'drand_round', v_round));
  return 'frozen';
end;
$$;

create function public.my_prize_claim(p_campaign uuid, p_adult boolean, p_terms_version integer)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); c public.prize_campaigns;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into c from public.prize_campaigns where id = p_campaign;
  if c.id is null or not public.prize_open(c) then raise exception 'entry_closed' using errcode = '22023'; end if;
  if not public.prize_eligible(v_uid, c) then raise exception 'not_eligible' using errcode = '22023'; end if;
  perform public.prize_agree(v_uid, c, p_adult, p_terms_version);
  perform public.prize_refresh(v_uid, c.id);
end;
$$;

revoke all on function public.prize_job_ok(public.plug_referrals, bigint), public.prize_refresh(uuid, uuid, boolean), public.prize_touch(), public.prize_tickets(uuid), public.prize_sha(text), public.prize_round_at(timestamptz),
  public.prize_freeze(uuid) from public, anon, authenticated, service_role;
revoke all on function public.my_prize_claim(uuid, boolean, integer) from public, anon;
grant execute on function public.my_prize_claim(uuid, boolean, integer) to authenticated;

notify pgrst, 'reload schema';
