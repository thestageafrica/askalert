-- Phase 15, prompt 151: the club, off by default. Import is the buyer mode, Export the vendor mode; every
-- function takes the side and refuses the other. Joining is free unless a super admin sets a fee, which is
-- spent from that mode's wallet (no second wallet). Down: supabase/rollbacks/20261211000360_club_shell.down.sql

insert into public.feature_switches (key, enabled) values ('club_enabled', false), ('club_payments', false)
on conflict (key) do nothing;

create table if not exists public.club_testers (
  user_id  uuid primary key,
  added_by uuid,
  added_at timestamptz not null default timezone('utc', now())
);
create table if not exists public.club_settings (
  side           text primary key check (side in ('import', 'export')),
  join_fee_minor integer not null default 0 check (join_fee_minor between 0 and 10000000),
  headline       text not null check (length(headline) between 5 and 160),
  intro          text not null check (length(intro) between 20 and 2000),
  updated_by     uuid,
  updated_at     timestamptz not null default timezone('utc', now())
);
create table if not exists public.club_members (
  user_id   uuid not null,
  side      text not null check (side in ('import', 'export')),
  level     text not null default 'member' check (level in ('member', 'ivy')),
  fee_minor integer not null default 0,
  joined_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, side)
);
create table if not exists public.club_export_interest (
  user_id       uuid not null,
  role          text not null check (role in ('producer', 'exporter')),
  categories    text[] not null,
  volume_band   text not null check (volume_band in ('small', 'medium', 'large', 'unsure')),
  state         text not null check (length(state) between 2 and 40),
  business_name text check (length(business_name) <= 120),
  consent_text  text not null,
  consented_at  timestamptz not null default timezone('utc', now()),
  changes       integer not null default 0,
  updated_at    timestamptz not null default timezone('utc', now()),
  primary key (user_id, role)
);

