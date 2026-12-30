-- Takes migration 517 off. The Members list shows the long account id again, and shipments do not list who is interested.
create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('517-down', p_sig, p_pairs);
$$;
drop function if exists public.admin_club_interest(uuid, integer);
select pg_temp.patch('public.admin_club_list(text, jsonb, integer, boolean)', array[
  $a$
         and (nullif(btrim(f ->> 'search'), '') is null or m.user_id = public.person_of_code(f ->> 'search'))) x;$a$, $b$) x;$b$,
  $a$
          'member_code', (select c.code from public.person_codes c where c.kind = 'club' and c.user_id = m.user_id),
          'user_code', (select c.code from public.person_codes c where c.kind = 'user' and c.user_id = m.user_id),
          'name', case when not p_export then public.admin_person_name(m.user_id) end,$a$, '']);
notify pgrst, 'reload schema';
