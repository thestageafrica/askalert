-- 539: trust signals, ranked flags and safe automatic actions (H3).
-- Off by default. trust_enabled collects and ranks; trust_enforce acts; trust_auto_suspend lets a Critical rule with two strong signals suspend.
-- No amount changes anywhere: rewards only wait. Hashes are made in the edge functions with their secret, never here.

insert into public.feature_switches (key, enabled, reason) values
  ('trust_enabled', false, 'Built off (H3)'), ('trust_enforce', false, 'Built off (H3): watching only'), ('trust_auto_suspend', false, 'Built off (H3)')
on conflict (key) do nothing;

-- ── What is kept ─────────────────────────────────────────────────────────────

create table public.trust_events (
  id bigint generated always as identity primary key,
  day date not null default ((now() at time zone 'Africa/Lagos')::date),
  kind text not null check (kind in ('sign_up', 'sign_in', 'failed_sign_in', 'verify_phone', 'payment', 'bank_change', 'plug_invite', 'plug_reward', 'prize_entry', 'payout_request')),
  user_id uuid references auth.users (id) on delete cascade,
  device_hash text not null default '', ip inet, ip_hash text not null default '', net text not null default '',
  browser text not null default '', os text not null default '', lang text not null default '', zone text not null default '', screen text not null default '',
  country text not null default '', network text not null default '',
  times integer not null default 1, at timestamptz not null default now(), last_at timestamptz not null default now()
);
-- One row a day for the same thing, however often it happens.
create unique index trust_events_once on public.trust_events (day, kind, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid), device_hash, ip_hash);
create index trust_events_device_idx on public.trust_events (device_hash, last_at desc) where device_hash <> '';
create index trust_events_net_idx on public.trust_events (net, last_at desc) where net <> '';
create index trust_events_user_idx on public.trust_events (user_id, last_at desc);
create index trust_events_last_idx on public.trust_events (last_at);
create index trust_events_raw_idx on public.trust_events (at) where ip is not null;

create table public.trust_banks (user_id uuid not null references auth.users (id) on delete cascade, bank_hash text not null, at timestamptz not null default now(), primary key (user_id, bank_hash));
create index trust_banks_hash_idx on public.trust_banks (bank_hash);

create table public.trust_rules (
  key text primary key, name text not null, explains text not null, position integer not null,
  severity text not null check (severity in ('low', 'medium', 'high', 'critical')), score integer not null check (score between 0 and 100),
  threshold integer not null check (threshold between 1 and 100000), minutes integer not null check (minutes between 1 and 525600),
  action text not null check (action in ('flag', 'block_ip', 'step_up', 'hold_rewards', 'restrict', 'suspend')),
  feature text not null default '', enabled boolean not null default true, updated_at timestamptz not null default now(), updated_by uuid
);
insert into public.trust_rules (position, key, name, explains, severity, score, threshold, minutes, action, feature) values
  (1, 'device_accounts', 'Many accounts on one phone or computer', 'This many people used one device in the time.', 'medium', 40, 3, 43200, 'hold_rewards', ''),
  (2, 'invite_device', 'The person who invited and the friend share a device', 'Both used the same device.', 'high', 65, 1, 129600, 'hold_rewards', ''),
  (3, 'invite_network', 'The person who invited and the friend look alike', 'Same network, browser and system in the time. A network alone proves nothing.', 'low', 20, 1, 1440, 'flag', ''),
  (4, 'signup_burst_device', 'Many new accounts from one device', 'This many people joined from one device in the time.', 'high', 70, 3, 60, 'hold_rewards', ''),
  (5, 'signup_burst_network', 'Many new accounts from one network', 'This many people joined from one network in the time. Phone networks are shared, so this is only shown.', 'low', 25, 15, 60, 'flag', ''),
  (6, 'linked_rewards', 'Rewards or draw tickets for linked accounts', 'This many people on one device have a Plug reward or a Prize Draw ticket.', 'high', 75, 2, 43200, 'hold_rewards', ''),
  (7, 'failed_sign_ins', 'Many failed sign-ins', 'This many failed sign-ins came from one address in the time.', 'high', 60, 40, 60, 'block_ip', ''),
  (8, 'ban_evasion', 'A new account on the device of a closed one', 'High with the device alone. Critical when something else matches too, such as the same bank account.', 'critical', 100, 1, 43200, 'suspend', ''),
  (9, 'fast_bank_change', 'A new account changes its payout bank account', 'The bank account changed within this many minutes of joining.', 'high', 60, 1, 60, 'step_up', ''),
  (10, 'shared_bank', 'One bank account on several people', 'This many people use one bank account.', 'high', 70, 2, 525600, 'flag', ''),
  (11, 'fast_requests', 'Very many requests', 'This many requests from one person in the time.', 'medium', 35, 15, 60, 'restrict', 'create_request'),
  (12, 'fast_messages', 'Very many chat messages', 'This many messages from one person in the time.', 'medium', 35, 150, 60, 'restrict', 'chat'),
  (13, 'reused_phone', 'One phone number on many accounts', 'This many people verified one number, one after another.', 'medium', 40, 3, 129600, 'flag', '');

create table public.trust_flags (
  id uuid primary key default gen_random_uuid(),
  rule text not null references public.trust_rules (key), severity text not null check (severity in ('low', 'medium', 'high', 'critical')), score integer not null,
  group_key text not null, action text not null, evidence jsonb not null default '{}', strong integer not null default 0,
  status text not null default 'open' check (status in ('open', 'dismissed', 'safe', 'done')), acted boolean not null default false,
  first_at timestamptz not null default now(), last_at timestamptz not null default now(), told_at timestamptz,
  decided_at timestamptz, decided_by uuid, reason text not null default ''
);
create unique index trust_flags_open_once on public.trust_flags (rule, group_key) where status = 'open';
create index trust_flags_queue_idx on public.trust_flags (status, severity, last_at desc);
create table public.trust_flag_people (flag_id uuid not null references public.trust_flags (id) on delete cascade, user_id uuid not null references auth.users (id) on delete cascade, primary key (flag_id, user_id));
create index trust_flag_people_user_idx on public.trust_flag_people (user_id);

