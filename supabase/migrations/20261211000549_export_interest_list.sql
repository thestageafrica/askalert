-- 549: the staff list of people who asked about Ivy Club Export, and the one message that tells them Export is open.
--   * view_export_interest: a permission a super admin gives to one member of staff. A super admin always has it. Every look and every file is recorded.
--   * export_open_notice: a switch, off. Nothing can be sent while it is off. The message is the in-app notice only, once for each person.
-- Nothing is sent by this file, and nothing about money changes.
-- Down: supabase/rollbacks/20261211000549_export_interest_list.down.sql

insert into public.feature_switches (key, enabled, reason) values ('export_open_notice', false, 'Built off (H16)') on conflict (key) do nothing;

create table public.staff_permissions (
  user_id uuid not null references public.profiles(id) on delete cascade,
  permission text not null check (permission in ('view_export_interest')),
  given_by uuid,
  given_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, permission)
);
alter table public.staff_permissions enable row level security;
create policy staff_permissions_super on public.staff_permissions for select to authenticated using (public.has_admin_role(array['admin_super']));
create policy staff_permissions_service on public.staff_permissions for all to service_role using (true) with check (true);
revoke all on public.staff_permissions from anon, authenticated;

create table public.club_export_notices (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  sent_by uuid,
  sent_at timestamptz not null default timezone('utc', now())
);
alter table public.club_export_notices enable row level security;
create policy club_export_notices_super on public.club_export_notices for select to authenticated using (public.has_admin_role(array['admin_super']));
create policy club_export_notices_service on public.club_export_notices for all to service_role using (true) with check (true);
revoke all on public.club_export_notices from anon, authenticated;

-- A permission only counts while the person is still active staff, in a session that passed the staff checks.
create function public.staff_has_permission(p_permission text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_admin_role(array['admin_super'])
      or (public.has_admin_role(array['admin_operations', 'admin_finance', 'admin_support', 'admin_readonly'])
          and exists (select 1 from public.staff_permissions p where p.user_id = auth.uid() and p.permission = p_permission));
$$;
revoke all on function public.staff_has_permission(text) from public, anon, authenticated;

create function public.admin_export_interest_access() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.club_staff(array['admin_super']);
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', s.user_id, 'name', public.admin_person_name(s.user_id), 'role', s.role,
           'on', exists (select 1 from public.staff_permissions p where p.user_id = s.user_id and p.permission = 'view_export_interest')) order by public.admin_person_name(s.user_id), s.user_id)
    from (select distinct on (r.user_id) r.user_id, r.role from public.user_roles r
           where r.status = 'active' and r.role in ('admin_operations', 'admin_finance', 'admin_support', 'admin_readonly')
             and not exists (select 1 from public.user_roles b where b.user_id = r.user_id and b.role = 'admin_super' and b.status = 'active')
           order by r.user_id, r.role) s), '[]'::jsonb);
end;
$$;

create function public.admin_set_export_interest_access(p_user uuid, p_on boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_reason text := left(btrim(coalesce(p_reason, '')), 200);
begin
  perform public.club_staff(array['admin_super']);
  if length(v_reason) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if coalesce(p_on, false) and not exists (select 1 from public.user_roles r where r.user_id = p_user and r.status = 'active'
       and r.role in ('admin_operations', 'admin_finance', 'admin_support', 'admin_readonly')) then
    raise exception 'not_staff' using errcode = '22023';
  end if;
  if coalesce(p_on, false) then
    insert into public.staff_permissions (user_id, permission, given_by) values (p_user, 'view_export_interest', auth.uid()) on conflict do nothing;
  else
    delete from public.staff_permissions where user_id = p_user and permission = 'view_export_interest';
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'staff_permission_changed', 'staff_permissions', p_user,
          jsonb_build_object('permission', 'view_export_interest', 'on', coalesce(p_on, false), 'reason', v_reason));
  return jsonb_build_object('ok', true);
end;
$$;

