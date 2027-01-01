-- 560: the security log, detectors, blocks and the security bell (H25 A to C).
-- Both switches are off: security_monitor_enabled collects and alerts (and lets staff blocks count); security_auto_block_enabled lets a detector block by itself.
-- Every detector starts as "alert only". A block never touches a payment, a payout or a booking: it stops sign-in, sign-up, password reset, a new request and a WhatsApp message.
-- IP addresses are personal data: events are kept 90 days, counting marks 2 days.
-- Down: supabase/rollbacks/20261211000560_security_monitoring.down.sql

insert into public.feature_switches (key, enabled, reason) values
  ('security_monitor_enabled', false, 'Built off (H25)'), ('security_auto_block_enabled', false, 'Built off (H25): detectors only alert')
on conflict (key) do nothing;

alter table public.staff_permissions drop constraint staff_permissions_permission_check;
alter table public.staff_permissions add constraint staff_permissions_permission_check check (permission in ('view_export_interest', 'security'));

create table public.security_rules (
  key text primary key, position integer not null, name text not null, explains text not null,
  severity text not null check (severity in ('low', 'medium', 'high', 'critical')),
  threshold integer not null check (threshold between 1 and 10000), minutes integer not null check (minutes between 1 and 1440),
  response text not null default 'alert' check (response in ('off', 'alert', 'block')),
  -- What an automatic block would stop. Empty: this detector can only alert.
  blocks text not null default '' check (blocks in ('', 'ip', 'device', 'user')),
  -- Counts different people, not tries.
  by_people boolean not null default false,
  updated_at timestamptz not null default now(), updated_by uuid
);
insert into public.security_rules (position, key, name, explains, severity, threshold, minutes, blocks, by_people) values
  (1, 'sign_in_account', 'Many failed sign-ins on one account', 'This many wrong tries on one email or number in the time.', 'medium', 8, 30, 'ip', false),
  (2, 'sign_in_ip', 'Many failed sign-ins from one address', 'This many wrong tries from one internet address in the time. Phone networks share addresses.', 'high', 30, 30, 'ip', false),
  (3, 'sign_in_device', 'Many failed sign-ins from one device', 'This many wrong tries from one browser in the time.', 'high', 20, 30, 'device', false),
  (4, 'sign_up_ip', 'Many new accounts from one address', 'This many people joined from one internet address in the time.', 'medium', 10, 60, 'ip', true),
  (5, 'sign_up_device', 'Many new accounts from one device', 'This many people joined from one browser in the time.', 'high', 3, 60, 'device', true),
  (6, 'code_flood', 'A flood of codes', 'This many WhatsApp or email codes were asked for by one person or address in the time.', 'medium', 15, 60, 'ip', false),
  (7, 'reset_flood', 'A flood of password resets', 'This many password resets were asked for from one address in the time.', 'medium', 10, 60, 'ip', false),
  (8, 'request_spike', 'Very many new requests', 'This many requests from one person in the time.', 'medium', 12, 60, 'user', false),
  (9, 'bad_webhook', 'Fake payment or WhatsApp calls', 'This many calls with a wrong signature from one address in the time. They are always refused.', 'high', 5, 10, 'ip', false),
  (10, 'admin_attempt', 'Someone who is not staff tried Admin', 'An account that is not staff signed in on the admin site. It is always refused.', 'high', 1, 60, 'ip', false),
  (11, 'staff_new_device', 'A staff sign-in from a new device', 'A member of staff signed in from a browser not seen before.', 'high', 1, 1, '', false),
  (12, 'staff_change', 'A staff role or permission changed', 'Somebody was made staff, or a staff role or permission changed.', 'high', 1, 1, '', false),
  (13, 'bulk_export', 'A bulk download', 'A member of staff downloaded a list.', 'medium', 1, 1, '', false),
  (14, 'mass_message', 'A message to many people', 'A member of staff sent an email or announcement to many people.', 'medium', 1, 1, '', false),
  (15, 'key_setting', 'A legal, payment or feature switch changed', 'A setting that changes how money, legal words or features work.', 'medium', 1, 1, '', false),
  (16, 'error_spike', 'A server function keeps failing', 'This many failures of one function or queue in the time.', 'high', 20, 15, '', false),
  (17, 'trust_high', 'A serious flag in the Trust center', 'The Trust center ranked something High or Critical.', 'high', 1, 1, '', false);

create table public.security_marks (
  id bigint generated always as identity primary key, rule text not null references public.security_rules (key) on delete cascade,
  key text not null, who text not null default '', at timestamptz not null default now()
);
create index security_marks_idx on public.security_marks (rule, key, at desc);
create index security_marks_at_idx on public.security_marks (at);

create table public.security_events (
  id bigint generated always as identity primary key, at timestamptz not null default now(), last_at timestamptz not null default now(), times integer not null default 1,
  kind text not null references public.security_rules (key), severity text not null check (severity in ('low', 'medium', 'high', 'critical')),
  group_key text not null default '', user_id uuid references auth.users (id) on delete set null, staff boolean not null default false,
  ip inet, device_hash text not null default '', details jsonb not null default '{}',
  status text not null default 'open' check (status in ('open', 'acknowledged', 'resolved')),
  decided_at timestamptz, decided_by uuid, note text not null default ''
);
create index security_events_list_idx on public.security_events (status, last_at desc);
create index security_events_group_idx on public.security_events (kind, group_key, last_at desc);
create index security_events_at_idx on public.security_events (last_at);

