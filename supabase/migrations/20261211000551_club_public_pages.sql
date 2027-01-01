-- 551: Ivy Club Export and Import on the public website, and Export on the buyer home screen. Four switches, all off.
--   * club_public gives a signed-out visitor only what a shop window shows. It names each field, so a new column never appears by itself.
--   * Demonstration items, drafts, hidden shipments and products of a vendor without the needed plan are left out for everybody.
--   * Pictures stay in the private store. A visitor may open only the first three cleaned ones of an item that is on show.
--   * Nothing here changes an amount, a fee or how money moves.
-- Down: supabase/rollbacks/20261211000551_club_public_pages.down.sql

insert into public.feature_switches (key, enabled, reason) values
  ('buyer_home_export_section', false, 'Built off (H17)'), ('public_export_page', false, 'Built off (H17)'),
  ('public_import_page', false, 'Built off (H17)'), ('public_home_export_import_sections', false, 'Built off (H17)')
on conflict (key) do nothing;

-- The state a Nigerian product comes from, kept with the other details of a product.
select public.migration_patch('551', 'public.club_clean_details(jsonb)', array[$a$('supplier_country', 60), $a$, $a$('supplier_country', 60), ('origin_state', 40), $a$]);

-- People who asked to be told when Export opens. Nothing is sent from here.
create table public.club_export_watchers (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now())
);
alter table public.club_export_watchers enable row level security;
revoke all on public.club_export_watchers from public, anon, authenticated;
grant all on public.club_export_watchers to service_role;
create policy club_export_watchers_service on public.club_export_watchers for all to service_role using (true) with check (true);

