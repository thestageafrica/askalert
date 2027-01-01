-- 552: changes an approved vendor makes to who they are, a server limit on service areas, and the one message that tells buyers Export is open.
--   * A change of legal name, business name, address or RC number is saved and stays live. Staff get one line with the old and the new value, and one notice.
--   * vendor_max_service_areas: a setting for super admins. The plan's own number still applies in the app when it is lower.
--   * export_open_buyer_notice: a switch, off. Nothing can be sent while it is off. In-app notice only, once for each person.
-- Nothing is sent by this file, and nothing about money changes.
-- Down: supabase/rollbacks/20261211000552_changes_after_approval.down.sql

-- ---------------------------------------------------------------- changes after approval
create table public.vendor_profile_changes (
  id uuid primary key default gen_random_uuid(),
  vendor_profile_id uuid not null references public.vendor_profiles(id) on delete cascade,
  field text not null check (field in ('legal_name', 'business_name', 'home_address', 'business_address', 'rc_or_bn_number')),
  old_value text not null,
  new_value text not null,
  changed_at timestamptz not null default timezone('utc', now()),
  last_changed_at timestamptz not null default timezone('utc', now()),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null
);
create index vendor_profile_changes_vendor_idx on public.vendor_profile_changes (vendor_profile_id, changed_at desc);
create index vendor_profile_changes_open_idx on public.vendor_profile_changes (vendor_profile_id) where reviewed_at is null;
alter table public.vendor_profile_changes enable row level security;
revoke all on public.vendor_profile_changes from public, anon, authenticated;
grant all on public.vendor_profile_changes to service_role;
create policy vendor_profile_changes_service on public.vendor_profile_changes for all to service_role using (true) with check (true);

-- The app saves while the vendor types. Saves of one field within ten minutes are one change: the first old value and the last new one.
create function public.vendor_profile_change_note() returns trigger
language plpgsql security definer set search_path = public as $$
declare f text; v_old text; v_new text; v_id uuid; v_first uuid;
begin
  foreach f in array array['legal_name', 'business_name', 'home_address', 'business_address', 'rc_or_bn_number'] loop
    v_old := btrim(coalesce(to_jsonb(old) ->> f, ''));
    v_new := btrim(coalesce(to_jsonb(new) ->> f, ''));
    continue when v_old = v_new;
    update public.vendor_profile_changes set new_value = v_new, last_changed_at = timezone('utc', now())
     where id = (select c.id from public.vendor_profile_changes c where c.vendor_profile_id = new.id and c.field = f and c.reviewed_at is null
                    and c.last_changed_at > timezone('utc', now()) - interval '10 minutes' order by c.last_changed_at desc limit 1);
    if not found then
      insert into public.vendor_profile_changes (vendor_profile_id, field, old_value, new_value) values (new.id, f, v_old, v_new) returning id into v_id;
      v_first := coalesce(v_first, v_id);
    end if;
  end loop;
  if v_first is not null then
    begin
      perform public.notify_admins('system', 'A vendor changed their details after approval', 'Open the vendor to see the old and the new details, then press Reviewed.',
        'vendor', new.id::text, '/vendors/detail/?id=' || new.id::text || '&tab=profile', 'vendor_changed:' || v_first::text, 'all', 'warn');
    exception when others then
      -- The vendor's own save must not fail because of a notice. The line above is kept and the list shows it.
      raise warning 'vendor_change_notice_failed %', sqlstate;
    end;
  end if;
  return null;
end;
$$;
revoke all on function public.vendor_profile_change_note() from public, anon, authenticated;
create trigger zz_vendor_change_note after update on public.vendor_profiles for each row
  when (old.status::text in ('approved', 'suspended') and (old.legal_name, old.business_name, old.home_address, old.business_address, old.rc_or_bn_number)
        is distinct from (new.legal_name, new.business_name, new.home_address, new.business_address, new.rc_or_bn_number))
  execute function public.vendor_profile_change_note();

