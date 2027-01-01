-- Undoes 20261211000538_account_states.sql.

select public.migration_patch('538', 'public.plan_claim_emails(integer)', array[
  $o$kind in ('receipt', 'account') or$o$, $n$kind = 'receipt' or$n$]);
select public.migration_patch('538', 'public.whatsapp_relay_inbound(uuid, text, text, uuid)', array[
  $o$'chat_sender_paused', 'feature_paused', 'account_paused') then sqlerrm$o$, $n$'chat_sender_paused') then sqlerrm$n$]);
select public.migration_patch('538', 'public.my_prize_free_entry(uuid, boolean, integer)', array[
  $o$  perform public.account_guard(v_uid, 'prize');
  if not public.prize_eligible(v_uid, c) then$o$, $n$  if not public.prize_eligible(v_uid, c) then$n$]);
select public.migration_patch('538', 'public.prize_refresh(uuid, uuid, boolean)', array[
  $o$  if p_final or not v_ok or not public.account_allows(p_user, 'prize') then return; end if;$o$, $n$  if p_final or not v_ok then return; end if;$n$]);
select public.migration_patch('538', 'public.plug_attach(uuid, plug_codes, text, text, uuid)', array[
  $o$p_code.user_id = p_user or not public.account_allows(p_user, 'plug') or not public.account_allows(p_code.user_id, 'plug') then return 'invalid'$o$, $n$p_code.user_id = p_user then return 'invalid'$n$]);
select public.migration_patch('538', 'public.plug_caller(text)', array[
  $o$  perform public.account_guard(v_uid, 'plug');
  return v_uid;$o$, $n$  return v_uid;$n$]);
alter function public.plug_caller(text) stable;
alter function public.my_plug_banner(text) stable;
select public.migration_patch('538', 'public.supply_hard_stops(uuid, uuid)', array[
  $o$case when vp.status = 'suspended' or not public.account_vendor_open(vp.user_id) then$o$, $n$case when vp.status = 'suspended' then$n$]);
select public.migration_patch('538', 'public.create_vendor_lead(uuid, uuid, text, jsonb, uuid, uuid, timestamp with time zone)', array[
  $o$vp.status::text = 'approved' and public.account_vendor_open(vp.user_id)$o$, $n$vp.status::text = 'approved'$n$]);
select public.migration_patch('538', 'public.request_run_matching(uuid)', array[
  $o$     where vp.status = 'approved' and public.account_vendor_open(vp.user_id)
       and v_r.category_slug$o$, $n$     where vp.status = 'approved'
       and v_r.category_slug$n$]);
select public.migration_patch('538', 'public.direct_vendor_open(uuid, uuid)', array[
  $o$v.status = 'approved' and public.account_vendor_open(v.user_id)$o$, $n$v.status = 'approved'$n$]);
select public.migration_patch('538', 'public.ask_vendor_open(uuid, uuid)', array[
  $o$v.status = 'approved' and public.account_vendor_open(v.user_id)$o$, $n$v.status = 'approved'$n$]);
select public.migration_patch('538', 'public.request_second_step()', array[
  $o$'/rpc/admin_accept_invitation', '/rpc/my_account_state', '/rpc/my_appeal_send') then$o$, $n$'/rpc/admin_accept_invitation') then$n$]);
select public.migration_patch('538', 'public.second_step_state(uuid, uuid, text, boolean)', array[
  $o$when frozen then 'frozen' when stopped then 'account'$o$, $n$when frozen then 'frozen'$n$,
  $o$'ok', not frozen and not stopped and ($o$, $n$'ok', not frozen and ($n$,
  $o$as frozen, public.account_is_blocked(p_user_id) as stopped)$o$, $n$as frozen)$n$]);
do $$
begin
  perform cron.unschedule('askalert-account-cleanup');
exception when others then
  raise notice 'pg_cron unschedule skipped: %', sqlerrm;
end;
$$;
drop trigger if exists account_payout_guard on public.payouts;
drop trigger if exists account_guard on public.reviews;
drop trigger if exists account_guard on public.quotes;
drop trigger if exists account_guard on public.request_direct_vendors;
drop trigger if exists account_guard on public.vendor_portfolio;
drop trigger if exists account_guard on public.message_media;
drop trigger if exists account_guard on public.chat_attachments;
drop trigger if exists account_guard on public.messages;
drop trigger if exists account_guard on public.requests;
drop policy if exists appeal_photos_send on storage.objects;
drop policy if exists appeal_photos_staff on storage.objects;
drop policy if exists second_step_required on storage.objects;
create policy second_step_required on storage.objects as restrictive for all to authenticated
  using (public.second_step_ok()) with check (public.second_step_ok());
-- The bucket stays while it holds photos: files are removed in the dashboard first, never by SQL.
delete from storage.buckets b where b.id = 'appeal-photos' and not exists (select 1 from storage.objects o where o.bucket_id = 'appeal-photos');
drop function if exists public.account_cleanup();
drop function if exists public.account_whatsapp_check(uuid);
drop function if exists public.admin_set_account_preview(boolean, text);
drop function if exists public.admin_account_mode();
drop function if exists public.admin_decide_appeal(uuid, boolean, text, text);
drop function if exists public.admin_appeals(text);
drop function if exists public.account_actor(uuid);
drop function if exists public.admin_account_view(uuid);
drop function if exists public.admin_account_payouts(uuid, boolean, text);
drop function if exists public.admin_lift_restriction(uuid, text);
drop function if exists public.admin_account_action(uuid, text, text, text, integer, text[], text);
drop function if exists public.account_act(uuid, text, text[], text, text, text, timestamptz, uuid);
drop function if exists public.account_tell(uuid, text, text, text);
drop function if exists public.account_staff_check(uuid, text, timestamptz);
drop function if exists public.appeal_photo_ok(text);
drop function if exists public.my_appeal_send(uuid, text, text[]);
drop function if exists public.my_account_state();
drop function if exists public.account_vendor_open(uuid);
drop function if exists public.account_payout_guard();
drop function if exists public.account_payouts_wait(uuid);
drop function if exists public.account_guard_row();
drop function if exists public.account_guard(uuid, text);
drop function if exists public.account_allows(uuid, text);
drop function if exists public.account_reason_word(text);
drop function if exists public.account_feature_word(text);
drop function if exists public.account_feature_until(uuid, text);
drop function if exists public.account_is_blocked(uuid);
drop function if exists public.account_state(uuid);
drop function if exists public.account_mode();
drop table if exists public.account_whatsapp_notices;
drop table if exists public.account_would_block;
drop table if exists public.account_appeals;
drop table if exists public.account_actions;
drop table if exists public.account_restrictions;
drop table if exists public.account_states;
delete from public.notifications where event_type = 'account.notice';
delete from public.notification_templates where event_key = 'account.notice';
delete from public.app_settings where key = 'account.enforcement_preview';
delete from public.feature_switches where key = 'account_enforcement';
delete from public.plan_notices where kind = 'account';
alter table public.plan_notices drop constraint plan_notices_kind_check;
alter table public.plan_notices add constraint plan_notices_kind_check check (kind in ('reminder', 'nudge', 'receipt', 'recruiter'));