create table public.trust_safe (
  id uuid primary key default gen_random_uuid(), kind text not null check (kind in ('device', 'network')), value text not null,
  reason text not null, until timestamptz not null, by_user uuid, at timestamptz not null default now(), unique (kind, value)
);
create table public.trust_holds (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users (id) on delete cascade, flag_id uuid references public.trust_flags (id) on delete set null,
  reason text not null default '', since timestamptz not null default now(), by_user uuid, released_at timestamptz, released_by uuid, release_reason text not null default ''
);
create unique index trust_holds_once on public.trust_holds (user_id) where released_at is null;
create table public.trust_blocks (ip_hash text not null, what text not null check (what in ('sign_in')), until timestamptz not null, flag_id uuid references public.trust_flags (id) on delete cascade, primary key (ip_hash, what));
create table public.trust_step_ups (user_id uuid primary key references auth.users (id) on delete cascade, since timestamptz not null default now(), flag_id uuid references public.trust_flags (id) on delete set null);

do $$
declare t text;
begin
  foreach t in array array['trust_events', 'trust_banks', 'trust_rules', 'trust_flags', 'trust_flag_people', 'trust_safe', 'trust_holds', 'trust_blocks', 'trust_step_ups'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('create policy %I on public.%I for all to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end;
$$;

create function public.trust_days(p_key text, p_default integer) returns integer language sql stable security definer set search_path to 'public' as $$
  select coalesce((select (value ->> p_key)::integer from public.app_settings where key = 'trust.retention'), p_default);
$$;

-- ── Writing an event ─────────────────────────────────────────────────────────

-- /24 for IPv4 and /48 for IPv6: a neighbourhood, not a person.
create function public.trust_net(p_ip inet) returns text language sql immutable set search_path to 'public' as $$
  select case when p_ip is null then '' when family(p_ip) = 4 then host(network(set_masklen(p_ip, 24))) || '/24' else host(network(set_masklen(p_ip, 48))) || '/48' end;
$$;

create function public.trust_note(p_kind text, p_user uuid, p_device_hash text, p_ip text, p_ip_hash text, p_about jsonb) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ip inet; v_kind text := p_kind; a jsonb := coalesce(p_about, '{}');
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service_role_only' using errcode = '42501'; end if;
  if not public.feature_on('trust_enabled') then return; end if;
  begin v_ip := nullif(btrim(coalesce(p_ip, '')), '')::inet; exception when others then v_ip := null; end;
  -- The first time we see a person who joined in the last hour is the sign-up.
  if v_kind = 'sign_in' and exists (select 1 from auth.users where id = p_user and created_at > now() - interval '1 hour') and not exists (select 1 from public.trust_events where user_id = p_user) then
    v_kind := 'sign_up';
  end if;
  insert into public.trust_events as e (kind, user_id, device_hash, ip, ip_hash, net, browser, os, lang, zone, screen, country, network)
  values (v_kind, p_user, left(coalesce(p_device_hash, ''), 64), v_ip, left(coalesce(p_ip_hash, ''), 64), public.trust_net(v_ip), left(coalesce(a ->> 'browser', ''), 40), left(coalesce(a ->> 'os', ''), 40),
    left(coalesce(a ->> 'lang', ''), 12), left(coalesce(a ->> 'zone', ''), 40), left(coalesce(a ->> 'screen', ''), 8), left(coalesce(a ->> 'country', ''), 2), left(coalesce(a ->> 'network', ''), 60))
  on conflict (day, kind, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid), device_hash, ip_hash)
    -- A signed-in person opens the app many times a day: that is not written again. Failed tries are counted.
    do update set times = e.times + 1, last_at = now() where excluded.kind = 'failed_sign_in';
end;
$$;

-- What the database sees by itself. It takes the device and network from the person's last sign-in.
create function public.trust_note_own(p_kind text, p_user uuid) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if p_user is null or not public.feature_on('trust_enabled') then return; end if;
  insert into public.trust_events (kind, user_id, device_hash, ip, ip_hash, net, browser, os, lang, zone, screen, country, network)
  select p_kind, p_user, coalesce(l.device_hash, ''), l.ip, coalesce(l.ip_hash, ''), coalesce(l.net, ''), coalesce(l.browser, ''), coalesce(l.os, ''), coalesce(l.lang, ''), coalesce(l.zone, ''), coalesce(l.screen, ''), coalesce(l.country, ''), coalesce(l.network, '')
    from (select 1) one left join lateral (select * from public.trust_events where user_id = p_user and last_at > now() - interval '30 days' order by last_at desc limit 1) l on true
  on conflict do nothing;
exception when others then
  -- A signal must never stop a payment, a check or a reward. Staff hear about it once.
  perform public.ops_alert('trust_note', sqlstate);
  return;
end;
$$;

create function public.trust_note_row() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare j jsonb := to_jsonb(new); v uuid;
begin
  v := coalesce(j ->> 'user_id', j ->> 'buyer_user_id', j ->> 'invitee_user_id')::uuid;
  if v is null and j ? 'vendor_profile_id' then select user_id into v from public.vendor_profiles where id = (j ->> 'vendor_profile_id')::uuid; end if;
  perform public.trust_note_own(tg_argv[0], v);
  return null;
exception when others then
  perform public.ops_alert('trust_note', sqlstate);
  return null;
end;
$$;
create trigger trust_note after insert on public.verified_phones for each row execute function public.trust_note_row('verify_phone');
create trigger trust_note after insert on public.payments for each row execute function public.trust_note_row('payment');
create trigger trust_note after insert or update of bank_code, account_last4, account_name on public.vendor_bank_accounts for each row execute function public.trust_note_row('bank_change');
create trigger trust_note after insert on public.plug_referrals for each row execute function public.trust_note_row('plug_invite');
create trigger trust_note after insert on public.plug_rewards for each row execute function public.trust_note_row('plug_reward');
create trigger trust_note after insert on public.prize_entries for each row execute function public.trust_note_row('prize_entry');
create trigger trust_note after insert on public.payouts for each row execute function public.trust_note_row('payout_request');

create function public.trust_bank_note(p_user uuid, p_bank_hash text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service_role_only' using errcode = '42501'; end if;
  if not public.feature_on('trust_enabled') or length(coalesce(p_bank_hash, '')) <> 64 then return; end if;
  insert into public.trust_banks (user_id, bank_hash) values (p_user, p_bank_hash) on conflict do nothing;
end;
$$;

-- ── Who is linked, and how strongly ──────────────────────────────────────────

create function public.trust_is_safe(p_kind text, p_value text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.trust_safe where kind = p_kind and value = p_value and until > now());
$$;

-- People who used one device, or one bank account. Never by network: phone networks are shared by thousands.
create function public.trust_linked(p_user uuid) returns table (user_id uuid, device boolean, bank boolean) language sql stable security definer set search_path to 'public' as $$
  select x.user_id, bool_or(x.device), bool_or(x.bank) from (
    select e.user_id, true as device, false as bank from public.trust_events e
     where e.user_id is not null and e.device_hash <> '' and e.last_at > now() - interval '180 days' and not public.trust_is_safe('device', e.device_hash)
       and e.device_hash in (select m.device_hash from public.trust_events m where m.user_id = p_user and m.device_hash <> '' and m.last_at > now() - interval '180 days')
    union all
    select b.user_id, false, true from public.trust_banks b where b.bank_hash in (select m.bank_hash from public.trust_banks m where m.user_id = p_user)) x
   where x.user_id <> p_user group by x.user_id limit 200;
$$;

-- Same device, same bank account, same identity check, same card: each is one strong signal between two people.
create function public.trust_strong(p_a uuid, p_b uuid) returns text[] language sql stable security definer set search_path to 'public' as $$
  select coalesce(array_agg(s order by s), '{}') from (
    select 'same_device' as s where exists (select 1 from public.trust_linked(p_a) l where l.user_id = p_b and l.device)
    union select 'same_bank_account' where exists (select 1 from public.trust_linked(p_a) l where l.user_id = p_b and l.bank)
    union select m.reason from public.plug_marks(p_a) m join public.plug_marks(p_b) n using (reason, mark) where m.reason in ('same_bank_account', 'same_identity', 'same_card')) x;
$$;

-- ── Flags and what follows ───────────────────────────────────────────────────

create function public.trust_apply(p_flag uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare f public.trust_flags; u uuid; v_rule public.trust_rules; v_action text; v_hash text;
begin
  select * into f from public.trust_flags where id = p_flag for update;
  if f.id is null or f.status <> 'open' or f.acted or not public.feature_on('trust_enforce') then return; end if;
  select * into v_rule from public.trust_rules where key = f.rule;
  v_action := f.action;
  -- Suspending by itself needs a Critical flag, two strong signals and its own switch. Otherwise rewards wait and staff decide.
  if v_action = 'suspend' and not (f.severity = 'critical' and f.strong >= 2 and public.feature_on('trust_auto_suspend')) then v_action := 'hold_rewards'; end if;
  if v_action = 'block_ip' then
    insert into public.trust_blocks (ip_hash, what, until, flag_id) values (f.group_key, 'sign_in', now() + interval '1 hour', f.id)
    on conflict (ip_hash, what) do update set until = excluded.until, flag_id = excluded.flag_id;
  else
    for u in select user_id from public.trust_flag_people where flag_id = f.id loop
      continue when exists (select 1 from public.user_roles where user_id = u and status = 'active' and role like 'admin\_%');
      if v_action = 'hold_rewards' then
        insert into public.trust_holds (user_id, flag_id, reason) values (u, f.id, 'rule:' || f.rule) on conflict (user_id) where released_at is null do nothing;
      elsif v_action = 'step_up' then
        insert into public.trust_step_ups (user_id, flag_id) values (u, f.id) on conflict (user_id) do update set since = now(), flag_id = excluded.flag_id;
        delete from public.mfa_session_passes where user_id = u;
      elsif v_action = 'restrict' and v_rule.feature <> '' and public.account_feature_until(u, v_rule.feature) is null then
        perform public.account_act(u, 'restrict', array[v_rule.feature], 'unusual_activity', 'Trust rule: ' || v_rule.name, '/trust/?flag=' || f.id, now() + interval '1 day', null);
      -- Only the new account, never the people it is linked to.
      elsif v_action = 'suspend' and u::text = f.group_key and public.account_state(u) = 'active' then
        perform public.account_act(u, 'suspend', '{}', 'linked_account', 'Trust rule: ' || v_rule.name, '/trust/?flag=' || f.id, now() + interval '7 days', null);
      end if;
    end loop;
  end if;
  update public.trust_flags set acted = v_action <> 'flag' where id = f.id;
end;
$$;

create function public.trust_flag(p_rule text, p_group text, p_people uuid[], p_evidence jsonb, p_strong integer default 0, p_severity text default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare r public.trust_rules; v_id uuid; v_new boolean; v_last timestamptz;
begin
  select * into r from public.trust_rules where key = p_rule and enabled;
  if r.key is null then return null; end if;
  -- Staff already looked at this group. The same thing is not raised again for 30 days.
  if exists (select 1 from public.trust_flags where rule = p_rule and group_key = p_group and status <> 'open' and decided_at > now() - interval '30 days'
      and not exists (select 1 from unnest(p_people) x where x not in (select user_id from public.trust_flag_people p where p.flag_id = trust_flags.id))) then return null; end if;
  insert into public.trust_flags as f (rule, severity, score, group_key, action, evidence, strong)
  values (r.key, coalesce(p_severity, r.severity), r.score, p_group, r.action, coalesce(p_evidence, '{}'), p_strong)
  on conflict (rule, group_key) where status = 'open' do update set last_at = now(), evidence = excluded.evidence, strong = greatest(f.strong, excluded.strong),
    severity = case when excluded.severity = 'critical' then 'critical' else f.severity end,
    acted = f.acted and not (excluded.severity = 'critical' and f.severity <> 'critical')
  returning id into v_id;
  insert into public.trust_flag_people (flag_id, user_id) select v_id, x from unnest(p_people) x where x is not null on conflict do nothing;
  if found then update public.trust_flags set acted = false where id = v_id; end if;
  -- The flag stays for staff even when the action could not be taken.
  begin perform public.trust_apply(v_id); exception when others then perform public.ops_alert('trust_apply', sqlstate); end;
  return v_id;
end;
$$;

-- Every rule that is about one person. Called for new events, and right before a reward or a ticket is given.
create function public.trust_check_person(p_user uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare r public.trust_rules; d record; v uuid[]; v_other uuid; v_strong text[]; v_n integer; v_created timestamptz; v_ref record;
begin
  if p_user is null or not public.feature_on('trust_enabled') then return; end if;
  select created_at into v_created from auth.users where id = p_user;

  for d in select distinct e.device_hash from public.trust_events e where e.user_id = p_user and e.device_hash <> '' and e.last_at > now() - interval '30 days' limit 5 loop
    continue when public.trust_is_safe('device', d.device_hash);
    select * into r from public.trust_rules where key = 'device_accounts';
    select array_agg(distinct user_id) into v from public.trust_events where device_hash = d.device_hash and user_id is not null and last_at > now() - make_interval(mins => r.minutes);
    if cardinality(v) >= r.threshold then perform public.trust_flag(r.key, d.device_hash, v, jsonb_build_object('people', cardinality(v), 'days', r.minutes / 1440)); end if;

    select * into r from public.trust_rules where key = 'signup_burst_device';
    select array_agg(distinct user_id) into v from public.trust_events where device_hash = d.device_hash and kind = 'sign_up' and at > now() - make_interval(mins => r.minutes);
    if cardinality(v) >= r.threshold then perform public.trust_flag(r.key, d.device_hash, v, jsonb_build_object('people', cardinality(v), 'minutes', r.minutes)); end if;

    select * into r from public.trust_rules where key = 'linked_rewards';
    select array_agg(distinct user_id) into v from public.trust_events where device_hash = d.device_hash and kind in ('plug_reward', 'prize_entry') and last_at > now() - make_interval(mins => r.minutes);
    if cardinality(v) >= r.threshold then perform public.trust_flag(r.key, d.device_hash, v, jsonb_build_object('people', cardinality(v))); end if;

    -- The device was used by an account that is closed now, and this account is newer than that.
    select * into r from public.trust_rules where key = 'ban_evasion';
    select e.user_id into v_other from public.trust_events e join public.account_states s on s.user_id = e.user_id and s.state = 'banned'
     where e.device_hash = d.device_hash and e.user_id <> p_user and s.set_at < v_created and v_created > now() - make_interval(mins => r.minutes) limit 1;
    if v_other is not null then
      v_strong := public.trust_strong(p_user, v_other);
      perform public.trust_flag(r.key, p_user::text, array[p_user], jsonb_build_object('closed_account', v_other, 'signals', to_jsonb(v_strong)), cardinality(v_strong), case when cardinality(v_strong) >= 2 then 'critical' else 'high' end);
    end if;
  end loop;

  for v_ref in select x.id, x.referrer_user_id a, x.invitee_user_id b from public.plug_referrals x
      where (x.invitee_user_id = p_user or x.referrer_user_id = p_user) and x.status not in ('INVITED', 'REJECTED', 'REVERSED') order by x.id desc limit 20 loop
    if exists (select 1 from public.trust_linked(v_ref.b) l where l.user_id = v_ref.a and l.device) then
      perform public.trust_flag('invite_device', v_ref.id::text, array[v_ref.a, v_ref.b], jsonb_build_object('signals', to_jsonb(public.trust_strong(v_ref.a, v_ref.b))), 1);
    else
      select * into r from public.trust_rules where key = 'invite_network';
      if exists (select 1 from public.trust_events e join public.trust_events o on o.net = e.net and o.browser = e.browser and o.os = e.os and o.user_id = v_ref.a
           and o.last_at between e.last_at - make_interval(mins => r.minutes) and e.last_at + make_interval(mins => r.minutes)
         where e.user_id = v_ref.b and e.net <> '' and e.browser <> '' and e.kind in ('sign_up', 'sign_in') and e.at < v_created + interval '2 days' and not public.trust_is_safe('network', e.net)) then
        perform public.trust_flag('invite_network', v_ref.id::text, array[v_ref.a, v_ref.b], jsonb_build_object('minutes', r.minutes));
      end if;
    end if;
  end loop;

  select * into r from public.trust_rules where key = 'fast_bank_change';
  if exists (select 1 from public.trust_events where user_id = p_user and kind = 'bank_change' and at < v_created + make_interval(mins => r.minutes)) then
    perform public.trust_flag(r.key, p_user::text, array[p_user], jsonb_build_object('minutes', r.minutes));
  end if;

  select * into r from public.trust_rules where key = 'shared_bank';
  for d in select b.bank_hash, array_agg(o.user_id) as people from public.trust_banks b join public.trust_banks o using (bank_hash) where b.user_id = p_user group by b.bank_hash loop
    if cardinality(d.people) >= r.threshold then perform public.trust_flag(r.key, d.bank_hash, d.people, jsonb_build_object('people', cardinality(d.people)), 1); end if;
  end loop;

  select * into r from public.trust_rules where key = 'reused_phone';
  for d in select o.phone_e164, array_agg(distinct o.user_id) as people from public.verified_phones m join public.verified_phones o on o.phone_e164 = m.phone_e164
      where m.user_id = p_user and o.verified_at > now() - make_interval(mins => r.minutes) group by o.phone_e164 loop
    -- The number itself is not kept in the flag.
    if cardinality(d.people) >= r.threshold then perform public.trust_flag(r.key, md5('phone:' || d.phone_e164 || p_user::text), d.people, jsonb_build_object('people', cardinality(d.people))); end if;
  end loop;
end;
$$;

-- Every ten minutes, only for what is new since the last run.
create function public.trust_run() returns integer language plpgsql security definer set search_path to 'public' as $$
declare v_from timestamptz; v_to timestamptz := now(); r public.trust_rules; x record; n integer := 0; v_count integer;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'service_role_only' using errcode = '42501'; end if;
  if not public.feature_on('trust_enabled') or not pg_try_advisory_xact_lock(hashtext('trust_run')) then return 0; end if;
  v_from := coalesce((select (value #>> '{}')::timestamptz from public.app_settings where key = 'trust.last_run'), now() - interval '1 hour');

  for x in select distinct user_id from public.trust_events where last_at > v_from and last_at <= v_to and user_id is not null limit 500 loop
    begin perform public.trust_check_person(x.user_id); n := n + 1; exception when others then perform public.ops_alert('trust_run', sqlstate); end;
  end loop;

  select * into r from public.trust_rules where key = 'signup_burst_network';
  for x in select net, array_agg(distinct user_id) as people from public.trust_events where last_at > now() - make_interval(mins => r.minutes) and kind = 'sign_up' and net <> '' group by net having count(distinct user_id) >= r.threshold loop
    if not public.trust_is_safe('network', x.net) then perform public.trust_flag(r.key, x.net, x.people, jsonb_build_object('people', cardinality(x.people), 'minutes', r.minutes)); end if;
  end loop;

  select * into r from public.trust_rules where key = 'failed_sign_ins';
  for x in select ip_hash, min(net) as net, sum(times) as tries from public.trust_events where last_at > now() - make_interval(mins => r.minutes) and kind = 'failed_sign_in' and ip_hash <> '' group by ip_hash having sum(times) >= r.threshold loop
    if not public.trust_is_safe('network', x.net) then perform public.trust_flag(r.key, x.ip_hash, '{}', jsonb_build_object('tries', x.tries, 'minutes', r.minutes, 'net', x.net)); end if;
  end loop;

  select * into r from public.trust_rules where key = 'fast_requests';
  for x in select buyer_user_id as u, count(*) as c from public.requests where created_at > now() - make_interval(mins => least(r.minutes, 1440)) and buyer_user_id is not null group by 1 having count(*) >= r.threshold loop
    perform public.trust_flag(r.key, x.u::text, array[x.u], jsonb_build_object('count', x.c, 'minutes', r.minutes));
  end loop;
  select * into r from public.trust_rules where key = 'fast_messages';
  for x in select coalesce(cp.user_id, vp.user_id) as u, sum(m.c) as c
      from (select conversation_id, sender_role::text as side, count(*) as c from public.messages where created_at > now() - make_interval(mins => least(r.minutes, 1440)) and conversation_id is not null and sender_role::text in ('buyer', 'vendor') group by 1, 2) m
      join public.conversation_participants cp on cp.conversation_id = m.conversation_id and cp.role::text = m.side
      left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
     where coalesce(cp.user_id, vp.user_id) is not null group by 1 having sum(m.c) >= r.threshold loop
    perform public.trust_flag(r.key, x.u::text, array[x.u], jsonb_build_object('count', x.c, 'minutes', r.minutes));
  end loop;

  insert into public.app_settings (key, value) values ('trust.last_run', to_jsonb(v_to)) on conflict (key) do update set value = excluded.value, updated_at = now();

  -- One notice for everything serious since the last one, at most one an hour.
  select count(*) into v_count from public.trust_flags where status = 'open' and told_at is null and severity in ('high', 'critical');
  if v_count > 0 then
    perform public.notify_admins('system', 'Trust center: ' || public.count_words(v_count, 'serious flag', 'serious flags') || ' to look at', 'Open the Trust center to see what happened and decide.', 'trust', null, '/trust/', 'trust:' || to_char(now(), 'YYYYMMDDHH24'), 'all', null);
    update public.trust_flags set told_at = now() where status = 'open' and told_at is null and severity in ('high', 'critical');
  end if;
  return n;
end;
$$;

-- ── Rewards and tickets wait ─────────────────────────────────────────────────

create function public.trust_held(p_user uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.feature_on('trust_enabled') and public.feature_on('trust_enforce') and exists (select 1 from public.trust_holds where user_id = p_user and released_at is null);
$$;
-- Asked right before a reward opens or a ticket is given. The reward stays as it is and opens by itself after the review.
create function public.trust_waits(p_user uuid, p_feature text) returns boolean language plpgsql security definer set search_path to 'public' as $$
begin
  if public.feature_on('account_enforcement') and (public.account_state(p_user) <> 'active' or public.account_feature_until(p_user, p_feature) is not null) then return true; end if;
  if not public.feature_on('trust_enabled') then return false; end if;
  begin perform public.trust_check_person(p_user); exception when others then perform public.ops_alert('trust_check', sqlstate); end;
  return public.trust_held(p_user);
end;
$$;

select public.migration_patch('539', 'public.plug_reward_vest(uuid)', array[$o$  if w.id is null then return; end if;$o$, $n$  if w.id is null or public.trust_waits(w.user_id, 'plug') then return; end if;$n$]);
select public.migration_patch('539', 'public.my_plug_track(text)', array[$o$'budget_used', coalesce(v_budget, false),$o$, $n$'budget_used', coalesce(v_budget, false), 'under_review', public.trust_held(v_uid),$n$]);
select public.migration_patch('539', 'public.my_prize(text)', array[$o$    'can_enter', public.prize_eligible(v_uid, c),$o$, $n$    'can_enter', public.prize_eligible(v_uid, c), 'under_review', public.trust_held(v_uid),$n$]);
-- Tickets are kept. While a person is under review they are left out of the list, and the list waits up to three days for staff.
select public.migration_patch('539', 'public.prize_tickets(uuid)', array[$o$campaign_id = p_campaign and status = 'ACTIVE'$o$, $n$campaign_id = p_campaign and status = 'ACTIVE' and not public.trust_held(user_id)$n$]);
select public.migration_patch('539', 'public.prize_freeze(uuid)', array[$o$  for v_user in select distinct user_id from public.prize_entries where campaign_id = c.id and status = 'ACTIVE' loop$o$,
  $n$  if v_now < public.prize_closes_at(c) + interval '3 days' and exists (select 1 from public.prize_entries e where e.campaign_id = c.id and e.status = 'ACTIVE' and public.trust_held(e.user_id)) then
    perform public.ops_alert('prize_freeze', 'trust_reviews_open');
    return 'reviews_open';
  end if;
  for v_user in select distinct user_id from public.prize_entries where campaign_id = c.id and status = 'ACTIVE' loop$n$]);

-- ── The extra check at sign-in, and the block of one address ─────────────────

create function public.trust_step_up_open(p_user uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.trust_step_ups t where t.user_id = p_user and t.since > now() - interval '7 days'
      and not exists (select 1 from public.mfa_session_passes p where p.user_id = p_user and p.created_at >= t.since)) and public.feature_on('trust_enforce');
$$;
select public.migration_patch('539', 'public.second_step_state(uuid,uuid,text,boolean)', array[
  $o$(not enrolled and not p_password)$o$, $n$(not enrolled and not p_password and not public.trust_step_up_open(p_user_id))$n$,
  $o$when p_password then 'code'$o$, $n$when p_password or public.trust_step_up_open(p_user_id) then 'code'$n$]);

create function public.trust_ip_blocked(p_ip_hash text) returns boolean language plpgsql stable security definer set search_path to 'public' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service_role_only' using errcode = '42501'; end if;
  return public.feature_on('trust_enforce') and exists (select 1 from public.trust_blocks where ip_hash = p_ip_hash and what = 'sign_in' and until > now());
end;
$$;

-- ── The Trust center ─────────────────────────────────────────────────────────

create function public.trust_staff(p_act boolean) returns void language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(case when p_act then array['admin_super', 'admin_support'] else array['admin_super', 'admin_operations', 'admin_support', 'admin_finance', 'admin_readonly'] end) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
end;
$$;

-- 102.89.x.x: enough to compare, not enough to find a person.
create function public.trust_mask_ip(p_ip inet) returns text language sql immutable set search_path to 'public' as $$
  select case when p_ip is null then null when family(p_ip) = 4 then split_part(host(p_ip), '.', 1) || '.' || split_part(host(p_ip), '.', 2) || '.x.x' else split_part(host(p_ip), ':', 1) || ':' || split_part(host(p_ip), ':', 2) || ':…' end;
$$;

create function public.trust_would(p_flag public.trust_flags) returns text language sql stable security definer set search_path to 'public' as $$
  select case when p_flag.action = 'suspend' and not (p_flag.severity = 'critical' and p_flag.strong >= 2) then 'hold_rewards' else p_flag.action end;
$$;

create function public.admin_trust_center(p_severity text default null, p_status text default 'open', p_rule text default null, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.trust_staff(false);
  return jsonb_build_object('on', public.feature_on('trust_enabled'), 'enforce', public.feature_on('trust_enforce'), 'auto_suspend', public.feature_on('trust_auto_suspend'),
    'can_act', public.has_admin_role(array['admin_super', 'admin_support']), 'can_edit', public.has_admin_role(array['admin_super']),
    'counts', (select jsonb_build_object('critical', count(*) filter (where severity = 'critical'), 'high', count(*) filter (where severity = 'high'), 'medium', count(*) filter (where severity = 'medium'), 'low', count(*) filter (where severity = 'low')) from public.trust_flags where status = 'open'),
    'rules', (select jsonb_agg(jsonb_build_object('key', key, 'name', name) order by position) from public.trust_rules),
    'rows', coalesce((select jsonb_agg(q.x) from (
      select jsonb_build_object('id', f.id, 'rule', f.rule, 'title', r.name, 'severity', f.severity, 'score', f.score, 'evidence', f.evidence - 'closed_account' - 'net', 'people', (select count(*) from public.trust_flag_people p where p.flag_id = f.id),
          'action', public.trust_would(f), 'acted', f.acted, 'status', f.status, 'at', f.last_at) as x
        from public.trust_flags f join public.trust_rules r on r.key = f.rule
       where f.status = any (case when p_status = 'open' then array['open'] else array['dismissed', 'safe', 'done'] end) and (p_severity is null or f.severity = p_severity) and (p_rule is null or f.rule = p_rule)
       order by array_position(array['critical', 'high', 'medium', 'low'], f.severity), f.last_at desc limit least(greatest(coalesce(p_limit, 50), 1), 100)) q), '[]'::jsonb));
end;
$$;

create function public.admin_trust_flag(p_flag uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare f public.trust_flags; r public.trust_rules; v_raw boolean := public.has_admin_role(array['admin_super']);
begin
  perform public.trust_staff(false);
  select * into f from public.trust_flags where id = p_flag;
  if f.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  select * into r from public.trust_rules where key = f.rule;
  return jsonb_build_object('id', f.id, 'rule', f.rule, 'title', r.name, 'explains', r.explains, 'severity', f.severity, 'score', f.score, 'strong', f.strong, 'evidence', f.evidence, 'action', public.trust_would(f), 'acted', f.acted, 'status', f.status,
    'first_at', f.first_at, 'at', f.last_at, 'reason', f.reason, 'decided_at', f.decided_at, 'by', case when f.decided_by is not null then public.account_actor(f.decided_by) end, 'can_act', public.has_admin_role(array['admin_super', 'admin_support']),
    'raw_ip', v_raw, 'safe_kind', case when f.rule in ('device_accounts', 'signup_burst_device', 'linked_rewards') then 'device' when f.rule in ('signup_burst_network', 'failed_sign_ins') then 'network' end,
    'people', coalesce((select jsonb_agg(jsonb_build_object('user_id', p.user_id, 'joined', u.created_at, 'state', public.account_state(p.user_id), 'held', exists (select 1 from public.trust_holds h where h.user_id = p.user_id and h.released_at is null)) order by u.created_at)
        from public.trust_flag_people p join auth.users u on u.id = p.user_id where p.flag_id = f.id), '[]'::jsonb),
    'timeline', coalesce((select jsonb_agg(t.x) from (
      select jsonb_build_object('id', e.id, 'kind', e.kind, 'user_id', e.user_id, 'at', e.last_at, 'times', e.times, 'ip', case when v_raw then host(e.ip) else public.trust_mask_ip(e.ip) end, 'net', case when v_raw then e.net end,
          'device', left(e.device_hash, 6), 'browser', e.browser, 'os', e.os, 'country', e.country, 'network', e.network) as x
        from public.trust_events e
       where (e.user_id in (select user_id from public.trust_flag_people where flag_id = f.id) or f.rule = 'failed_sign_ins' and e.ip_hash = f.group_key and e.kind = 'failed_sign_in') and e.last_at > now() - interval '180 days'
       order by e.last_at desc limit 60) t), '[]'::jsonb));
end;
$$;

-- Dismiss, mark safe, hold rewards, release. Restrict, suspend and ban go through the account functions (538).
create function public.admin_trust_decide(p_flag uuid, p_what text, p_reason text, p_days integer default 90) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare f public.trust_flags; v_kind text; v_value text; u uuid;
begin
  perform public.trust_staff(true);
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  if p_what is null or p_what not in ('dismiss', 'safe', 'done', 'hold', 'release') then raise exception 'action_invalid' using errcode = '22023'; end if;
  select * into f from public.trust_flags where id = p_flag for update;
  if f.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if p_what in ('dismiss', 'safe', 'done') and f.status <> 'open' then raise exception 'flag_closed' using errcode = '22023'; end if;
  if p_what = 'safe' then
    v_kind := case when f.rule in ('device_accounts', 'signup_burst_device', 'linked_rewards') then 'device' when f.rule in ('signup_burst_network', 'failed_sign_ins') then 'network' end;
    v_value := case f.rule when 'failed_sign_ins' then f.evidence ->> 'net' else f.group_key end;
    if v_kind is null or coalesce(v_value, '') = '' then raise exception 'not_a_device' using errcode = '22023'; end if;
    insert into public.trust_safe (kind, value, reason, until, by_user) values (v_kind, v_value, left(btrim(p_reason), 300), now() + make_interval(days => least(greatest(coalesce(p_days, 90), 1), 365)), auth.uid())
    on conflict (kind, value) do update set reason = excluded.reason, until = excluded.until, by_user = excluded.by_user, at = now();
  end if;
  if p_what = 'hold' then
    insert into public.trust_holds (user_id, flag_id, reason, by_user) select user_id, f.id, left(btrim(p_reason), 300), auth.uid() from public.trust_flag_people where flag_id = f.id on conflict (user_id) where released_at is null do nothing;
  end if;
  -- A dismissed flag lets go of what it held, unless another open flag still holds the same person.
  if p_what in ('dismiss', 'safe', 'release') then
    for u in select h.user_id from public.trust_holds h join public.trust_flag_people p on p.user_id = h.user_id and p.flag_id = f.id where h.released_at is null loop
      continue when p_what <> 'release' and exists (select 1 from public.trust_flags o join public.trust_flag_people q on q.flag_id = o.id where q.user_id = u and o.id <> f.id and o.status = 'open' and o.acted and public.trust_would(o) = 'hold_rewards');
      update public.trust_holds set released_at = now(), released_by = auth.uid(), release_reason = left(btrim(p_reason), 300) where user_id = u and released_at is null;
    end loop;
    delete from public.trust_blocks where flag_id = f.id;
    delete from public.trust_step_ups where flag_id = f.id;
  end if;
  if p_what in ('dismiss', 'safe', 'done') then
    update public.trust_flags set status = case p_what when 'dismiss' then 'dismissed' else p_what end, decided_at = now(), decided_by = auth.uid(), reason = left(btrim(p_reason), 300) where id = f.id;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'trust_' || p_what, 'trust_flags', f.id, jsonb_build_object('rule', f.rule, 'reason', left(btrim(p_reason), 300)));
  -- What waited opens now, with the same amount.
  if p_what in ('dismiss', 'safe', 'release') then
    for u in select user_id from public.trust_flag_people where flag_id = f.id loop
      if not public.trust_held(u) then perform public.plug_refresh(u, m) from unnest(array['buyer', 'vendor']) m where exists (select 1 from public.plug_rewards w where w.user_id = u and w.mode = m and w.status = 'PENDING_VEST'); end if;
    end loop;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- For the user's page.
create function public.admin_trust_person(p_user_id uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.trust_staff(false);
  return jsonb_build_object('on', public.feature_on('trust_enabled'), 'held', exists (select 1 from public.trust_holds where user_id = p_user_id and released_at is null),
    'linked', coalesce((select jsonb_agg(jsonb_build_object('user_id', l.user_id, 'device', l.device, 'bank', l.bank, 'state', public.account_state(l.user_id))) from public.trust_linked(p_user_id) l), '[]'::jsonb),
    'flags', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'title', r.name, 'severity', f.severity, 'at', f.last_at) order by array_position(array['critical', 'high', 'medium', 'low'], f.severity), f.last_at desc)
        from public.trust_flag_people p join public.trust_flags f on f.id = p.flag_id and f.status = 'open' join public.trust_rules r on r.key = f.rule where p.user_id = p_user_id), '[]'::jsonb));
end;
$$;

create function public.admin_trust_settings() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.trust_staff(false);
  return jsonb_build_object('enforce', public.feature_on('trust_enforce'), 'on', public.feature_on('trust_enabled'), 'auto_suspend', public.feature_on('trust_auto_suspend'), 'can_edit', public.has_admin_role(array['admin_super']),
    'raw_days', public.trust_days('raw_days', 30), 'keep_months', public.trust_days('keep_months', 12),
    'rules', (select jsonb_agg(jsonb_build_object('key', key, 'name', name, 'explains', explains, 'severity', severity, 'score', score, 'threshold', threshold, 'minutes', minutes, 'action', action, 'feature', feature, 'enabled', enabled) order by position) from public.trust_rules),
    'safe', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'name', case kind when 'device' then left(value, 6) else value end, 'reason', reason, 'until', until, 'by', public.account_actor(by_user)) order by until) from public.trust_safe where until > now()), '[]'::jsonb),
    'last_run', (select value #>> '{}' from public.app_settings where key = 'trust.last_run'), 'events_today', (select count(*) from public.trust_events where day = (now() at time zone 'Africa/Lagos')::date));
end;
$$;

create function public.admin_save_trust_rule(p_key text, p_threshold integer, p_minutes integer, p_severity text, p_score integer, p_action text, p_enabled boolean, p_reason text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_old public.trust_rules;
begin
  if not public.has_admin_role(array['admin_super']) then raise exception 'super_admin_required' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  select * into v_old from public.trust_rules where key = p_key for update;
  if v_old.key is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  -- Only one address can be blocked, and only by the rule that counts one address. A network alone decides nothing.
  if p_action = 'block_ip' and p_key <> 'failed_sign_ins' or p_key = 'failed_sign_ins' and p_action not in ('flag', 'block_ip') or p_key in ('invite_network', 'signup_burst_network') and p_action <> 'flag'
     or p_action = 'suspend' and p_key <> 'ban_evasion' or p_action = 'restrict' and v_old.feature = '' or p_severity = 'critical' and p_key <> 'ban_evasion' then raise exception 'action_not_for_rule' using errcode = '22023'; end if;
  update public.trust_rules set threshold = p_threshold, minutes = p_minutes, severity = p_severity, score = p_score, action = p_action, enabled = p_enabled, updated_at = now(), updated_by = auth.uid() where key = p_key;
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'trust_rule_saved', 'trust_rules', null, jsonb_build_object('rule', p_key, 'reason', left(btrim(p_reason), 300),
    'old', jsonb_build_object('threshold', v_old.threshold, 'minutes', v_old.minutes, 'severity', v_old.severity, 'action', v_old.action, 'enabled', v_old.enabled), 'new', jsonb_build_object('threshold', p_threshold, 'minutes', p_minutes, 'severity', p_severity, 'action', p_action, 'enabled', p_enabled)));
  return public.admin_trust_settings();
end;
$$;

create function public.admin_save_trust_retention(p_raw_days integer, p_keep_months integer, p_reason text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super']) then raise exception 'super_admin_required' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  if p_raw_days not between 1 and 90 or p_keep_months not between 1 and 24 then raise exception 'days_invalid' using errcode = '22023'; end if;
  insert into public.app_settings (key, value) values ('trust.retention', jsonb_build_object('raw_days', p_raw_days, 'keep_months', p_keep_months)) on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'trust_retention_saved', 'app_settings', null, jsonb_build_object('raw_days', p_raw_days, 'keep_months', p_keep_months, 'reason', left(btrim(p_reason), 300)));
  return public.admin_trust_settings();
end;
$$;

create function public.admin_trust_unsafe(p_id uuid, p_reason text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.trust_staff(true);
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  delete from public.trust_safe where id = p_id;
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'trust_unsafe', 'trust_safe', p_id, jsonb_build_object('reason', left(btrim(p_reason), 300)));
  return public.admin_trust_settings();
end;
$$;

-- ── Cleaning up ──────────────────────────────────────────────────────────────

-- The address itself goes after 30 days; the salted hash and the network stay up to 12 months. In parts, so one night is never heavy.
create function public.trust_cleanup() returns integer language plpgsql security definer set search_path to 'public' as $$
declare n integer; v_all integer := 0;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'service_role_only' using errcode = '42501'; end if;
  update public.trust_events set ip = null where id in (select id from public.trust_events where ip is not null and at < now() - make_interval(days => public.trust_days('raw_days', 30)) order by at limit 20000);
  get diagnostics n = row_count; v_all := v_all + n;
  delete from public.trust_events where id in (select id from public.trust_events where last_at < now() - make_interval(months => public.trust_days('keep_months', 12)) order by last_at limit 20000);
  get diagnostics n = row_count; v_all := v_all + n;
  delete from public.trust_banks where at < now() - make_interval(months => public.trust_days('keep_months', 12));
  delete from public.trust_blocks where until < now();
  delete from public.trust_step_ups where since < now() - interval '7 days';
  delete from public.trust_safe where until < now() - interval '30 days';
  delete from public.trust_flags where status <> 'open' and decided_at < now() - make_interval(months => public.trust_days('keep_months', 12));
  return v_all;
end;
$$;
do $$
begin
  perform cron.schedule('askalert-trust-run', '*/10 * * * *', $job$select public.trust_run();$job$);
  perform cron.schedule('askalert-trust-cleanup', '40 2 * * *', $job$select public.trust_cleanup();$job$);
exception when others then
  raise notice 'cron is not available here';
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['trust_days(text, integer)', 'trust_net(inet)', 'trust_note(text, uuid, text, text, text, jsonb)', 'trust_note_own(text, uuid)', 'trust_note_row()', 'trust_bank_note(uuid, text)', 'trust_is_safe(text, text)', 'trust_linked(uuid)',
    'trust_strong(uuid, uuid)', 'trust_apply(uuid)', 'trust_flag(text, text, uuid[], jsonb, integer, text)', 'trust_check_person(uuid)', 'trust_run()', 'trust_held(uuid)', 'trust_waits(uuid, text)', 'trust_step_up_open(uuid)', 'trust_ip_blocked(text)',
    'trust_staff(boolean)', 'trust_mask_ip(inet)', 'trust_would(public.trust_flags)', 'trust_cleanup()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['admin_trust_center(text, text, text, integer)', 'admin_trust_flag(uuid)', 'admin_trust_decide(uuid, text, text, integer)', 'admin_trust_person(uuid)', 'admin_trust_settings()',
    'admin_save_trust_rule(text, integer, integer, text, integer, text, boolean, text)', 'admin_save_trust_retention(integer, integer, text)', 'admin_trust_unsafe(uuid, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end;
$$;