create function public.admin_export_interest(p_page integer default 1, p_export boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_all boolean := coalesce(p_export, false); v_size integer; v_skip integer; v_total integer; v_rows jsonb;
begin
  if auth.uid() is null or not public.staff_has_permission('view_export_interest') then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  v_size := case when v_all then public.usage_setting('club_export_rows', 2000) else 25 end;
  v_skip := case when v_all then 0 else (greatest(coalesce(p_page, 1), 1) - 1) * v_size end;
  select count(*) into v_total from public.club_export_interest;
  select coalesce(jsonb_agg(x.r order by x.at desc, x.user_id, x.role), '[]'::jsonb) into v_rows from (
    select i.consented_at as at, i.user_id, i.role, jsonb_build_object('user_id', i.user_id, 'role', i.role, 'categories', i.categories, 'volume_band', i.volume_band, 'state', i.state,
        'business_name', i.business_name, 'consented_at', i.consented_at, 'vendor_id', v.id,
        'name', coalesce(nullif(btrim(v.business_name), ''), nullif(btrim(v.display_name), ''), nullif(btrim(p.display_name), '')),
        'phone', p.phone_e164, 'email', u.email, 'told_at', n.sent_at) as r
      from public.club_export_interest i
      left join public.vendor_profiles v on v.user_id = i.user_id
      left join public.profiles p on p.id = i.user_id
      left join auth.users u on u.id = i.user_id
      left join public.club_export_notices n on n.user_id = i.user_id
     order by i.consented_at desc, i.user_id, i.role limit v_size offset v_skip) x;
  -- Every look, not one in ten minutes: the list has phone numbers and emails. The record says who and how many, never whom.
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, case when v_all then 'export_interest_downloaded' else 'export_interest_opened' end, 'club_export_interest', null,
          jsonb_build_object('rows', jsonb_array_length(v_rows), 'page', case when v_all then null else greatest(coalesce(p_page, 1), 1) end));
  return jsonb_build_object('total', v_total, 'page_size', v_size, 'rows', v_rows);
end;
$$;

-- Everyone who agreed to be contacted about Export and has not been told. Somebody who asked for deletion is left out.
create function public.club_export_to_tell() returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct i.user_id from public.club_export_interest i
    join public.vendor_profiles v on v.user_id = i.user_id join public.profiles p on p.id = i.user_id
   where length(btrim(i.consent_text)) >= 10 and p.deletion_requested_at is null and p.deleted_at is null
     and not exists (select 1 from public.club_export_notices n where n.user_id = i.user_id);
$$;
revoke all on function public.club_export_to_tell() from public, anon, authenticated;

-- Without p_expected it only counts. With it, it sends, and only if the number is still the one the person confirmed.
create function public.admin_export_open_notice(p_expected integer default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; v_waiting integer; v_sent integer := 0; v_failed integer := 0;
begin
  perform public.club_staff(array['admin_super']);
  perform pg_advisory_xact_lock(hashtext('club_export_open_notice'));
  select count(*) into v_waiting from public.club_export_to_tell();
  if p_expected is not null then
    if not public.feature_on('export_open_notice') then
      raise exception 'export_notice_off' using errcode = '22023';
    end if;
    if p_expected <> v_waiting or v_waiting = 0 then
      raise exception 'count_changed' using errcode = '22023';
    end if;
    for r in select t as user_id from public.club_export_to_tell() t loop
      begin
        insert into public.club_export_notices (user_id, sent_by) values (r.user_id, auth.uid());
        perform public.notify(r.user_id::text, 'vendor', 'club.notice',
          jsonb_build_object('title', 'Ivy Club Export is open', 'body', 'You asked us to tell you when Export opens. Open Ivy Club to see the next step and the terms.'),
          '/vendor/club/', 'club.export_open:' || r.user_id::text);
        v_sent := v_sent + 1;
      exception when others then
        -- The line for this person is undone with the message, so a second try reaches them.
        v_failed := v_failed + 1;
      end;
    end loop;
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, 'export_open_notice_sent', 'club_export_notices', null, jsonb_build_object('sent', v_sent, 'failed', v_failed));
  end if;
  return jsonb_build_object('on', public.feature_on('export_open_notice'), 'waiting', v_waiting - v_sent, 'sent', v_sent, 'failed', v_failed,
    'told', (select count(*) from public.club_export_notices));
end;
$$;

revoke all on function public.admin_export_interest_access() from public, anon;
revoke all on function public.admin_set_export_interest_access(uuid, boolean, text) from public, anon;
revoke all on function public.admin_export_interest(integer, boolean) from public, anon;
revoke all on function public.admin_export_open_notice(integer) from public, anon;
grant execute on function public.admin_export_interest_access() to authenticated, service_role;
grant execute on function public.admin_set_export_interest_access(uuid, boolean, text) to authenticated, service_role;
grant execute on function public.admin_export_interest(integer, boolean) to authenticated, service_role;
grant execute on function public.admin_export_open_notice(integer) to authenticated, service_role;

select public.migration_patch('549', 'public.admin_club_overview(text)', array[
  $a$'hub', public.club_hub_name(),$a$, $a$'hub', public.club_hub_name(), 'export_list', p_side = 'export' and public.staff_has_permission('view_export_interest'),$a$]);