select public.migration_patch('551', 'public.club_leave(text)', array[
  'delete from public.club_watchers where user_id = v_uid;', 'delete from public.club_watchers where user_id = v_uid;
    delete from public.club_export_watchers where user_id = v_uid;']);

-- ---------------------------------------------------------------- signed-in buyers
create function public.club_showcase_on() returns boolean
language sql stable security definer set search_path = public as $$
  select public.feature_on('buyer_home_export_section') or public.feature_on('public_export_page');
$$;

-- Who may open an item: as before, and now also a buyer looking at an Export product while that part is on.
create function public.club_item_caller(p_side text) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if p_side = 'export' and v_uid is not null and public.club_showcase_on() and public.club_visible(v_uid) then return v_uid; end if;
  return public.club_caller(p_side);
end;
$$;
select public.migration_patch('551', 'public.club_item(uuid)', array['public.club_caller(coalesce(', 'public.club_item_caller(coalesce(']);
select public.migration_patch('551', 'public.club_wish(uuid,boolean)', array['public.club_caller(coalesce(', 'public.club_item_caller(coalesce(']);

-- The section on the buyer home screen (a few items) and the whole list. The list also opens from the public Export page.
create function public.club_export_showcase(p_limit integer default 6) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not public.club_showcase_on() or not public.club_visible(v_uid) then
    return jsonb_build_object('on', false, 'home', false, 'open', false, 'watching', false, 'total', 0, 'categories', '[]'::jsonb, 'items', '[]'::jsonb);
  end if;
  return (with seen as (select p.* from public.club_products p where p.side = 'export' and public.club_can_see(p, null, v_uid)),
      few as (select * from seen order by created_at desc, id limit least(greatest(coalesce(p_limit, 6), 1), 200))
    select jsonb_build_object('on', true, 'home', public.feature_on('buyer_home_export_section'), 'open', public.feature_on('export_open'),
      'watching', exists (select 1 from public.club_export_watchers where user_id = v_uid), 'total', (select count(*) from seen),
      'categories', (select coalesce(jsonb_agg(c order by c), '[]'::jsonb) from (select distinct category as c from few) x),
      'items', (select coalesce(jsonb_agg(jsonb_build_object('product_id', s.id, 'name', s.name, 'category', s.category, 'origin_state', s.details ->> 'origin_state',
         'min_units', s.min_units, 'unit_label', s.unit_label, 'demo', s.demo, 'cover', public.club_pictures(s.id, null) -> 0) order by s.created_at desc, s.id), '[]'::jsonb) from few s)));
end;
$$;

create function public.club_export_watch(p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.club_item_caller('export');
begin
  if coalesce(p_on, false) then
    insert into public.club_export_watchers (user_id) values (v_uid) on conflict (user_id) do nothing;
  else
    delete from public.club_export_watchers where user_id = v_uid;
  end if;
  return jsonb_build_object('ok', true, 'watching', coalesce(p_on, false));
end;
$$;

-- ---------------------------------------------------------------- signed-out visitors
create function public.club_public_on(p_side text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.feature_on('club_enabled') and (public.feature_on('public_home_export_import_sections')
    or public.feature_on(case p_side when 'export' then 'public_export_page' when 'import' then 'public_import_page' end));
$$;

create function public.club_public_shows(p public.club_products, b public.club_batches) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(p.published and not p.demo and (p.vendor_user_id is null or public.export_allowed(p.vendor_user_id))
    and case p.side when 'export' then b.id is null
      else b.id is not null and not b.hidden and b.state in ('INTEREST', 'GATE_READY', 'PAYMENT_OPEN') and (b.price ->> 'unit_total_minor')::integer > 0 end, false);
$$;

-- The first three, and only ones that passed the check: that step also takes the location data out.
create function public.club_public_pictures(p_product uuid, p_batch uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('path', x ->> 'path', 'small', x ->> 'thumb') order by n), '[]'::jsonb)
    from jsonb_array_elements(public.club_pictures(p_product, p_batch)) with ordinality e(x, n) where n <= 3;
$$;

-- Everything the public pages know. "ref" is the product or the shipment, never a person. Contact details in the text are masked.
create function public.club_public(p_side text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'page', public.club_public_on(p_side) and public.feature_on('public_' || p_side || '_page'),
    'home', public.club_public_on(p_side) and public.feature_on('public_home_export_import_sections'),
    'open', public.feature_on('export_open'),
    'items', case when public.club_public_on(p_side) then coalesce((select jsonb_agg(q.x order by q.at desc, q.x ->> 'ref') from (
      select coalesce(b.created_at, p.created_at) as at, jsonb_build_object('ref', coalesce(b.id, p.id), 'name', public.redact_contact_text(p.name), 'category', p.category,
          'description', public.redact_contact_text(p.description), 'min_order', p.min_units, 'unit', p.unit_label, 'pictures', public.club_public_pictures(p.id, b.id))
        || case when p_side = 'export' then jsonb_build_object('origin_state', p.details ->> 'origin_state')
           else jsonb_build_object('unit_price_minor', (b.price ->> 'unit_total_minor')::integer, 'stage', b.state, 'wanted', public.club_progress(b) -> 'units',
             'total', public.club_progress(b) -> 'target', 'closes_at', public.club_deadline(b) ->> 'at') end as x
        from public.club_products p left join public.club_batches b on b.product_id = p.id and p_side = 'import'
       where p.side = p_side and public.club_public_shows(p, b)
       order by 1 desc, coalesce(b.id, p.id) limit 60) q), '[]'::jsonb) else '[]'::jsonb end);
$$;

create function public.club_public_file(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.club_images i
      left join public.club_batches b on i.owner_kind = 'batch' and b.id = i.owner_id
      join public.club_products p on p.id = case i.owner_kind when 'product' then i.owner_id when 'batch' then b.product_id end
      left join public.club_batches s on p.side = 'import' and s.product_id = p.id and (b.id is null or s.id = b.id)
    where (i.storage_path = p_name or i.thumb_path = p_name) and i.status = 'clean' and i.removed_at is null and public.club_public_on(p.side)
      and public.club_public_shows(p, s) and exists (select 1 from jsonb_array_elements(public.club_public_pictures(p.id, s.id)) x where p_name in (x ->> 'path', x ->> 'small')));
$$;
create policy club_media_public_select on storage.objects for select to anon using (bucket_id = 'club-media' and public.club_public_file(name));

revoke all on function public.club_showcase_on() from public, anon, authenticated;
revoke all on function public.club_item_caller(text) from public, anon, authenticated;
revoke all on function public.club_export_showcase(integer) from public, anon;
revoke all on function public.club_export_watch(boolean) from public, anon;
revoke all on function public.club_public_on(text) from public, anon, authenticated;
revoke all on function public.club_public_shows(public.club_products, public.club_batches) from public, anon, authenticated;
revoke all on function public.club_public_pictures(uuid, uuid) from public, anon, authenticated;
revoke all on function public.club_public(text) from public;
revoke all on function public.club_public_file(text) from public;
grant execute on function public.club_export_showcase(integer), public.club_export_watch(boolean) to authenticated, service_role;
grant execute on function public.club_public(text), public.club_public_file(text) to anon, authenticated, service_role;
