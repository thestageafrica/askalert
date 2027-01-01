-- 550: when Ivy Club Export opens, joining it and showing products there needs a paid vendor plan that is running now.
--   * The rule works only while export_open AND export_requires_plan are on. Both are off, so nothing changes today.
--   * Any vendor plan above the free level counts, whatever its name. A plan that staff gave without a payment does not.
--   * A product is hidden while its vendor has no such plan. It is never changed or deleted, so a renewal shows it again at once.
--   * No price, fee or plan changes. Sending interest stays free and needs no plan.
-- Down: supabase/rollbacks/20261211000550_export_needs_plan.down.sql

insert into public.feature_switches (key, enabled, reason) values
  ('export_requires_plan', false, 'Built off (H16b)'), ('export_open', false, 'Export is not open')
on conflict (key) do nothing;

-- Whose product it is. Empty for the examples that staff show today.
alter table public.club_products add column vendor_user_id uuid references public.profiles(id) on delete cascade,
  add constraint club_products_vendor_export check (vendor_user_id is null or side = 'export');
create index club_products_vendor_idx on public.club_products (vendor_user_id) where vendor_user_id is not null;

create function public.export_rule_on() returns boolean
language sql stable security definer set search_path = public as $$
  select public.feature_on('export_open') and public.feature_on('export_requires_plan');
$$;

-- The same test as person_plan: running, not ended, above the free level. It also asks that the plan was bought, and takes a paid
-- renewal from its first minute, before the hourly job has marked it active.
create function public.export_plan_active(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.subscriptions s join public.plans p on p.id = s.plan_id
    where s.user_id = p_user and s.mode = 'vendor' and s.status in ('active', 'scheduled') and p.ladder_rank > 0 and s.price_paid_minor is not null
      and s.starts_at <= timezone('utc', now()) and s.ends_at > timezone('utc', now()));
$$;

create function public.export_allowed(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select not public.export_rule_on() or public.export_plan_active(p_user);
$$;

-- Every way to put a vendor's product on show passes here. Editing one that is already on show is not stopped: it is only hidden.
create function public.club_export_needs_plan() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.published and new.vendor_user_id is not null
     and (tg_op = 'INSERT' or not old.published or old.vendor_user_id is distinct from new.vendor_user_id)
     and not public.export_allowed(new.vendor_user_id) then
    raise exception 'plan_required' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger club_products_export_plan before insert or update on public.club_products
  for each row when (new.side = 'export') execute function public.club_export_needs_plan();

-- One more sentence in the plan-ending notice, for a vendor with products on Export. Empty for everybody else.
create function public.export_plan_words(p_subscription uuid, p_ended boolean) returns text
language sql stable security definer set search_path = public as $$
  select case when public.export_rule_on() and exists (select 1 from public.subscriptions s join public.club_products c on c.vendor_user_id = s.user_id
      where s.id = p_subscription and s.mode = 'vendor' and s.price_paid_minor is not null and c.side = 'export' and c.published)
    then case when p_ended then ' Renew to show your Export products again.' else ' Your Export products are hidden when it ends.' end else '' end;
$$;

revoke all on function public.export_rule_on() from public, anon, authenticated;
revoke all on function public.export_plan_active(uuid) from public, anon, authenticated;
revoke all on function public.export_allowed(uuid) from public, anon, authenticated;
revoke all on function public.club_export_needs_plan() from public, anon, authenticated;
revoke all on function public.export_plan_words(uuid, boolean) from public, anon, authenticated;

select public.migration_patch('550', 'public.club_can_see(club_products,club_batches,uuid)', array[
  'select p.published and (', 'select p.published and (p.vendor_user_id is null or public.export_allowed(p.vendor_user_id)) and (']);

select public.migration_patch('550', 'public.club_join(text)', array[
  'select join_fee_minor into v_fee', $a$if p_side = 'export' and not public.export_allowed(v_uid) then raise exception 'plan_required' using errcode = '22023'; end if;
  select join_fee_minor into v_fee$a$]);

select public.migration_patch('550', 'public.club_join_code_start(text,text,text)', array[
  $a$raise exception 'already_joined' using errcode = '22023';
  end if;$a$, $a$raise exception 'already_joined' using errcode = '22023';
  end if;
  if p_side = 'export' and not public.export_allowed(v_uid) then raise exception 'plan_required' using errcode = '22023'; end if;$a$]);

-- A plan that ended in the few minutes between the code and the message.
select public.migration_patch('550', 'public.club_join_from_whatsapp(text,text,text,uuid)', array[
  $a$(c.side = 'export' and not exists (select 1 from public.vendor_profiles where user_id = c.user_id))$a$,
  $a$(c.side = 'export' and (not exists (select 1 from public.vendor_profiles where user_id = c.user_id) or not public.export_allowed(c.user_id)))$a$]);

-- In the app and in the email that goes with it. The WhatsApp text stays as it was.
select public.migration_patch('550', 'public.plan_run_reminders(timestamptz,integer)', array[
  $a$'reminder', v_key, v_title, v_body, true)$a$, $a$'reminder', v_key, v_title, v_body || public.export_plan_words(r.id, v_ended), true)$a$]);

