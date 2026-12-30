-- Admin, Ivy Club: the Members list shows the membership ID, the user ID and the name, and finds a member by either ID.
-- The CSV gets the two IDs and still no name. Each shipment lists who is interested. Desk staff only, the same people who can open Users.
-- The price a member chose is shown to a super admin only: until now nobody saw the price of one person.
-- Down: supabase/rollbacks/20261211000517_club_members_and_interest.down.sql

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('517', p_sig, p_pairs);
$$;

select pg_temp.patch('public.admin_club_list(text, jsonb, integer, boolean)', array[
  $a$'level', m.level, 'joined_at', m.joined_at,$a$,
  $b$'level', m.level, 'joined_at', m.joined_at,
          'member_code', (select c.code from public.person_codes c where c.kind = 'club' and c.user_id = m.user_id),
          'user_code', (select c.code from public.person_codes c where c.kind = 'user' and c.user_id = m.user_id),
          'name', case when not p_export then public.admin_person_name(m.user_id) end,$b$,
  $a$and (f ->> 'level' is null or m.level = f ->> 'level')) x;$a$,
  $b$and (f ->> 'level' is null or m.level = f ->> 'level')
         and (nullif(btrim(f ->> 'search'), '') is null or m.user_id = public.person_of_code(f ->> 'search'))) x;$b$]);

/** Who is interested in one shipment, newest first. No phone and no email. The totals are the ones at the top of the shipment. */
create function public.admin_club_interest(p_batch uuid, p_page integer default 1)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_size constant integer := 50; v_super boolean := public.has_admin_role(array['admin_super']);
begin
  perform public.club_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  if not exists (select 1 from public.club_batches where id = p_batch) then raise exception 'item_not_found' using errcode = '22023'; end if;
  perform public.staff_read_record('club_interest', p_batch);
  return jsonb_build_object('page_size', v_size, 'prices', v_super,
    'people', (select count(*) from public.club_interest where batch_id = p_batch and status = 'active'),
    'units', (select coalesce(sum(units), 0) from public.club_interest where batch_id = p_batch and status = 'active'),
    'paid', (select count(*) from public.club_interest i where i.batch_id = p_batch and i.status = 'active' and exists (
               select 1 from public.club_orders o where o.batch_id = p_batch and o.user_id = i.user_id and o.status in ('paid', 'collected'))),
    'rows', coalesce((select jsonb_agg(x.r order by x.at desc, x.user_id) from (
      select i.updated_at as at, i.user_id, jsonb_build_object('user_id', i.user_id, 'name', public.admin_person_name(i.user_id), 'units', i.units, 'at', i.updated_at,
          'member_code', (select c.code from public.person_codes c where c.kind = 'club' and c.user_id = i.user_id),
          'user_code', (select c.code from public.person_codes c where c.kind = 'user' and c.user_id = i.user_id),
          'price_minor', case when v_super then i.ceiling_minor end, 'any_price', i.ceiling_minor is null,
          'paid', exists (select 1 from public.club_orders o where o.batch_id = p_batch and o.user_id = i.user_id and o.status in ('paid', 'collected'))) as r
        from public.club_interest i where i.batch_id = p_batch and i.status = 'active'
       order by i.updated_at desc, i.user_id limit v_size offset (greatest(coalesce(p_page, 1), 1) - 1) * v_size) x), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_club_interest(uuid, integer) from public, anon;
grant execute on function public.admin_club_interest(uuid, integer) to authenticated;

notify pgrst, 'reload schema';
