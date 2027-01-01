-- 561: admin push notices, and a profile, photo and alert settings for each member of staff (H25 C, D and F).
-- The switch admin_push_enabled is off: devices can be added and tested, and nothing else is sent. Nothing about money changes.
-- A push holds only the short title of a notice. High and critical security alerts always go to staff with the security permission.
-- Down: supabase/rollbacks/20261211000561_staff_profile_and_push.down.sql

insert into public.feature_switches (key, enabled, reason) values ('admin_push_enabled', false, 'Built off (H25)') on conflict (key) do nothing;

create table public.staff_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 60),
  job_title text not null default '' check (char_length(job_title) <= 60),
  phone text not null default '' check (phone = '' or phone ~ '^\+[1-9][0-9]{7,14}$'),
  security_sound boolean not null default true, security_volume numeric(3, 2) not null default 0.80 check (security_volume between 0 and 1), security_repeat boolean not null default false,
  push_normal boolean not null default true, tested_at timestamptz, updated_at timestamptz not null default now()
);
create table public.admin_push_devices (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique check (endpoint like 'https://%' and char_length(endpoint) <= 1000), keys jsonb not null, label text not null default '',
  created_at timestamptz not null default now(), last_success_at timestamptz, failed_count integer not null default 0
);
create index admin_push_devices_user_idx on public.admin_push_devices (user_id);
create table public.admin_push_outbox (
  id bigint generated always as identity primary key, kind text not null check (kind in ('normal', 'security')), title text not null, url text not null, tag text not null default '',
  audience text not null default 'all', audience_role text, audience_admin uuid, created_at timestamptz not null default now(), taken_at timestamptz
);
create index admin_push_outbox_waiting_idx on public.admin_push_outbox (id) where taken_at is null;

do $$
declare t text;
begin
  foreach t in array array['staff_settings', 'admin_push_devices', 'admin_push_outbox'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('create policy %I on public.%I for all to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end;
$$;

-- ── The photo: each person only their own ────────────────────────────────────

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('staff-photos', 'staff-photos', true, 1048576, array['image/webp']) on conflict (id) do nothing;
create function public.is_staff_person() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly', 'admin_content_writer']);
$$;
create policy staff_photo_add on storage.objects for insert to authenticated with check (bucket_id = 'staff-photos' and split_part(name, '/', 1) = auth.uid()::text and public.is_staff_person());
create policy staff_photo_see on storage.objects for select to authenticated using (bucket_id = 'staff-photos' and split_part(name, '/', 1) = auth.uid()::text and public.is_staff_person());
create policy staff_photo_remove on storage.objects for delete to authenticated using (bucket_id = 'staff-photos' and split_part(name, '/', 1) = auth.uid()::text and public.is_staff_person());

create or replace function public.my_staff_avatar() returns text language sql stable security definer set search_path to 'public' as $$
  select p.staff_avatar_url from public.profiles p where p.id = auth.uid() and public.is_staff_person();
$$;
select public.migration_patch('561', 'public.set_my_staff_avatar(text)', array[
  $o$  if v_uid is null or not public.is_admin() then$o$, $n$  if v_uid is null or not public.is_staff_person() then$n$,
  $o$position('/avatars/admin/' || v_uid::text || '/' in v_url) = 0 then$o$, $n$position('/staff-photos/' || v_uid::text || '/' in v_url) = 0 then$n$,
  $o$  update public.profiles set staff_avatar_url = v_url where id = v_uid;$o$,
  $n$  update public.profiles set staff_avatar_url = v_url where id = v_uid;
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (v_uid::text, 'staff_photo_changed', 'profiles', v_uid, jsonb_build_object('change', case when v_url is null then 'removed' else 'new photo' end));$n$]);

-- ── Profile and settings ─────────────────────────────────────────────────────

create function public.my_staff_settings() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare s public.staff_settings; v uuid := auth.uid();
begin
  if v is null or not public.is_staff_person() then raise exception 'permission_denied' using errcode = '42501'; end if;
  select * into s from public.staff_settings where user_id = v;
  return jsonb_build_object('name', coalesce(nullif(s.display_name, ''), (select nullif(btrim(display_name), '') from public.profiles where id = v), ''), 'title', coalesce(s.job_title, ''), 'phone', coalesce(s.phone, ''),
    'photo', (select staff_avatar_url from public.profiles where id = v), 'security_sound', coalesce(s.security_sound, true), 'security_volume', coalesce(s.security_volume, 0.8), 'security_repeat', coalesce(s.security_repeat, false),
    'push_normal', coalesce(s.push_normal, true), 'push_on', public.feature_on('admin_push_enabled'), 'sees_security', public.staff_has_permission('security'),
    'devices', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'label', label, 'created_at', created_at, 'last_success_at', last_success_at, 'endpoint_end', right(endpoint, 16)) order by created_at desc) from public.admin_push_devices where user_id = v), '[]'::jsonb));
end;
$$;

