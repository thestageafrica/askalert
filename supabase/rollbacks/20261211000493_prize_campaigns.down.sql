-- Down for 20261211000493_prize_campaigns.sql. 494 comes off first. Every campaign, entry, draw and sign-off is lost.
select public.migration_patch('493 down', 'public.club_image_visible(public.club_images)', array[
  $a$  if i.owner_kind = 'prize' then
    return i.status = 'clean' and public.feature_on('prize_draw_enabled') and exists (select 1 from public.prize_campaigns where id = i.owner_id and status not in ('DRAFT', 'CANCELLED'));
  end if;
  return i.status = 'clean' and public.club_visible(auth.uid()) and case i.owner_kind$a$,
  $a$  return i.status = 'clean' and public.club_visible(auth.uid()) and case i.owner_kind$a$]);
select public.migration_patch('493 down', 'public.club_image_owner(text, uuid)', array[
  $a$    when 'prize' then public.has_admin_role(array['admin_super']) and exists (select 1 from public.prize_campaigns where id = p_owner and status = 'DRAFT')
    when 'prize_proof' then public.has_admin_role(array['admin_super', 'admin_operations']) and exists (select 1 from public.prize_winners where id = p_owner and status = 'VERIFIED')
    when 'request' then public.club_visible(auth.uid())$a$,
  $a$    when 'request' then public.club_visible(auth.uid())$a$]);
delete from public.club_images where owner_kind in ('prize', 'prize_proof');
alter table public.club_images drop constraint club_images_owner_kind_check;
alter table public.club_images add constraint club_images_owner_kind_check check (owner_kind in ('request', 'product', 'batch', 'review', 'claim'));
drop trigger if exists prize_switch_guard on public.feature_switches;
delete from public.feature_switches where key = 'prize_draw_enabled';
drop table if exists public.prize_winners, public.prize_draws, public.prize_entry_friends, public.prize_entries, public.prize_consents, public.prize_seeds, public.prize_campaigns, public.legal_signoffs;
drop function if exists public.prize_keep(), public.prize_switch_guard();
notify pgrst, 'reload schema';