select public.migration_patch('550', 'public.my_club(text)', array[
  $a$'level', m.level,$a$, $a$'level', m.level,
    'plan', case when p_side = 'export' then jsonb_build_object('name', public.person_plan(v_uid, 'vendor') ->> 'name', 'active', public.export_plan_active(v_uid),
      'needed', not public.feature_on('export_open') or public.feature_on('export_requires_plan'),
      'hidden', case when public.export_allowed(v_uid) then 0 else (select count(*) from public.club_products where vendor_user_id = v_uid and published) end) end,$a$]);

-- The staff list: who has such a plan now, and a filter for it. The same permission and the same record of every look.
drop function public.admin_export_interest(integer, boolean);
create function public.admin_export_interest(p_page integer default 1, p_export boolean default false, p_plan boolean default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_all boolean := coalesce(p_export, false); v_size integer; v_skip integer; v_total integer; v_rows jsonb;
begin
  if auth.uid() is null or not public.staff_has_permission('view_export_interest') then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  v_size := case when v_all then public.usage_setting('club_export_rows', 2000) else 25 end;
  v_skip := case when v_all then 0 else (greatest(coalesce(p_page, 1), 1) - 1) * v_size end;
  select count(*) into v_total from public.club_export_interest i where p_plan is null or public.export_plan_active(i.user_id) = p_plan;
  select coalesce(jsonb_agg(x.r order by x.at desc, x.user_id, x.role), '[]'::jsonb) into v_rows from (
    select i.consented_at as at, i.user_id, i.role, jsonb_build_object('user_id', i.user_id, 'role', i.role, 'categories', i.categories, 'volume_band', i.volume_band, 'state', i.state,
        'business_name', i.business_name, 'consented_at', i.consented_at, 'vendor_id', v.id,
        'name', coalesce(nullif(btrim(v.business_name), ''), nullif(btrim(v.display_name), ''), nullif(btrim(p.display_name), '')),
        'phone', p.phone_e164, 'email', u.email, 'told_at', n.sent_at, 'plan_active', public.export_plan_active(i.user_id)) as r
      from public.club_export_interest i
      left join public.vendor_profiles v on v.user_id = i.user_id
      left join public.profiles p on p.id = i.user_id
      left join auth.users u on u.id = i.user_id
      left join public.club_export_notices n on n.user_id = i.user_id
     where p_plan is null or public.export_plan_active(i.user_id) = p_plan
     order by i.consented_at desc, i.user_id, i.role limit v_size offset v_skip) x;
  -- Every look, not one in ten minutes: the list has phone numbers and emails. The record says who and how many, never whom.
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, case when v_all then 'export_interest_downloaded' else 'export_interest_opened' end, 'club_export_interest', null,
          jsonb_build_object('rows', jsonb_array_length(v_rows), 'page', case when v_all then null else greatest(coalesce(p_page, 1), 1) end));
  return jsonb_build_object('total', v_total, 'page_size', v_size, 'rows', v_rows);
end;
$$;
revoke all on function public.admin_export_interest(integer, boolean, boolean) from public, anon;
grant execute on function public.admin_export_interest(integer, boolean, boolean) to authenticated, service_role;