create function public.admin_vendor_changes(p_vendor uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'field', c.field, 'old', c.old_value, 'new', c.new_value, 'at', c.changed_at, 'last_at', c.last_changed_at,
      'reviewed_at', c.reviewed_at, 'reviewed_by', case when c.reviewed_by is not null then public.admin_person_name(c.reviewed_by) end)
      order by (c.reviewed_at is not null), c.last_changed_at desc, c.id)
    from (select * from public.vendor_profile_changes where vendor_profile_id = p_vendor order by (reviewed_at is not null), last_changed_at desc limit 50) c), '[]'::jsonb);
end;
$$;

-- p_seen is the time of the change as it was on the screen, so nobody signs off a value they did not see.
create function public.admin_review_vendor_change(p_id uuid, p_seen timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.vendor_profile_changes;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into c from public.vendor_profile_changes where id = p_id for update;
  if c.id is null then raise exception 'change_not_found' using errcode = 'P0002'; end if;
  if c.reviewed_at is not null then return jsonb_build_object('ok', true, 'already', true); end if;
  if c.last_changed_at is distinct from p_seen then raise exception 'changed_again' using errcode = '22023'; end if;
  update public.vendor_profile_changes set reviewed_at = timezone('utc', now()), reviewed_by = auth.uid() where id = p_id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'vendor_change_reviewed', 'vendor_profile_changes', c.vendor_profile_id, jsonb_build_object('change_id', c.id, 'field', c.field));
  return jsonb_build_object('ok', true, 'already', false);
end;
$$;
revoke all on function public.admin_vendor_changes(uuid) from public, anon;
revoke all on function public.admin_review_vendor_change(uuid, timestamptz) from public, anon;
grant execute on function public.admin_vendor_changes(uuid), public.admin_review_vendor_change(uuid, timestamptz) to authenticated, service_role;

-- The vendor list: how many changes wait on each line, and a group of its own.
select public.migration_patch('552', 'public.admin_vendor_line(public.vendor_profiles,boolean)', array[
  $a$'submitted_at', v.submitted_at,$a$, $a$'submitted_at', v.submitted_at,
    'changes_open', case when p_sensitive then (select count(*)::int from public.vendor_profile_changes c where c.vendor_profile_id = v.id and c.reviewed_at is null) end,$a$]);