do $$
declare t text;
begin
  foreach t in array array['club_testers', 'club_settings', 'club_members', 'club_export_interest'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('create policy %I on public.%I to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end $$;

insert into public.club_settings (side, headline, intro) values
  ('import', 'Group imports at insider prices',
   'Join a group shipment of goods that AskAlert buys from overseas suppliers and brings to a Lagos hub.'),
  ('export', 'Export: bulk buying of Nigerian products, coming soon',
   'Verified Nigerian suppliers and producers will list goods in bulk, such as clothing, fabrics and farm produce like cocoa. Business buyers will order by the carton, bag or tonne. Terms will be shown before anyone pays. Nothing is sold here yet.')
on conflict (side) do nothing;

insert into public.notification_templates (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values ('club.notice', null, '{{title}}', '{{body}}', '/app/club/', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;

create or replace function public.club_mode(p_side text)
returns text language sql immutable set search_path = public as $$
  select case p_side when 'import' then 'buyer' when 'export' then 'vendor' end;
$$;
revoke all on function public.club_mode(text) from public, anon, authenticated;

create or replace function public.club_tell(p_user uuid, p_side text, p_title text, p_body text, p_dedupe text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.notify(p_user::text, public.club_mode(p_side), 'club.notice',
    jsonb_build_object('title', p_title, 'body', p_body),
    case p_side when 'export' then '/vendor/club/' else '/app/club/' end, p_dedupe);
exception when others then
  perform public.ops_alert('club_tell', sqlstate);
end;
$$;
revoke all on function public.club_tell(uuid, text, text, text, text) from public, anon, authenticated;

create or replace function public.club_visible(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.feature_on('club_enabled') or exists (select 1 from public.club_testers where user_id = p_user);
$$;
revoke all on function public.club_visible(uuid) from public, anon, authenticated;

-- The one gate for every member function: signed in, the club open to them, and on their own side.
create or replace function public.club_caller(p_side text)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_side not in ('import', 'export') then
    raise exception 'side_invalid' using errcode = '22023';
  end if;
  if not public.club_visible(v_uid) then
    raise exception 'club_off' using errcode = '42501';
  end if;
  if p_side = 'export' and not exists (select 1 from public.vendor_profiles where user_id = v_uid) then
    raise exception 'not_a_vendor' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;
revoke all on function public.club_caller(text) from public, anon, authenticated;

create or replace function public.my_club_access()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_on boolean;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  v_on := public.club_visible(v_uid);
  return jsonb_build_object('import', v_on,
    'export', v_on and exists (select 1 from public.vendor_profiles where user_id = v_uid));
end;
$$;
revoke all on function public.my_club_access() from public, anon;
grant execute on function public.my_club_access() to authenticated, service_role;

create or replace function public.my_club(p_side text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := public.club_caller(p_side); s public.club_settings; m public.club_members;
begin
  select * into s from public.club_settings where side = p_side;
  select * into m from public.club_members where user_id = v_uid and side = p_side;
  return jsonb_build_object('side', p_side, 'headline', s.headline, 'intro', s.intro, 'join_fee_minor', s.join_fee_minor,
    'joined', m.user_id is not null, 'level', m.level,
    'interest', case when p_side = 'export' then coalesce((
      select jsonb_agg(jsonb_build_object('role', role, 'categories', categories, 'volume_band', volume_band, 'state', state, 'business_name', business_name))
        from public.club_export_interest where user_id = v_uid), '[]'::jsonb) else '[]'::jsonb end);
end;
$$;
revoke all on function public.my_club(text) from public, anon;
grant execute on function public.my_club(text) to authenticated, service_role;

create or replace function public.club_join(p_side text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.club_caller(p_side); v_fee integer;
begin
  perform pg_advisory_xact_lock(hashtext('club_join:' || v_uid::text || p_side));
  if exists (select 1 from public.club_members where user_id = v_uid and side = p_side) then
    return jsonb_build_object('ok', true, 'charged_minor', 0);
  end if;
  select join_fee_minor into v_fee from public.club_settings where side = p_side;
  if v_fee > 0 then
    if coalesce((select balance_minor from public.credit_wallets where user_id = v_uid and mode = public.club_mode(p_side)), 0) < v_fee then
      raise exception 'insufficient_credits' using errcode = '22023';
    end if;
    perform public.credit_ledger_apply(v_uid, public.club_mode(p_side), 'spend', v_fee, 'Ivy Club joining fee',
      'club_join:' || v_uid::text || ':' || p_side, v_uid, jsonb_build_object('action', 'club_join'));
  end if;
  insert into public.club_members (user_id, side, fee_minor) values (v_uid, p_side, v_fee);
  perform public.club_tell(v_uid, p_side, 'Welcome to Ivy Club', case when v_fee > 0 then 'You joined. The joining fee was taken from your credit.' else 'You joined.' end,
    'club.joined:' || v_uid::text || ':' || p_side);
  return jsonb_build_object('ok', true, 'charged_minor', v_fee);
end;
$$;
revoke all on function public.club_join(text) from public, anon;
grant execute on function public.club_join(text) to authenticated, service_role;

create or replace function public.club_export_interest_save(
  p_role text, p_categories text[], p_volume text, p_state text, p_business text, p_consent text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('export'); v_old public.club_export_interest;
begin
  if p_role not in ('producer', 'exporter') or p_volume not in ('small', 'medium', 'large', 'unsure')
     or coalesce(array_length(p_categories, 1), 0) not between 1 and 10
     or length(btrim(coalesce(p_state, ''))) not between 2 and 40 or length(coalesce(p_business, '')) > 120 then
    raise exception 'interest_invalid' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_consent, ''))) < 10 then
    raise exception 'consent_required' using errcode = '22023';
  end if;
  select * into v_old from public.club_export_interest where user_id = v_uid and role = p_role for update;
  if v_old.changes >= 5 and v_old.updated_at > timezone('utc', now()) - interval '1 hour' then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  insert into public.club_export_interest (user_id, role, categories, volume_band, state, business_name, consent_text)
  values (v_uid, p_role, (select array_agg(left(btrim(c), 40)) from unnest(p_categories) c), p_volume, btrim(p_state),
          nullif(btrim(coalesce(p_business, '')), ''), left(btrim(p_consent), 500))
  on conflict (user_id, role) do update set
    categories = excluded.categories, volume_band = excluded.volume_band, state = excluded.state,
    business_name = excluded.business_name, consent_text = excluded.consent_text, consented_at = timezone('utc', now()),
    changes = case when club_export_interest.updated_at > timezone('utc', now()) - interval '1 hour' then club_export_interest.changes + 1 else 1 end,
    updated_at = timezone('utc', now());
  perform public.club_tell(v_uid, 'export', 'We have your interest', 'We will tell you when Export opens.', 'club.export:' || v_uid::text || ':' || p_role);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.club_export_interest_save(text, text[], text, text, text, text) from public, anon;
grant execute on function public.club_export_interest_save(text, text[], text, text, text, text) to authenticated, service_role;

-- Who sees the club in admin: every admin role. Who sees its money: super admin and finance.
create or replace function public.club_staff(p_roles text[] default array['admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly'])
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(p_roles) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.club_staff(text[]) from public, anon, authenticated;

create or replace function public.admin_club_overview(p_side text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.club_settings;
begin
  perform public.club_staff();
  select * into s from public.club_settings where side = p_side;
  if s.side is null then
    raise exception 'side_invalid' using errcode = '22023';
  end if;
  return jsonb_build_object('headline', s.headline, 'intro', s.intro, 'join_fee_minor', s.join_fee_minor,
    'members', (select count(*) from public.club_members where side = p_side),
    'testers', (select count(*) from public.club_testers),
    'export_interest', case when p_side = 'export' then coalesce((
       select jsonb_agg(to_jsonb(x)) from (select role, category, state, count(*) as people
         from public.club_export_interest i, unnest(i.categories) category group by 1, 2, 3 order by 4 desc, 1, 2, 3) x), '[]'::jsonb)
     else '[]'::jsonb end);
end;
$$;
revoke all on function public.admin_club_overview(text) from public, anon;
grant execute on function public.admin_club_overview(text) to authenticated, service_role;

create or replace function public.admin_save_club_settings(p_side text, p_headline text, p_intro text, p_join_fee_minor integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_old public.club_settings; v_reason text := left(btrim(coalesce(p_reason, '')), 200);
begin
  perform public.club_staff(array['admin_super']);
  if length(v_reason) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if p_join_fee_minor is null or p_join_fee_minor not between 0 and 10000000 or p_join_fee_minor % 100 <> 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  select * into v_old from public.club_settings where side = p_side for update;
  if v_old.side is null then
    raise exception 'side_invalid' using errcode = '22023';
  end if;
  update public.club_settings set headline = btrim(p_headline), intro = btrim(p_intro), join_fee_minor = p_join_fee_minor,
         updated_by = auth.uid(), updated_at = timezone('utc', now()) where side = p_side;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_settings_changed', 'club_settings', null,
          jsonb_build_object('side', p_side, 'old_fee_minor', v_old.join_fee_minor, 'new_fee_minor', p_join_fee_minor, 'reason', v_reason));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_save_club_settings(text, text, text, integer, text) from public, anon;
grant execute on function public.admin_save_club_settings(text, text, text, integer, text) to authenticated, service_role;

create or replace function public.admin_set_club_tester(p_user_id uuid, p_on boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.club_staff(array['admin_super']);
  if length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if coalesce(p_on, false) then
    insert into public.club_testers (user_id, added_by) values (p_user_id, auth.uid()) on conflict (user_id) do nothing;
  else
    delete from public.club_testers where user_id = p_user_id;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_tester_changed', 'club_testers', p_user_id,
          jsonb_build_object('on', coalesce(p_on, false), 'reason', left(btrim(p_reason), 200)));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_set_club_tester(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_club_tester(uuid, boolean, text) to authenticated, service_role;

notify pgrst, 'reload schema';