create function public.save_my_staff_profile(p_name text, p_title text, p_phone text) returns void language plpgsql security definer set search_path to 'public' as $$
declare v uuid := auth.uid(); o public.staff_settings; n public.staff_settings; v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')); v_phone text := btrim(coalesce(p_phone, ''));
begin
  if v is null or not public.is_staff_person() then raise exception 'permission_denied' using errcode = '42501'; end if;
  if char_length(v_name) not between 2 and 60 or v_name ~ '[<>{}]' then raise exception 'name_invalid' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_title, ''))) > 60 or coalesce(p_title, '') ~ '[<>{}]' then raise exception 'title_invalid' using errcode = '22023'; end if;
  if v_phone <> '' then
    v_phone := public.normalize_phone_e164(v_phone);
    if v_phone is null or v_phone !~ '^\+[1-9][0-9]{7,14}$' then raise exception 'phone_invalid' using errcode = '22023'; end if;
  end if;
  insert into public.staff_settings (user_id) values (v) on conflict do nothing;
  select * into o from public.staff_settings where user_id = v for update;
  update public.staff_settings set display_name = v_name, job_title = btrim(coalesce(p_title, '')), phone = v_phone, updated_at = now() where user_id = v returning * into n;
  -- What changed, not the number itself.
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (v::text, 'staff_profile_changed', 'staff_settings', v,
    jsonb_build_object('changed', concat_ws(', ', case when o.display_name <> n.display_name then 'name' end, case when o.job_title <> n.job_title then 'job title' end, case when o.phone <> n.phone then 'phone' end)));
end;
$$;

create function public.save_my_staff_alerts(p_sound boolean, p_volume numeric, p_repeat boolean, p_push_normal boolean) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or not public.is_staff_person() then raise exception 'permission_denied' using errcode = '42501'; end if;
  insert into public.staff_settings (user_id, security_sound, security_volume, security_repeat, push_normal) values (auth.uid(), coalesce(p_sound, true), least(greatest(coalesce(p_volume, 0.8), 0), 1), coalesce(p_repeat, false), coalesce(p_push_normal, true))
  on conflict (user_id) do update set security_sound = excluded.security_sound, security_volume = excluded.security_volume, security_repeat = excluded.security_repeat, push_normal = excluded.push_normal, updated_at = now();
end;
$$;

-- Names and photos of staff, for the small pictures beside what they did.
create function public.staff_faces() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or not public.is_staff_person() then raise exception 'permission_denied' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.user_id, 'email', case when public.is_admin() then u.email end, 'name', coalesce(nullif(s.display_name, ''), nullif(btrim(p.display_name), ''), ''), 'title', coalesce(s.job_title, ''), 'photo', p.staff_avatar_url))
    from (select distinct user_id from public.user_roles where role like 'admin\_%') x join auth.users u on u.id = x.user_id left join public.profiles p on p.id = x.user_id left join public.staff_settings s on s.user_id = x.user_id), '[]'::jsonb);
