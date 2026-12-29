-- Joining Ivy Club with a one-time code sent on WhatsApp, a side at a time, behind club_whatsapp_join (on; the club itself stays under
-- club_enabled). The code is stored hashed. The number is verified and linked by the functions every other link uses.
-- Down: supabase/rollbacks/20261211000430_club_join_codes.down.sql

insert into public.feature_switches (key, enabled) values ('club_whatsapp_join', true) on conflict (key) do nothing;
insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label) values
  ('club_code_minutes', 15, 5, 60, 'club', 'minutes', 'A WhatsApp join code works for this long'),
  ('club_codes_account_hour', 5, 1, 30, 'club', 'count', 'Join codes one account can ask for in an hour'),
  ('club_codes_device_hour', 10, 1, 60, 'club', 'count', 'Join codes one device can ask for in an hour')
on conflict (key) do nothing;

-- Invite links to the WhatsApp groups. The link leaves this table only through the functions in 431.
create table public.club_groups (
  id          uuid primary key default gen_random_uuid(),
  side        text not null check (side in ('import', 'export')),
  label       text not null check (length(label) between 2 and 80 and label !~* 'whatsapp\.com'),
  invite_link text not null check (invite_link ~ '^https://chat\.whatsapp\.com/[A-Za-z0-9_-]{10,60}$'),
  status      text not null default 'active' check (status in ('active', 'full', 'retired')),
  notes       text not null default '' check (length(notes) <= 500 and notes !~* 'whatsapp\.com'),
  created_by  uuid,
  created_at  timestamptz not null default timezone('utc', now()),
  updated_at  timestamptz not null default timezone('utc', now())
);
create index club_groups_side_idx on public.club_groups (side, status, created_at desc);

create table public.club_join_codes (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null,
  side            text not null check (side in ('import', 'export')),
  code_hash       text not null unique,
  device_hash     text not null,
  consent_version text not null,
  status          text not null default 'pending' check (status in ('pending', 'used', 'cancelled', 'expired')),
  created_at      timestamptz not null default timezone('utc', now()),
  expires_at      timestamptz not null,
  used_wamid      text unique
);
create index club_join_codes_user_idx on public.club_join_codes (user_id, created_at desc);
create index club_join_codes_device_idx on public.club_join_codes (device_hash, created_at desc);

alter table public.club_members
  add column joined_via text not null default 'app' check (joined_via in ('app', 'whatsapp')),
  add column consent_version text,
  add column consented_at timestamptz,
  add column group_id uuid references public.club_groups (id),
  add column group_given_at timestamptz;