create table public.security_blocklist (
  id uuid primary key default gen_random_uuid(), type text not null check (type in ('ip', 'device', 'user', 'phone')), value text not null,
  reason text not null, source text not null check (source in ('auto', 'manual')), rule text references public.security_rules (key) on delete set null,
  created_by uuid, created_at timestamptz not null default now(), expires_at timestamptz,
  lifted_at timestamptz, lifted_by uuid, lift_reason text not null default '', told_at timestamptz
);
create unique index security_blocklist_once on public.security_blocklist (type, value, source) where lifted_at is null;
create index security_blocklist_value_idx on public.security_blocklist (type, value);

create table public.security_allowlist (
  id uuid primary key default gen_random_uuid(), type text not null check (type in ('ip', 'device')), value text not null, label text not null,
  created_by uuid, created_at timestamptz not null default now(), unique (type, value)
);
create table public.security_seen_by (user_id uuid primary key references auth.users (id) on delete cascade, seen_at timestamptz not null default now());

do $$
declare t text;
begin
  foreach t in array array['security_rules', 'security_marks', 'security_events', 'security_blocklist', 'security_allowlist', 'security_seen_by'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('create policy %I on public.%I for all to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end;
$$;
-- Nobody reads these tables directly: staff with the security permission go through the functions below.

-- ── Small helpers ────────────────────────────────────────────────────────────

-- One address for IPv4, the /64 for IPv6: one home or phone has a whole /64 and changes inside it.
create function public.security_ip_key(p_ip text) returns text language plpgsql immutable set search_path to 'public' as $$
declare v inet;
begin
  begin v := nullif(btrim(coalesce(p_ip, '')), '')::inet; exception when others then return ''; end;
  if v is null then return ''; end if;
  return case when family(v) = 4 then host(v) else host(network(set_masklen(v, 64))) || '/64' end;
end;
$$;

-- The address of this API call. Cloudflare sets the first header itself, so a caller cannot choose it.
create function public.security_ip() returns text language plpgsql stable set search_path to 'public' as $$
declare h jsonb;
begin
  h := nullif(current_setting('request.headers', true), '')::jsonb;
  return left(btrim(coalesce(h ->> 'cf-connecting-ip', split_part(h ->> 'x-forwarded-for', ',', 1), '')), 64);
exception when others then return '';
end;
$$;

create function public.security_is_staff(p_user uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.user_roles where user_id = p_user and role like 'admin\_%' and status = 'active');
$$;
create function public.security_only_super(p_user uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.user_roles where user_id = p_user and role = 'admin_super' and status = 'active')
     and not exists (select 1 from public.user_roles r where r.user_id <> p_user and r.role = 'admin_super' and r.status = 'active'
                        and not exists (select 1 from public.account_freezes z where z.user_id = r.user_id)
                        and not exists (select 1 from public.security_blocklist b where b.type = 'user' and b.value = r.user_id::text and b.source = 'manual' and b.lifted_at is null and (b.expires_at is null or b.expires_at > now())));
$$;

-- p_manual: only blocks that a person made (staff are never stopped by an automatic one).
create function public.security_is_blocked(p_ip text, p_device text, p_user uuid, p_phone text, p_manual boolean default false) returns boolean
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ip text := public.security_ip_key(p_ip); v_device text := coalesce(p_device, '');
begin
  if not exists (select 1 from public.security_blocklist where lifted_at is null) or not public.feature_on('security_monitor_enabled') then return false; end if;
  return exists (
    select 1 from public.security_blocklist b
     where b.lifted_at is null and (b.expires_at is null or b.expires_at > now())
       and (b.type = 'ip' and v_ip <> '' and b.value = v_ip or b.type = 'device' and v_device <> '' and b.value = v_device
         or b.type = 'user' and b.value = p_user::text or b.type = 'phone' and b.value = p_phone)
       and (b.source = 'manual' or not p_manual and public.feature_on('security_auto_block_enabled')
            and not exists (select 1 from public.security_allowlist a where a.type = 'ip' and a.value = v_ip or a.type = 'device' and a.value = v_device)));
end;
$$;

-- For the server functions: the same answer, by what they know.
create function public.security_blocked(p_ip text, p_device text default null, p_user uuid default null, p_phone text default null) returns boolean
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service_role_only' using errcode = '42501'; end if;
  if p_user is not null and public.security_is_staff(p_user) then
    return not public.security_only_super(p_user) and public.security_is_blocked(p_ip, p_device, p_user, p_phone, true);
  end if;
  return public.security_is_blocked(p_ip, p_device, p_user, p_phone);
end;
$$;

-- Admin: a blocked member of staff gets nothing from the API. Never the last super admin, never by an automatic block.
create function public.security_staff_stopped() returns boolean language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not exists (select 1 from public.security_blocklist where lifted_at is null and source = 'manual') then return false; end if;
  return public.security_is_staff(auth.uid()) and not public.security_only_super(auth.uid()) and public.security_is_blocked(public.security_ip(), null, auth.uid(), null, true);
end;
$$;

-- ── Seeing and raising ───────────────────────────────────────────────────────

create function public.security_block_auto(p_rule text, p_user uuid, p_ip text, p_device text) returns void language plpgsql security definer set search_path to 'public' as $$
declare r public.security_rules; v_value text; v_before integer; v_minutes integer; v_id uuid;
begin
  select * into r from public.security_rules where key = p_rule;
  if r.response <> 'block' or r.blocks = '' or not public.feature_on('security_auto_block_enabled') or public.security_is_staff(p_user) then return; end if;
  v_value := case r.blocks when 'ip' then public.security_ip_key(p_ip) when 'device' then coalesce(p_device, '') else coalesce(p_user::text, '') end;
  if v_value = '' or exists (select 1 from public.security_allowlist where type = 'ip' and value = public.security_ip_key(p_ip) or type = 'device' and value = coalesce(p_device, '')) then return; end if;
  update public.security_blocklist set lifted_at = expires_at, lift_reason = 'Ended by itself' where type = r.blocks and value = v_value and source = 'auto' and lifted_at is null and expires_at <= now();
  if exists (select 1 from public.security_blocklist where type = r.blocks and value = v_value and lifted_at is null) then return; end if;
  -- 15 minutes, 1 hour, 6 hours, then 24 hours each time within 30 days.
  select count(*) into v_before from public.security_blocklist where type = r.blocks and value = v_value and source = 'auto' and created_at > now() - interval '30 days';
  v_minutes := (array[15, 60, 360, 1440])[least(v_before, 3) + 1];
  insert into public.security_blocklist (type, value, reason, source, rule, expires_at) values (r.blocks, v_value, r.name, 'auto', r.key, now() + make_interval(mins => v_minutes)) on conflict do nothing returning id into v_id;
  if v_id is not null then
    insert into public.audit_log (actor, action, table_name, record_id, payload) values ('system', 'security_block_added', 'security_blocklist', v_id, jsonb_build_object('type', r.blocks, 'source', 'auto', 'minutes', v_minutes, 'reason', r.name));
  end if;
end;
$$;

-- One event for the same thing within the hour, with how many times.
create function public.security_raise(p_rule text, p_key text, p_user uuid, p_ip text, p_device text, p_details jsonb, p_severity text default null) returns bigint
language plpgsql security definer set search_path to 'public' as $$
declare r public.security_rules; v_id bigint; v_ip inet; v_severity text;
begin
  select * into r from public.security_rules where key = p_rule;
  if r.key is null or r.response = 'off' or not public.feature_on('security_monitor_enabled') then return null; end if;
  begin v_ip := nullif(btrim(coalesce(p_ip, '')), '')::inet; exception when others then v_ip := null; end;
  v_severity := coalesce(p_severity, r.severity);
  perform pg_advisory_xact_lock(hashtext('security:' || p_rule || ':' || coalesce(p_key, '')));
  if r.threshold > 1 or r.minutes > 1 then
    update public.security_events set times = times + 1, last_at = now(), details = coalesce(p_details, '{}'), ip = coalesce(v_ip, ip)
     where id = (select id from public.security_events where kind = p_rule and group_key = coalesce(p_key, '') and status <> 'resolved' and last_at > now() - make_interval(mins => greatest(r.minutes, 60)) order by last_at desc limit 1)
    returning id into v_id;
  end if;
  if v_id is null then
    insert into public.security_events (kind, severity, group_key, user_id, staff, ip, device_hash, details)
    values (p_rule, v_severity, left(coalesce(p_key, ''), 200), (select id from auth.users where id = p_user), coalesce(public.security_is_staff(p_user), false), v_ip, left(coalesce(p_device, ''), 64), coalesce(p_details, '{}')) returning id into v_id;
  end if;
  perform public.security_block_auto(p_rule, p_user, p_ip, p_device);
  return v_id;
end;
$$;

-- One try. The event comes when there are enough of them in the time.
create function public.security_mark(p_rule text, p_key text, p_who text, p_user uuid, p_ip text, p_device text, p_details jsonb default '{}') returns void
language plpgsql security definer set search_path to 'public' as $$
declare r public.security_rules; n integer;
begin
  if coalesce(p_key, '') = '' or not public.feature_on('security_monitor_enabled') then return; end if;
  select * into r from public.security_rules where key = p_rule;
  if r.key is null or r.response = 'off' then return; end if;
  select count(*) into n from (select 1 from public.security_marks where rule = p_rule and key = p_key and at > now() - make_interval(mins => r.minutes) limit 2000) x;
  -- A flood is not written down without end.
  if n < 2000 then insert into public.security_marks (rule, key, who) values (p_rule, left(p_key, 200), left(coalesce(p_who, ''), 80)); n := n + 1; end if;
  if r.by_people then select count(distinct who) into n from public.security_marks where rule = p_rule and key = p_key and at > now() - make_interval(mins => r.minutes); end if;
  if n >= r.threshold then
    perform public.security_raise(p_rule, p_key, p_user, p_ip, p_device, coalesce(p_details, '{}') || jsonb_build_object('count', n, 'minutes', r.minutes));
  end if;
end;
$$;

-- What the server functions report. Keys are hashes or addresses they made; no email, number or name is taken.
create function public.security_note(p_kind text, p_ip text default '', p_device text default '', p_key text default '', p_user uuid default null, p_details jsonb default '{}') returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ip text := public.security_ip_key(p_ip);
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service_role_only' using errcode = '42501'; end if;
  if not public.feature_on('security_monitor_enabled') then return; end if;
  if p_kind = 'failed_sign_in' then
    perform public.security_mark('sign_in_account', left(p_key, 64), '', p_user, p_ip, p_device);
    perform public.security_mark('sign_in_ip', v_ip, '', p_user, p_ip, p_device);
    perform public.security_mark('sign_in_device', p_device, '', p_user, p_ip, p_device);
  elsif p_kind = 'reset' then perform public.security_mark('reset_flood', v_ip, '', p_user, p_ip, p_device);
  elsif p_kind = 'code' then perform public.security_mark('code_flood', v_ip, '', p_user, p_ip, p_device);
  elsif p_kind = 'sign_up_device' then
    -- The page says so once a day: only an account made in the last hour counts.
    if exists (select 1 from auth.users where id = p_user and created_at > now() - interval '1 hour') then perform public.security_mark('sign_up_device', p_device, p_user::text, p_user, p_ip, p_device); end if;
  elsif p_kind = 'bad_webhook' then perform public.security_mark('bad_webhook', v_ip, '', null, p_ip, '', jsonb_build_object('from', case when p_details ->> 'from' in ('whatsapp', 'flutterwave', 'paystack', 'ingest') then p_details ->> 'from' else 'other' end));
  elsif p_kind = 'error' then perform public.security_mark('error_spike', left(regexp_replace(p_key, '[^a-z0-9_-]', '', 'gi'), 60), '', null, '', '', jsonb_build_object('where', left(regexp_replace(p_key, '[^a-z0-9_-]', '', 'gi'), 60)));
  elsif p_kind = 'staff_device' then
    if public.security_is_staff(p_user) then perform public.security_raise('staff_new_device', p_user::text, p_user, p_ip, p_device, jsonb_build_object('device', left(p_details ->> 'device', 80))); end if;
  else raise exception 'kind_unknown' using errcode = '22023';
  end if;
end;
$$;

-- The admin sign-in page calls this when the person who signed in is not staff. They were refused already.
create function public.security_admin_refused() returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or public.security_is_staff(auth.uid()) then return; end if;
  perform public.security_raise('admin_attempt', auth.uid()::text, auth.uid(), public.security_ip(), '', '{}');
end;
$$;

-- What the database sees by itself. Nothing here may stop the thing it watches.
create function public.security_watch() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare j jsonb := to_jsonb(coalesce(new, old)); v_user uuid; v_rule text;
begin
  if not public.feature_on('security_monitor_enabled') then return null; end if;
  if tg_table_name = 'phone_verification_codes' then
    v_user := (j ->> 'user_id')::uuid;
    perform public.security_mark('code_flood', coalesce(nullif(public.security_ip_key(public.security_ip()), ''), v_user::text), '', v_user, public.security_ip(), '');
  elsif tg_table_name = 'login_codes' then
    v_user := (j ->> 'user_id')::uuid;
    perform public.security_mark('code_flood', v_user::text, '', v_user, '', '');
  elsif tg_table_name = 'requests' then
    v_user := (j ->> 'buyer_user_id')::uuid;
    if v_user is not null then perform public.security_mark('request_spike', v_user::text, '', v_user, '', ''); end if;
  elsif tg_table_name in ('user_roles', 'staff_permissions') then
    if tg_table_name = 'user_roles' and (coalesce(j ->> 'role', '') not like 'admin\_%' or tg_op = 'UPDATE' and to_jsonb(old) ->> 'role' = j ->> 'role' and to_jsonb(old) ->> 'status' = j ->> 'status') then return null; end if;
    perform public.security_raise('staff_change', j ->> 'user_id', (j ->> 'user_id')::uuid, public.security_ip(), '',
      jsonb_strip_nulls(jsonb_build_object('change', lower(tg_op), 'role', replace(j ->> 'role', 'admin_', ''), 'permission', j ->> 'permission', 'status', j ->> 'status')),
      case when j ->> 'role' = 'admin_super' and tg_op <> 'DELETE' and j ->> 'status' = 'active' then 'critical' end);
  elsif tg_table_name = 'trust_flags' then
    if j ->> 'severity' in ('high', 'critical') then perform public.security_raise('trust_high', j ->> 'id', null, '', '', jsonb_build_object('flag', j ->> 'id', 'rule', (select name from public.trust_rules where key = j ->> 'rule')), j ->> 'severity'); end if;
  elsif tg_table_name = 'audit_log' then
    v_rule := case when j ->> 'action' ~ '_(exported|downloaded)$' then 'bulk_export'
                   when j ->> 'action' in ('mail_sent', 'announcement_send') then 'mass_message'
                   when j ->> 'action' in ('feature_switch_changed', 'service_switch_changed', 'payment_provider_settings', 'legal_signoff_recorded', 'refund_send_settings_changed', 'payout_approval_settings_changed', 'payout_method_changed', 'rate_settings_updated', 'payment_figures_changed') then 'key_setting' end;
    if v_rule is not null then
      select u.id into v_user from auth.users u where u.id::text = j ->> 'actor' or lower(u.email) = lower(j ->> 'actor') limit 1;
      perform public.security_raise(v_rule, j ->> 'id', v_user, public.security_ip(), '', jsonb_strip_nulls(jsonb_build_object('action', j ->> 'action', 'key', left(j -> 'payload' ->> 'key', 80), 'enabled', j -> 'payload' -> 'enabled')));
    end if;
  end if;
  return null;
exception when others then
  raise warning 'security_watch %', sqlstate;
  return null;
end;
$$;
create trigger security_watch after insert on public.phone_verification_codes for each row execute function public.security_watch();
create trigger security_watch after insert on public.login_codes for each row execute function public.security_watch();
create trigger security_watch after insert on public.requests for each row execute function public.security_watch();
create trigger security_watch after insert or update or delete on public.user_roles for each row execute function public.security_watch();
create trigger security_watch after insert or delete on public.staff_permissions for each row execute function public.security_watch();
create trigger security_watch after insert on public.trust_flags for each row execute function public.security_watch();
create trigger security_watch after insert on public.audit_log for each row execute function public.security_watch();

-- ── Where a block counts ─────────────────────────────────────────────────────

-- Supabase, Authentication, Hooks, "Before user created". It can never stop a sign-up by failing.
create function public.hook_before_user_created(event jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_ip text := event -> 'metadata' ->> 'ip_address';
begin
  if public.security_is_blocked(v_ip, null, null, null) then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'We cannot make a new account right now. If this looks wrong, write to us on askalert.com/contact/.'));
  end if;
  perform public.security_mark('sign_up_ip', public.security_ip_key(v_ip), coalesce(event -> 'user' ->> 'id', gen_random_uuid()::text), null, v_ip, '');
  return '{}'::jsonb;
exception when others then
  raise warning 'hook_before_user_created %', sqlstate;
  return '{}'::jsonb;
end;
$$;

select public.migration_patch('560', 'public.request_second_step()', array[
  $o$  if not public.second_step_ok() then$o$,
  $n$  if public.security_staff_stopped() then
    raise sqlstate 'PT403' using message = 'account_blocked';
  end if;
  if not public.second_step_ok() then$n$]);

select public.migration_patch('560', 'public.request_create(text,uuid,uuid,uuid,jsonb,text)', array[
  $o$    raise exception 'channel_invalid' using errcode = '22023';
  end if;
$o$,
  $n$    raise exception 'channel_invalid' using errcode = '22023';
  end if;
  if p_channel in ('app', 'web') and not public.security_is_staff(p_buyer_user_id) and public.security_is_blocked(public.security_ip(), null, p_buyer_user_id, null) then
    raise exception 'blocked_for_now' using errcode = '42501';
  end if;
$n$]);

-- The sender hears it once. The message is not passed on.
select public.migration_patch('560', 'public.account_whatsapp_check(uuid)', array[
  $o$  if not public.feature_on('account_enforcement') then return null; end if;$o$,
  $n$  if exists (select 1 from public.security_blocklist where lifted_at is null) then
    declare w public.whatsapp_identities; v_new boolean := false;
    begin
      select * into w from public.whatsapp_identities where id = p_identity;
      if not public.security_is_staff(w.user_id) and public.security_is_blocked(null, null, w.user_id, w.phone_e164) then
        update public.security_blocklist set told_at = now() where lifted_at is null and told_at is null and (type = 'phone' and value = w.phone_e164 or type = 'user' and value = w.user_id::text);
        v_new := found;
        return jsonb_strip_nulls(jsonb_build_object('state', 'suspended', 'notice', case when v_new then 'We cannot take messages from this number right now. If this looks wrong, write to us on https://www.askalert.com/contact/.' end));
      end if;
    end;
  end if;
  if not public.feature_on('account_enforcement') then return null; end if;$n$]);

select public.migration_patch('560', 'public.ops_alert(text,text)', array[
  $o$  perform public.ops_alert_note(p_queue, p_code);$o$,
  $n$  perform public.ops_alert_note(p_queue, p_code);
  perform public.security_mark('error_spike', left(p_queue, 60), '', null, '', '', jsonb_build_object('where', left(p_queue, 60)));$n$]);

-- ── For staff ────────────────────────────────────────────────────────────────

create function public.security_staff(p_super boolean default false) returns void language plpgsql stable security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or not (case when p_super then public.has_admin_role(array['admin_super']) else public.staff_has_permission('security') end) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
end;
$$;
create function public.security_audit(p_action text, p_table text, p_record uuid, p_payload jsonb) returns void language sql security definer set search_path to 'public' as $$
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (coalesce(auth.uid()::text, 'system'), p_action, p_table, p_record, p_payload);
$$;
create function public.security_event_json(e public.security_events) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('id', e.id, 'at', e.at, 'last_at', e.last_at, 'times', e.times, 'kind', e.kind, 'title', r.name, 'severity', e.severity, 'user_id', e.user_id,
    'name', case when e.user_id is null then null else public.admin_person_name(e.user_id) end, 'staff', e.staff, 'ip', case when e.ip is null then null else host(e.ip) end, 'device', left(e.device_hash, 8),
    'details', e.details, 'status', e.status, 'decided_at', e.decided_at, 'decided_by', case when e.decided_by is null then null else public.admin_person_name(e.decided_by) end, 'note', e.note)
    from public.security_rules r where r.key = e.kind;
$$;

-- The bell asks this every poll, also for staff who may not see it: they get "no", not an error.
create function public.admin_security_bell() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_seen timestamptz;
begin
  if auth.uid() is null or not public.staff_has_permission('security') then return jsonb_build_object('allowed', false); end if;
  select seen_at into v_seen from public.security_seen_by where user_id = auth.uid();
  return jsonb_build_object('allowed', true, 'on', public.feature_on('security_monitor_enabled'),
    'unread', (select count(*) from public.security_events where status = 'open' and last_at > coalesce(v_seen, '-infinity')),
    'critical', (select count(*) from public.security_events where status = 'open' and severity = 'critical'),
    'items', coalesce((select jsonb_agg(public.security_event_json(e) order by e.last_at desc) from (select * from public.security_events where status <> 'resolved' order by last_at desc limit 12) e), '[]'::jsonb));
end;
$$;
create function public.admin_security_seen() returns void language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.security_staff();
  insert into public.security_seen_by (user_id) values (auth.uid()) on conflict (user_id) do update set seen_at = now();
end;
$$;

create function public.admin_security_events(p_status text default null, p_severity text default null, p_kind text default null, p_page integer default 1) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_page integer := greatest(coalesce(p_page, 1), 1);
begin
  perform public.security_staff();
  return jsonb_build_object('on', public.feature_on('security_monitor_enabled'), 'auto_on', public.feature_on('security_auto_block_enabled'), 'is_super', public.has_admin_role(array['admin_super']), 'keep_days', public.usage_setting('security_keep_days', 90),
    'counts', (select jsonb_build_object('critical', count(*) filter (where severity = 'critical'), 'high', count(*) filter (where severity = 'high'), 'medium', count(*) filter (where severity = 'medium'), 'low', count(*) filter (where severity = 'low')) from public.security_events where status = 'open'),
    'kinds', (select jsonb_agg(jsonb_build_object('key', key, 'name', name) order by position) from public.security_rules),
    'total', (select count(*) from public.security_events where (p_status is null or status = p_status) and (p_severity is null or severity = p_severity) and (p_kind is null or kind = p_kind)),
    'rows', coalesce((select jsonb_agg(public.security_event_json(e) order by e.last_at desc, e.id desc) from (select * from public.security_events where (p_status is null or status = p_status) and (p_severity is null or severity = p_severity) and (p_kind is null or kind = p_kind)
              order by last_at desc, id desc limit 30 offset (v_page - 1) * 30) e), '[]'::jsonb));
end;
$$;

create function public.admin_security_decide(p_ids bigint[], p_status text, p_note text default '') returns integer language plpgsql security definer set search_path to 'public' as $$
declare n integer;
begin
  perform public.security_staff();
  if p_status not in ('acknowledged', 'resolved') or cardinality(coalesce(p_ids, '{}')) not between 1 and 100 then raise exception 'decision_invalid' using errcode = '22023'; end if;
  update public.security_events set status = p_status, decided_at = now(), decided_by = auth.uid(), note = left(btrim(coalesce(p_note, '')), 300) where id = any (p_ids) and status <> 'resolved' and status <> p_status;
  get diagnostics n = row_count;
  if n > 0 then perform public.security_audit('security_event_' || p_status, 'security_events', null, jsonb_build_object('events', to_jsonb(p_ids), 'note', left(btrim(coalesce(p_note, '')), 300))); end if;
  return n;
end;
$$;

create function public.admin_security_setup() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.security_staff();
  return jsonb_build_object('on', public.feature_on('security_monitor_enabled'), 'auto_on', public.feature_on('security_auto_block_enabled'), 'is_super', public.has_admin_role(array['admin_super']),
    'my_ip', public.security_ip_key(public.security_ip()),
    'rules', (select jsonb_agg(jsonb_build_object('key', key, 'name', name, 'explains', explains, 'severity', severity, 'threshold', threshold, 'minutes', minutes, 'response', response, 'blocks', blocks) order by position) from public.security_rules),
    'blocks', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'type', b.type, 'value', case b.type when 'phone' then '•••• ' || right(b.value, 4) when 'device' then left(b.value, 8) else b.value end, 'name', case when b.type = 'user' then public.admin_person_name(b.value::uuid) end,
        'reason', b.reason, 'source', b.source, 'by', case when b.created_by is null then null else public.admin_person_name(b.created_by) end, 'created_at', b.created_at, 'expires_at', b.expires_at,
        'live', b.lifted_at is null and (b.expires_at is null or b.expires_at > now()), 'lift_reason', b.lift_reason) order by (b.lifted_at is null and (b.expires_at is null or b.expires_at > now())) desc, b.created_at desc)
      from (select * from public.security_blocklist order by (lifted_at is null) desc, created_at desc limit 200) b), '[]'::jsonb),
    'allow', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'type', type, 'value', case type when 'device' then left(value, 8) else value end, 'label', label, 'created_at', created_at) order by created_at desc) from public.security_allowlist), '[]'::jsonb),
    'people', case when public.has_admin_role(array['admin_super']) then coalesce((select jsonb_agg(jsonb_build_object('user_id', s.user_id, 'name', public.admin_person_name(s.user_id), 'role', s.role,
        'on', exists (select 1 from public.staff_permissions p where p.user_id = s.user_id and p.permission = 'security')) order by public.admin_person_name(s.user_id), s.user_id)
      from (select distinct on (r.user_id) r.user_id, r.role from public.user_roles r where r.status = 'active' and r.role in ('admin_operations', 'admin_finance', 'admin_support', 'admin_readonly')
               and not exists (select 1 from public.user_roles b where b.user_id = r.user_id and b.role = 'admin_super' and b.status = 'active') order by r.user_id, r.role) s), '[]'::jsonb) else '[]'::jsonb end);
