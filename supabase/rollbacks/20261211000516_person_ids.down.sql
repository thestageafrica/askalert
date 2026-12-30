-- Takes migration 516 off. Every ID is lost with its table: putting the migration back gives everybody a NEW one. Export person_codes first
-- if anyone has already been told their ID.
create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('516-down', p_sig, p_pairs);
$$;
select pg_temp.patch('public.admin_payment_has_code(uuid, text)', array[
  $a$
       or public.person_of_code(p_like) in (p.buyer_user_id, (select v.user_id from public.vendor_profiles v where v.id = p.vendor_profile_id))$a$, '']);
select pg_temp.patch('public.admin_list_users_unrecorded(text)', array[$a$      or p.id = public.person_of_code(p_query)
$a$, '']);
select pg_temp.patch('public.admin_recruiter_rewards(text)', array[$a$'recruiter', p.user_code,$a$, $b$'recruiter', p.public_code,$b$]);
select pg_temp.patch('public.admin_club_groups(text)', array[$a$'code', p.user_code, 'left_at'$a$, $b$'code', p.public_code, 'left_at'$b$]);
select pg_temp.patch('public.record_code(uuid)', array[
  $a$(select user_code from public.profiles where id = p_id)$a$, $b$(select public_code from public.profiles where id = p_id)$b$]);
drop trigger if exists zz_club_member_code on public.club_members;
drop trigger if exists zz_profile_user_code on public.profiles;
alter table public.profiles drop column if exists user_code;
drop function if exists public.admin_find_by_id(text), public.admin_record_people(uuid[]), public.my_person_ids(), public.person_of_code(text), public.club_member_code(), public.profile_user_code(),
  public.give_person_code(text, uuid), public.person_code_letters(integer);
drop table if exists public.person_codes;
drop function if exists public.person_codes_keep(), public.person_code_key(text);
notify pgrst, 'reload schema';