select public.migration_patch('552', 'public.admin_vendor_desk(jsonb)', array[
  $a$select v.id, v.status::text as status,$a$, $a$select v.id, v_sensitive and exists (select 1 from public.vendor_profile_changes c where c.vendor_profile_id = v.id and c.reviewed_at is null) as changed, v.status::text as status,$a$,
  $a$from kept where v_status = 'all' or status = v_status$a$, $a$from kept where v_status = 'all' or status = v_status or (v_status = 'changed' and changed)$a$,
  $a$jsonb_build_object('all', count(*),$a$, $a$jsonb_build_object('all', count(*), 'changed', count(*) filter (where changed),$a$]);

-- ---------------------------------------------------------------- service areas
-- It starts at the largest number any plan gives today, so nobody loses an area.
insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label, app_reads, default_minor, help)
select 'vendor_max_service_areas', n, 1, 50, 'leads', 'count', 'Service areas one vendor can have', true, n,
       'The server refuses more, whatever the app sends. A plan can give fewer, never more. Areas already saved stay.'
  from (select least(greatest(15, coalesce(max((v.limits ->> 'maxServiceAreas')::integer), 0)), 50) as n from public.plan_versions v
         where v.limits ->> 'maxServiceAreas' ~ '^\d{1,4}$') x;

create function public.vendor_area_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_max integer; v_had text[];
begin
  v_max := public.usage_setting('vendor_max_service_areas', 15);
  if coalesce(cardinality(new.area_slugs), 0) <= v_max then return new; end if;
  -- The app saves the whole profile as "insert or update", so an insert can be for a vendor who exists.
  if tg_op = 'UPDATE' then v_had := old.area_slugs; else select area_slugs into v_had from public.vendor_profiles where user_id = new.user_id; end if;
  -- Someone over a lowered limit can still save everything else, and take areas away.
  if v_had is not null and new.area_slugs <@ v_had and cardinality(new.area_slugs) <= cardinality(v_had) then return new; end if;
  raise exception 'too_many_service_areas: %', v_max using errcode = '22023';
end;
$$;
revoke all on function public.vendor_area_limit() from public, anon, authenticated;
create trigger vendor_profiles_area_limit before insert or update of area_slugs on public.vendor_profiles for each row execute function public.vendor_area_limit();

-- ---------------------------------------------------------------- tell buyers that Export is open
insert into public.feature_switches (key, enabled, reason) values ('export_open_buyer_notice', false, 'Built off (H18)') on conflict (key) do nothing;

create table public.club_export_buyer_notices (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  sent_by uuid,
  sent_at timestamptz not null default timezone('utc', now())
);
alter table public.club_export_buyer_notices enable row level security;
revoke all on public.club_export_buyer_notices from public, anon, authenticated;
grant all on public.club_export_buyer_notices to service_role;
create policy club_export_buyer_notices_service on public.club_export_buyer_notices for all to service_role using (true) with check (true);

-- Buyers who asked to be told and were not. Somebody who asked for deletion is left out.
create function public.club_export_buyers_to_tell() returns setof uuid
language sql stable security definer set search_path = public as $$
  select w.user_id from public.club_export_watchers w join public.profiles p on p.id = w.user_id
   where p.deletion_requested_at is null and p.deleted_at is null
     and not exists (select 1 from public.club_export_buyer_notices n where n.user_id = w.user_id);
$$;
revoke all on function public.club_export_buyers_to_tell() from public, anon, authenticated;

-- Without p_expected it only counts. With it, it sends, and only if the number is still the one the person confirmed.
create function public.admin_export_open_buyer_notice(p_expected integer default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; v_waiting integer; v_sent integer := 0; v_failed integer := 0; v_link text;
begin
  if auth.uid() is null or not public.staff_has_permission('view_export_interest') then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('club_export_open_buyer_notice'));
  select count(*) into v_waiting from public.club_export_buyers_to_tell();
  if p_expected is not null then
    if not public.feature_on('export_open_buyer_notice') then
      raise exception 'export_notice_off' using errcode = '22023';
    end if;
    if p_expected <> v_waiting or v_waiting = 0 then
      raise exception 'count_changed' using errcode = '22023';
    end if;
    -- The list of products opens only while one of its two switches is on.
    v_link := case when public.club_showcase_on() then '/app/club/export/' else '/app/club/' end;
    for r in select t as user_id from public.club_export_buyers_to_tell() t loop
      begin
        insert into public.club_export_buyer_notices (user_id, sent_by) values (r.user_id, auth.uid());
        perform public.notify(r.user_id::text, 'buyer', 'club.notice',
          jsonb_build_object('title', 'Ivy Club Export is open', 'body', 'You asked us to tell you when Export opens. Open Ivy Club to see the products.'),
          v_link, 'club.export_open_buyer:' || r.user_id::text);
        v_sent := v_sent + 1;
      exception when others then
        -- The line for this person is undone with the message, so a second try reaches them.
        v_failed := v_failed + 1;
      end;
    end loop;
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, 'export_open_buyer_notice_sent', 'club_export_buyer_notices', null, jsonb_build_object('sent', v_sent, 'failed', v_failed));
  end if;
  return jsonb_build_object('on', public.feature_on('export_open_buyer_notice'), 'waiting', v_waiting - v_sent, 'sent', v_sent, 'failed', v_failed,
    'told', (select count(*) from public.club_export_buyer_notices));
end;
$$;
revoke all on function public.admin_export_open_buyer_notice(integer) from public, anon;
grant execute on function public.admin_export_open_buyer_notice(integer) to authenticated, service_role;

-- ---------------------------------------------------------------- a claim nobody checked yet
-- Only the first text we wrote. Words that staff changed since then are left alone.
update public.club_settings set intro = 'Nigerian suppliers' || substr(intro, length('Verified Nigerian suppliers') + 1)
 where side = 'export' and intro like 'Verified Nigerian suppliers and producers will list goods in bulk,%';
notify pgrst, 'reload schema';
