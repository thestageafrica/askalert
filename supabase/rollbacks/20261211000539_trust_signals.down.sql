-- Undoes 20261211000539_trust_signals.sql.

select public.migration_patch('539', 'public.second_step_state(uuid,uuid,text,boolean)', array[
  $o$when p_password or public.trust_step_up_open(p_user_id) then 'code'$o$, $n$when p_password then 'code'$n$,
  $o$(not enrolled and not p_password and not public.trust_step_up_open(p_user_id))$o$, $n$(not enrolled and not p_password)$n$]);
select public.migration_patch('539', 'public.prize_freeze(uuid)', array[
  $o$  if v_now < public.prize_closes_at(c) + interval '3 days' and exists (select 1 from public.prize_entries e where e.campaign_id = c.id and e.status = 'ACTIVE' and public.trust_held(e.user_id)) then
    perform public.ops_alert('prize_freeze', 'trust_reviews_open');
    return 'reviews_open';
  end if;
  for v_user in select distinct user_id from public.prize_entries where campaign_id = c.id and status = 'ACTIVE' loop$o$, $n$  for v_user in select distinct user_id from public.prize_entries where campaign_id = c.id and status = 'ACTIVE' loop$n$]);
select public.migration_patch('539', 'public.prize_tickets(uuid)', array[
  $o$campaign_id = p_campaign and status = 'ACTIVE' and not public.trust_held(user_id)$o$, $n$campaign_id = p_campaign and status = 'ACTIVE'$n$]);
select public.migration_patch('539', 'public.my_prize(text)', array[
  $o$    'can_enter', public.prize_eligible(v_uid, c), 'under_review', public.trust_held(v_uid),$o$, $n$    'can_enter', public.prize_eligible(v_uid, c),$n$]);
select public.migration_patch('539', 'public.my_plug_track(text)', array[
  $o$'budget_used', coalesce(v_budget, false), 'under_review', public.trust_held(v_uid),$o$, $n$'budget_used', coalesce(v_budget, false),$n$]);
select public.migration_patch('539', 'public.plug_reward_vest(uuid)', array[
  $o$  if w.id is null or public.trust_waits(w.user_id, 'plug') then return; end if;$o$, $n$  if w.id is null then return; end if;$n$]);
do $$
begin
  perform cron.unschedule('askalert-trust-run');
  perform cron.unschedule('askalert-trust-cleanup');
exception when others then
  raise notice 'pg_cron unschedule skipped: %', sqlerrm;
end;
$$;
drop trigger if exists trust_note on public.payouts;
drop trigger if exists trust_note on public.prize_entries;
drop trigger if exists trust_note on public.plug_rewards;
drop trigger if exists trust_note on public.plug_referrals;
drop trigger if exists trust_note on public.vendor_bank_accounts;
drop trigger if exists trust_note on public.payments;
drop trigger if exists trust_note on public.verified_phones;
-- The signals, flags and holds are deleted. Rewards that waited open by themselves at the next look, with the same amount.
drop function if exists public.trust_cleanup();
drop function if exists public.admin_trust_unsafe(uuid, text);
drop function if exists public.admin_save_trust_retention(integer, integer, text);
drop function if exists public.admin_save_trust_rule(text, integer, integer, text, integer, text, boolean, text);
drop function if exists public.admin_trust_settings();
drop function if exists public.admin_trust_person(uuid);
drop function if exists public.admin_trust_decide(uuid, text, text, integer);
drop function if exists public.admin_trust_flag(uuid);
drop function if exists public.admin_trust_center(text, text, text, integer);
drop function if exists public.trust_would(public.trust_flags);
drop function if exists public.trust_mask_ip(inet);
drop function if exists public.trust_staff(boolean);
drop function if exists public.trust_ip_blocked(text);
drop function if exists public.trust_step_up_open(uuid);
drop function if exists public.trust_waits(uuid, text);
drop function if exists public.trust_held(uuid);
drop function if exists public.trust_run();
drop function if exists public.trust_check_person(uuid);
drop function if exists public.trust_flag(text, text, uuid[], jsonb, integer, text);
drop function if exists public.trust_apply(uuid);
drop function if exists public.trust_strong(uuid, uuid);
drop function if exists public.trust_linked(uuid);
drop function if exists public.trust_is_safe(text, text);
drop function if exists public.trust_bank_note(uuid, text);
drop function if exists public.trust_note_row();
drop function if exists public.trust_note_own(text, uuid);
drop function if exists public.trust_note(text, uuid, text, text, text, jsonb);
drop function if exists public.trust_net(inet);
drop function if exists public.trust_days(text, integer);
drop table if exists public.trust_step_ups;
drop table if exists public.trust_blocks;
drop table if exists public.trust_holds;
drop table if exists public.trust_safe;
drop table if exists public.trust_flag_people;
drop table if exists public.trust_flags;
drop table if exists public.trust_rules;
drop table if exists public.trust_banks;
drop table if exists public.trust_events;
delete from public.app_settings where key in ('trust.retention', 'trust.last_run');
delete from public.feature_switches where key in ('trust_enabled', 'trust_enforce', 'trust_auto_suspend');
