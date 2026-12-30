-- Down for 20261211000522_person_cards_membership_id.sql. The admin page works without it: it shows the user ID only.
select public.migration_patch('522 down', 'public.admin_person_cards(uuid)', array[
  $a$'user_code', p.user_code, 'club_code', (select c.code from public.person_codes c where c.kind = 'club' and c.user_id = p.id and exists (select 1 from public.club_members m where m.user_id = p.id)), 'old_code'$a$,
  $b$'user_code', p.user_code, 'old_code'$b$]);