end;
$$;

create function public.security_reason(p_reason text) returns text language plpgsql immutable set search_path to 'public' as $$
begin
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;
  return left(btrim(p_reason), 200);
end;
$$;

create function public.admin_security_rule(p_key text, p_threshold integer, p_minutes integer, p_response text, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $$
declare r public.security_rules;
begin
  perform public.security_staff(true);
  select * into r from public.security_rules where key = p_key for update;
  if r.key is null or p_response not in ('off', 'alert', 'block') or p_threshold not between 1 and 10000 or p_minutes not between 1 and 1440 then raise exception 'rule_invalid' using errcode = '22023'; end if;
  if p_response = 'block' and r.blocks = '' then raise exception 'alert_only' using errcode = '22023'; end if;
  update public.security_rules set threshold = p_threshold, minutes = p_minutes, response = p_response, updated_at = now(), updated_by = auth.uid() where key = p_key;
  perform public.security_audit('security_rule_changed', 'security_rules', null, jsonb_build_object('rule', r.name, 'reason', public.security_reason(p_reason),
    'before', jsonb_build_object('threshold', r.threshold, 'minutes', r.minutes, 'response', r.response), 'after', jsonb_build_object('threshold', p_threshold, 'minutes', p_minutes, 'response', p_response)));
end;
$$;

-- p_event: take the address, device or person from an event. p_minutes null: for good, and only by a super admin.
create function public.admin_security_block(p_type text, p_value text, p_minutes integer, p_reason text, p_event bigint default null) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v text := btrim(coalesce(p_value, '')); v_id uuid; e public.security_events; v_reason text := public.security_reason(p_reason);
begin
  perform public.security_staff();
  if p_minutes is null then perform public.security_staff(true); elsif p_minutes not between 15 and 43200 then raise exception 'time_invalid' using errcode = '22023'; end if;
  if p_event is not null then
    select * into e from public.security_events where id = p_event;
    v := coalesce(case p_type when 'ip' then host(e.ip) when 'device' then e.device_hash when 'user' then e.user_id::text end, '');
  end if;
  v := coalesce(case p_type when 'ip' then public.security_ip_key(v) when 'phone' then public.normalize_phone_e164(v) when 'user' then (select id::text from auth.users where id::text = v) when 'device' then v end, '');
  if v = '' then raise exception 'value_invalid' using errcode = '22023'; end if;
  if p_type = 'ip' and v = public.security_ip_key(public.security_ip()) or p_type = 'user' and v = auth.uid()::text then raise exception 'not_yourself' using errcode = '22023'; end if;
  if p_type = 'user' and (public.security_only_super(v::uuid) or public.security_is_staff(v::uuid) and not public.has_admin_role(array['admin_super'])) then raise exception 'staff_protected' using errcode = '22023'; end if;
  if exists (select 1 from public.security_allowlist where type = p_type and value = v) then raise exception 'on_allowlist' using errcode = '22023'; end if;
  update public.security_blocklist set lifted_at = now(), lifted_by = auth.uid(), lift_reason = 'Replaced by a new one' where type = p_type and value = v and lifted_at is null;
  insert into public.security_blocklist (type, value, reason, source, created_by, expires_at) values (p_type, v, v_reason, 'manual', auth.uid(), now() + make_interval(mins => p_minutes)) returning id into v_id;
  perform public.security_audit('security_block_added', 'security_blocklist', v_id, jsonb_build_object('type', p_type, 'source', 'manual', 'minutes', p_minutes, 'reason', v_reason));
  return v_id;
end;
$$;

create function public.admin_security_unblock(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_reason text := public.security_reason(p_reason); b public.security_blocklist;
begin
  perform public.security_staff();
  select * into b from public.security_blocklist where id = p_id and lifted_at is null for update;
  if b.id is null then raise exception 'block_unknown' using errcode = '22023'; end if;
  -- One for good was made by a super admin, so only a super admin ends it.
  if b.expires_at is null then perform public.security_staff(true); end if;
  update public.security_blocklist set lifted_at = now(), lifted_by = auth.uid(), lift_reason = v_reason where id = p_id;
  perform public.security_audit('security_block_removed', 'security_blocklist', p_id, jsonb_build_object('type', b.type, 'source', b.source, 'reason', v_reason));
end;
$$;

-- The emergency button: no detector blocks any more, and what they blocked is open again.
create function public.admin_security_stop_auto(p_reason text) returns integer language plpgsql security definer set search_path to 'public' as $$
declare n integer; v_reason text := public.security_reason(p_reason);
begin
  perform public.security_staff();
  update public.feature_switches set enabled = false, reason = v_reason, updated_by = auth.uid(), updated_at = timezone('utc', now()) where key = 'security_auto_block_enabled';
  update public.security_blocklist set lifted_at = now(), lifted_by = auth.uid(), lift_reason = v_reason where source = 'auto' and lifted_at is null;
  get diagnostics n = row_count;
  perform public.security_audit('security_auto_stopped', 'feature_switches', null, jsonb_build_object('opened', n, 'reason', v_reason));
  return n;
end;
$$;

create function public.admin_security_allow(p_type text, p_value text, p_label text, p_event bigint default null) returns void language plpgsql security definer set search_path to 'public' as $$
declare v text := btrim(coalesce(p_value, '')); v_id uuid; v_label text := left(btrim(coalesce(p_label, '')), 80);
begin
  perform public.security_staff(true);
  if p_event is not null then select case p_type when 'ip' then host(ip) else device_hash end into v from public.security_events where id = p_event; end if;
  if p_type = 'ip' then v := public.security_ip_key(v); end if;
  if p_type not in ('ip', 'device') or coalesce(v, '') = '' or length(v_label) < 2 then raise exception 'value_invalid' using errcode = '22023'; end if;
  insert into public.security_allowlist (type, value, label, created_by) values (p_type, v, v_label, auth.uid()) on conflict (type, value) do update set label = excluded.label returning id into v_id;
  update public.security_blocklist set lifted_at = now(), lifted_by = auth.uid(), lift_reason = 'Put on the staff list' where type = p_type and value = v and source = 'auto' and lifted_at is null;
  perform public.security_audit('security_allow_added', 'security_allowlist', v_id, jsonb_build_object('type', p_type, 'label', v_label));
end;
$$;
create function public.admin_security_disallow(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare v public.security_allowlist;
begin
  perform public.security_staff(true);
  delete from public.security_allowlist where id = p_id returning * into v;
  if v.id is not null then perform public.security_audit('security_allow_removed', 'security_allowlist', p_id, jsonb_build_object('type', v.type, 'label', v.label)); end if;
end;
$$;

create function public.admin_set_security_access(p_user uuid, p_on boolean, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_reason text := public.security_reason(p_reason);
begin
  perform public.security_staff(true);
  if coalesce(p_on, false) then
    if not exists (select 1 from public.user_roles where user_id = p_user and status = 'active' and role in ('admin_operations', 'admin_finance', 'admin_support', 'admin_readonly')) then raise exception 'not_staff' using errcode = '22023'; end if;
    insert into public.staff_permissions (user_id, permission, given_by) values (p_user, 'security', auth.uid()) on conflict do nothing;
  else
    delete from public.staff_permissions where user_id = p_user and permission = 'security';
  end if;
  perform public.security_audit('staff_permission_changed', 'staff_permissions', p_user, jsonb_build_object('permission', 'security', 'on', coalesce(p_on, false), 'reason', v_reason));
end;
$$;

create function public.security_cleanup() returns integer language plpgsql security definer set search_path to 'public' as $$
declare n integer;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'service_role_only' using errcode = '42501'; end if;
  delete from public.security_marks where at < now() - interval '2 days';
  delete from public.security_blocklist where coalesce(lifted_at, expires_at) < now() - make_interval(days => public.usage_setting('security_keep_days', 90));
  delete from public.security_events where last_at < now() - make_interval(days => public.usage_setting('security_keep_days', 90));
  get diagnostics n = row_count;
  return n;
end;
$$;
do $$
begin
  perform cron.schedule('askalert-security-cleanup', '55 2 * * *', $job$select public.security_cleanup();$job$);
exception when others then raise notice 'cron is not available here';
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['security_ip_key(text)', 'security_ip()', 'security_is_staff(uuid)', 'security_only_super(uuid)', 'security_is_blocked(text, text, uuid, text, boolean)', 'security_blocked(text, text, uuid, text)', 'security_staff_stopped()',
    'security_block_auto(text, uuid, text, text)', 'security_raise(text, text, uuid, text, text, jsonb, text)', 'security_mark(text, text, text, uuid, text, text, jsonb)', 'security_note(text, text, text, text, uuid, jsonb)', 'security_watch()',
    'hook_before_user_created(jsonb)', 'security_staff(boolean)', 'security_audit(text, text, uuid, jsonb)', 'security_event_json(public.security_events)', 'security_reason(text)', 'security_cleanup()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['security_admin_refused()', 'admin_security_bell()', 'admin_security_seen()', 'admin_security_events(text, text, text, integer)', 'admin_security_decide(bigint[], text, text)', 'admin_security_setup()',
    'admin_security_rule(text, integer, integer, text, text)', 'admin_security_block(text, text, integer, text, bigint)', 'admin_security_unblock(uuid, text)', 'admin_security_stop_auto(text)', 'admin_security_allow(text, text, text, bigint)',
    'admin_security_disallow(uuid)', 'admin_set_security_access(uuid, boolean, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema public to supabase_auth_admin;
    grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
  end if;
end;
$$;

notify pgrst, 'reload schema';