do $$
declare t text;
begin
  foreach t in array array['club_groups', 'club_join_codes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('create policy %I on public.%I to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end $$;

create function public.club_join_code_start(p_side text, p_consent text, p_device text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := public.club_caller(p_side); v_code text := ''; v_bytes bytea; v_id uuid; v_expires timestamptz;
  v_device text := encode(extensions.digest(coalesce(p_device, ''), 'sha256'), 'hex');
  v_since timestamptz := timezone('utc', now()) - interval '1 hour';
begin
  if not public.feature_on('club_whatsapp_join') then raise exception 'join_in_app' using errcode = '22023'; end if;
  if p_consent is distinct from 'club_group_v1' then raise exception 'consent_required' using errcode = '22023'; end if;
  if length(coalesce(p_device, '')) not between 8 and 100 then raise exception 'device_required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('club_join:' || v_uid::text || p_side));
  if exists (select 1 from public.club_members where user_id = v_uid and side = p_side) then
    raise exception 'already_joined' using errcode = '22023';
  end if;
  if (select count(*) from public.club_join_codes where user_id = v_uid and created_at > v_since) >= public.usage_setting('club_codes_account_hour', 5)
     or (select count(*) from public.club_join_codes where device_hash = v_device and created_at > v_since) >= public.usage_setting('club_codes_device_hour', 10) then
    raise exception 'rate_limited' using errcode = '22023';
  end if;
  update public.club_join_codes set status = 'cancelled' where user_id = v_uid and side = p_side and status = 'pending';
  v_bytes := extensions.gen_random_bytes(8);
  for i in 0..7 loop
    v_code := v_code || substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;
  v_expires := timezone('utc', now()) + make_interval(mins => public.usage_setting('club_code_minutes', 15));
  insert into public.club_join_codes (user_id, side, code_hash, device_hash, consent_version, expires_at)
  values (v_uid, p_side, encode(extensions.digest(v_code, 'sha256'), 'hex'), v_device, p_consent, v_expires) returning id into v_id;
  return jsonb_build_object('code', 'IC-' || v_code, 'expires_at', v_expires);
end;
$$;
revoke all on function public.club_join_code_start(text, text, text) from public, anon;
grant execute on function public.club_join_code_start(text, text, text) to authenticated;

-- The member's own link, chosen once: the one they were given while it is not retired, else the newest active one. Null when none is set.
create function public.club_group_assign(p_user uuid, p_side text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_group uuid;
begin
  select g.id into v_group from public.club_members m join public.club_groups g on g.id = m.group_id
   where m.user_id = p_user and m.side = p_side and g.status <> 'retired';
  if v_group is not null then return v_group; end if;
  select id into v_group from public.club_groups where side = p_side and status = 'active' order by created_at desc limit 1;
  if v_group is not null then
    update public.club_members set group_id = v_group, group_given_at = timezone('utc', now()) where user_id = p_user and side = p_side;
  end if;
  return v_group;
end;
$$;
revoke all on function public.club_group_assign(uuid, text) from public, anon, authenticated;

-- The code, received on WhatsApp. The answer names an outcome and a side only.
create function public.club_join_from_whatsapp(p_phone text, p_code text, p_wamid text, p_identity uuid default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  c public.club_join_codes; v_phone text := public.normalize_phone_e164(p_phone); v_temp text; v_link jsonb; v_identity uuid := p_identity;
  v_now timestamptz := timezone('utc', now());
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'not_authorised' using errcode = '42501'; end if;
  if v_phone is null then return jsonb_build_object('outcome', 'not_found'); end if;
  if exists (select 1 from public.club_join_codes where used_wamid = p_wamid) then return jsonb_build_object('outcome', 'already_processed'); end if;
  if (select count(*) from public.phone_verify_attempts where sender_phone_e164 = v_phone and created_at >= v_now - interval '1 hour') >= 10 then
    return jsonb_build_object('outcome', 'rate_limited');
  end if;
  select * into c from public.club_join_codes
   where code_hash = encode(extensions.digest(regexp_replace(upper(btrim(coalesce(p_code, ''))), '^IC-', ''), 'sha256'), 'hex') for update;
  if c.id is null or c.status <> 'pending' or c.expires_at <= v_now then
    if c.status = 'pending' then update public.club_join_codes set status = 'expired' where id = c.id; end if;
    insert into public.phone_verify_attempts (sender_phone_e164) values (v_phone);
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if not public.feature_on('club_whatsapp_join') or not public.club_visible(c.user_id)
     or (c.side = 'export' and not exists (select 1 from public.vendor_profiles where user_id = c.user_id)) then
    return jsonb_build_object('outcome', 'club_off');
  end if;
  if exists (select 1 from public.verified_phones where phone_e164 = v_phone and released_at is null and user_id <> c.user_id) then
    return jsonb_build_object('outcome', 'number_taken');
  end if;
  -- An account keeps the number it has. Changing it is done under Account, not by joining a club.
  if exists (select 1 from public.verified_phones where user_id = c.user_id and released_at is null and phone_e164 <> v_phone) then
    return jsonb_build_object('outcome', 'other_number');
  end if;
  if exists (select 1 from public.verified_phones where phone_e164 = v_phone and user_id = c.user_id and released_at is null) then
    if v_identity is null then select id into v_identity from public.whatsapp_identities where phone_e164 = v_phone limit 1; end if;
    if v_identity is not null then perform public.link_whatsapp_identity_to_user(v_identity, c.user_id); end if;
  else
    -- The usual verification step does the linking, with a code only it ever sees.
    v_temp := 'CLUB-' || upper(gen_random_uuid()::text);
    insert into public.phone_verification_codes (user_id, phone_e164, code_hash, expires_at, status)
    values (c.user_id, v_phone, encode(extensions.digest(v_temp, 'sha256'), 'hex'), v_now + interval '1 minute', 'pending');
    v_link := public.complete_phone_verification_from_whatsapp(v_phone, v_temp, p_wamid, p_identity, false);
    if v_link ->> 'outcome' <> 'verified' then
      return jsonb_build_object('outcome', case v_link ->> 'outcome' when 'already_verified_elsewhere' then 'number_taken' else 'rate_limited' end);
    end if;
  end if;

  update public.club_join_codes set status = 'used', used_wamid = p_wamid where id = c.id;
  insert into public.club_members (user_id, side, level, joined_via, consent_version, consented_at)
  values (c.user_id, c.side, case when c.side = 'import' and exists (select 1 from public.club_orders where user_id = c.user_id and status = 'collected') then 'ivy' else 'member' end,
          'whatsapp', c.consent_version, c.created_at)
  on conflict (user_id, side) do nothing;
  perform public.club_group_assign(c.user_id, c.side);
  perform public.club_tell(c.user_id, c.side, 'You have joined Ivy Club',
    case when exists (select 1 from public.club_members where user_id = c.user_id and side = c.side and group_id is not null)
      then 'Open the club page for your WhatsApp group.' else 'Your group link will arrive soon.' end, 'club.joined:' || c.id::text);
  return jsonb_build_object('outcome', 'joined', 'side', c.side,
    'link', exists (select 1 from public.club_members where user_id = c.user_id and side = c.side and group_id is not null));
end;
$$;
revoke all on function public.club_join_from_whatsapp(text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.club_join_from_whatsapp(text, text, text, uuid) to service_role;

do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    ('public.club_join(text)', $x$  perform pg_advisory_xact_lock(hashtext('club_join:'$x$, $x$  if public.feature_on('club_whatsapp_join') then raise exception 'join_by_code' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('club_join:'$x$),
    ('public.my_club(text)', $x$'joined', m.user_id is not null,$x$, $x$'joined', m.user_id is not null, 'by_code', public.feature_on('club_whatsapp_join'), 'code_minutes', public.usage_setting('club_code_minutes', 15),$x$),
    -- Collecting an order makes a member of someone who never joined only where joining needs no code.
    ('public.admin_club_collect(uuid,text)', $x$  if not found then$x$, $x$  if not found and not public.feature_on('club_whatsapp_join') then$x$),
    ('public.admin_club_collect(uuid,text)', $x$'You collected your order. You are now an Ivy Club Member.'$x$, $x$case when exists (select 1 from public.club_members where user_id = o.user_id and side = 'import') then 'You collected your order. You are now an Ivy Club Member.' else 'You collected your order.' end$x$)
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(replace(c.was, chr(13), '') in v_def) = 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, replace(c.was, chr(13), ''), replace(c.becomes, chr(13), ''));
  end loop;
end $do$;

notify pgrst, 'reload schema';
