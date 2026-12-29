-- Down for 20261211000490_plug_abuse_controls.sql. 491 comes off first. Open reviews and card marks are lost; friends under review are let go.
select public.migration_patch('490 down', 'public.plug_steps(uuid, text)', array[
  $a$where referrer_user_id = p_user and referrer_mode = p_mode and not review_flag)$a$,
  $a$where referrer_user_id = p_user and referrer_mode = p_mode)$a$]);
select public.migration_patch('490 down', 'public.plug_refresh(uuid, text)', array[
  $a$w.status in ('VESTED', 'USED') and s.needs <> 'self' and case s.needs when 'active' then v_all_active else v_all_cleared end < s.friends) then
$a$,
  $a$w.status in ('VESTED', 'USED') and s.needs <> 'self') then
$a$,
  $a$           and (s.needs = 'active' and r.status = 'VERIFIED' and public.plug_has_activity(r.invitee_user_id) or s.needs = 'cleared' and r.status = 'FIRST_JOB_PAID'
             or r.review_flag and (r.status = 'CLEARED' or s.needs = 'active' and r.status in ('ACTIVE', 'FIRST_JOB_PAID')))) x
$a$,
  $a$           and (s.needs = 'active' and r.status = 'VERIFIED' and public.plug_has_activity(r.invitee_user_id) or s.needs = 'cleared' and r.status = 'FIRST_JOB_PAID')) x
$a$,
  $a$where s.needs <> 'self' and not r.review_flag and r.referrer_user_id = p_user and r.referrer_mode = p_mode
$a$,
  $a$where s.needs <> 'self' and r.referrer_user_id = p_user and r.referrer_mode = p_mode
$a$,
  $a$count(*) filter (where status in ('ACTIVE', 'FIRST_JOB_PAID', 'CLEARED') and not review_flag), count(*) filter (where status = 'CLEARED' and not review_flag),
         count(*) filter (where status in ('ACTIVE', 'FIRST_JOB_PAID', 'CLEARED')), count(*) filter (where status = 'CLEARED')
    into t.joined_count, t.active_count, t.cleared_count, v_all_active, v_all_cleared
$a$,
  $a$count(*) filter (where status in ('ACTIVE', 'FIRST_JOB_PAID', 'CLEARED')), count(*) filter (where status = 'CLEARED')
    into t.joined_count, t.active_count, t.cleared_count
$a$,
  $a$v_first boolean; v_step integer; v_all_active integer; v_all_cleared integer;$a$,
  $a$v_first boolean; v_step integer;$a$]);
select public.migration_patch('490 down', 'public.plug_job(uuid, uuid)', array[
  $a$     where p_user in (k.buyer_user_id, k.vendor_user_id)
       and (k.vendor_user_id = p_user or not exists (select 1 from public.plug_referrals g where g.invitee_user_id = p_user and g.mode_of_signup = 'vendor'))
       and (p_booking is null$a$,
  $a$     where p_user in (k.buyer_user_id, k.vendor_user_id) and (p_booking is null$a$]);
select public.migration_patch('490 down', 'public.plug_has_activity(uuid)', array[
  $a$status::text not in ('draft', 'needs_clarification', 'waiting_for_account')));$a$,
  $a$status::text not in ('draft', 'needs_clarification', 'waiting_for_account'));$a$,
  $a$  select (not exists (select 1 from public.plug_referrals where invitee_user_id = p_user and mode_of_signup = 'vendor')
          or exists (select 1 from public.vendor_profiles where user_id = p_user and status = 'approved'))
     and (exists (select 1 from public.bookings where p_user in (buyer_user_id, vendor_user_id) and current_stage not in ('cancelled', 'expired'))
$a$,
  $a$  select exists (select 1 from public.bookings where p_user in (buyer_user_id, vendor_user_id) and current_stage not in ('cancelled', 'expired'))
$a$]);
select public.migration_patch('490 down', 'public.plug_check(uuid)', array[
  $a$  if v_on and public.plug_watch(r.id) then r.review_flag := true; end if;

  if r.status = 'JOINED' and v_on and not r.review_flag then
$a$,
  $a$  if r.status = 'JOINED' and v_on and not r.review_flag then
$a$]);
select public.migration_patch('490 down', 'public.plug_attach(uuid, public.plug_codes, text, text, uuid)', array[
  $a$  if exists (select 1 from public.plug_referrals where invitee_user_id = p_code.user_id and referrer_user_id = p_user and status not in ('INVITED', 'REJECTED')) then return 'invalid'; end if;
  perform pg_advisory_xact_lock(hashtext('plug_attach:' || p_user::text));
$a$,
  $a$  perform pg_advisory_xact_lock(hashtext('plug_attach:' || p_user::text));
$a$]);
update public.plug_referrals set review_flag = false, review_reason_code = null where review_flag;
drop function public.admin_plug_review(uuid, boolean, text);
drop function public.plug_watch(uuid);
drop function public.plug_marks(uuid);
drop function public.plug_note_card(text, text);
drop table public.plug_card_marks;
drop table public.plug_reviews;
delete from public.price_settings where key in ('plug_burst_count', 'plug_burst_minutes');
notify pgrst, 'reload schema';