end;
$$;
-- The name staff chose for themselves comes first in the admin app.
select public.migration_patch('561', 'public.admin_person_name(uuid)', array[
  $o$else coalesce((select$o$, $n$else coalesce((select nullif(s.display_name, '') from public.staff_settings s where s.user_id = p_id), (select$n$]);

-- Browsers where this account is signed in. `current` is the one asking.
create function public.staff_devices(p_user_id uuid, p_session_id uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_live uuid[];
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service_role_only' using errcode = '42501'; end if;
  if to_regclass('auth.sessions') is not null then execute 'select array_agg(id) from auth.sessions where user_id = $1' into v_live using p_user_id; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'browser', d.browser, 'os', d.os, 'last_used_at', d.last_used_at,
      'signed_in', exists (select 1 from public.account_device_sessions s where s.device_id = d.id and s.session_id = any (coalesce(v_live, '{}'))), 'current', exists (select 1 from public.account_device_sessions s where s.device_id = d.id and s.session_id = p_session_id)) order by d.last_used_at desc)
    from public.account_devices d where d.user_id = p_user_id and d.last_used_at > timezone('utc', now()) - interval '90 days'), '[]'::jsonb);
end;
$$;

-- ── Push ─────────────────────────────────────────────────────────────────────

create function public.admin_push_save(p_endpoint text, p_keys jsonb, p_label text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or not public.is_staff_person() then raise exception 'permission_denied' using errcode = '42501'; end if;
  if coalesce(p_endpoint, '') !~ '^https://' or coalesce(p_keys ->> 'p256dh', '') = '' or coalesce(p_keys ->> 'auth', '') = '' then raise exception 'device_invalid' using errcode = '22023'; end if;
  insert into public.admin_push_devices (user_id, endpoint, keys, label) values (auth.uid(), p_endpoint, jsonb_build_object('p256dh', p_keys ->> 'p256dh', 'auth', p_keys ->> 'auth'), left(btrim(coalesce(p_label, '')), 60))
  on conflict (endpoint) do update set user_id = excluded.user_id, keys = excluded.keys, label = excluded.label, failed_count = 0;
  delete from public.admin_push_devices where id in (select id from public.admin_push_devices where user_id = auth.uid() order by created_at desc offset 10);
end;
$$;
create function public.admin_push_remove(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or not public.is_staff_person() then raise exception 'permission_denied' using errcode = '42501'; end if;
  delete from public.admin_push_devices where id = p_id and user_id = auth.uid();
end;
$$;

create function public.admin_push_add() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.feature_on('admin_push_enabled') then return null; end if;
  if tg_table_name = 'security_events' then
    if new.severity in ('high', 'critical') then
      insert into public.admin_push_outbox (kind, title, url, tag) select 'security', case new.severity when 'critical' then 'Critical: ' else 'Security: ' end || r.name, '/security/?event=' || new.id, 'security:' || new.kind from public.security_rules r where r.key = new.kind;
    end if;
  else
    insert into public.admin_push_outbox (kind, title, url, tag, audience, audience_role, audience_admin) values ('normal', left(new.title, 120), coalesce(new.deep_link, '/notifications/'), 'notice:' || new.type, new.audience, new.audience_role, new.audience_admin_id);
  end if;
  return null;
exception when others then
  raise warning 'admin_push_add %', sqlstate;
  return null;
end;
$$;
create trigger admin_push_add after insert on public.admin_notifications for each row execute function public.admin_push_add();
create trigger admin_push_add after insert on public.security_events for each row execute function public.admin_push_add();

-- Who gets one: active staff only, looked up when it is sent.
create function public.admin_push_devices_for(o public.admin_push_outbox) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'endpoint', d.endpoint, 'keys', d.keys, 'failed_count', d.failed_count)), '[]'::jsonb)
    from public.admin_push_devices d
   where not exists (select 1 from public.account_freezes z where z.user_id = d.user_id)
     and exists (select 1 from public.user_roles r where r.user_id = d.user_id and r.status = 'active' and case
       when o.kind = 'security' then r.role = 'admin_super' or r.role in ('admin_operations', 'admin_finance', 'admin_support', 'admin_readonly') and exists (select 1 from public.staff_permissions p where p.user_id = d.user_id and p.permission = 'security')
       when o.audience = 'admin' then d.user_id = o.audience_admin and r.role like 'admin\_%'
       when o.audience = 'role' then r.role = o.audience_role
       else r.role in ('admin_super', 'admin_operations', 'admin_support', 'admin_readonly') end)
     and (o.kind = 'security' or coalesce((select s.push_normal from public.staff_settings s where s.user_id = d.user_id), true));
$$;
create function public.admin_push_claim(p_limit integer default 20) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service_role_only' using errcode = '42501'; end if;
  delete from public.admin_push_outbox where created_at < now() - interval '2 days';
  with mine as (
    update public.admin_push_outbox set taken_at = now() where id in (select id from public.admin_push_outbox where taken_at is null order by (kind = 'security') desc, id limit least(greatest(p_limit, 1), 50) for update skip locked) returning *
  )
  -- One that waited half an hour is old news: it is in the bell.
  select jsonb_agg(jsonb_build_object('title', m.title, 'url', m.url, 'tag', m.tag, 'kind', m.kind, 'devices', public.admin_push_devices_for(m::public.admin_push_outbox)) order by m.id) into v from mine m where m.created_at > now() - interval '30 minutes';
  return coalesce(v, '[]'::jsonb);
end;
$$;
create function public.admin_push_result(p_id uuid, p_outcome text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service_role_only' using errcode = '42501'; end if;
  if p_outcome = 'removed' then delete from public.admin_push_devices where id = p_id;
  elsif p_outcome = 'sent' then update public.admin_push_devices set last_success_at = now(), failed_count = 0 where id = p_id;
  else update public.admin_push_devices set failed_count = failed_count + 1 where id = p_id; end if;
end;
$$;
-- A test to one's own devices, at most one in ten seconds.
create function public.admin_push_test(p_user uuid) returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service_role_only' using errcode = '42501'; end if;
  if not public.security_is_staff(p_user) then return jsonb_build_object('reason', 'not_staff'); end if;
  insert into public.staff_settings (user_id) values (p_user) on conflict do nothing;
  update public.staff_settings set tested_at = now() where user_id = p_user and coalesce(tested_at, '-infinity') < now() - interval '10 seconds';
  if not found then return jsonb_build_object('reason', 'wait'); end if;
  return jsonb_build_object('devices', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'endpoint', endpoint, 'keys', keys, 'failed_count', failed_count)) from public.admin_push_devices where user_id = p_user), '[]'::jsonb));
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['staff_devices(uuid, uuid)', 'admin_push_add()', 'admin_push_devices_for(public.admin_push_outbox)', 'admin_push_claim(integer)', 'admin_push_result(uuid, text)', 'admin_push_test(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['is_staff_person()', 'my_staff_avatar()', 'my_staff_settings()', 'save_my_staff_profile(text, text, text)', 'save_my_staff_alerts(boolean, numeric, boolean, boolean)', 'staff_faces()', 'admin_push_save(text, jsonb, text)', 'admin_push_remove(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end;
$$;

notify pgrst, 'reload schema';
