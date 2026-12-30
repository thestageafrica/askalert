-- Takes migration 513 off. Match records and kept leads are deleted with their tables. Leads that were sent stay, without the label.
create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('513-down', p_sig, p_pairs);
$$;
select pg_temp.patch('public.admin_menu_counts()', array[
  $a$from jsonb_each(v_tabs - 'inbox' - 'match') e)$a$,
  $b$from jsonb_each(v_tabs - 'inbox') e)$b$,
  $a$      '/supply', (select count(*) from public.recruit_tasks t where t.status = 'open' and t.owner is null));
    if public.feature_on('manual_match_enabled') and public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
      v_tabs := v_tabs || jsonb_build_object('match', (select count(*) from public.manual_matches m join public.supply_waiting() w on w.request_id = m.request_id where m.first_match_at is null));
    end if;$a$,
  $b$      '/supply', (select count(*) from public.recruit_tasks t where t.status = 'open' and t.owner is null));$b$]);
select pg_temp.patch('public.supply_demand_run()', array[
  $a$  perform public.lead_reservations_run();
  delete from public.supply_rematches where queued_at$a$,
  $b$  delete from public.supply_rematches where queued_at$b$]);
select pg_temp.patch('public.watchdog_run_detectors()', array[
  $a$  v_counts := v_counts || jsonb_build_object('lifecycle_stuck', v_n);
  begin
    v_counts := v_counts || jsonb_build_object('manual_match', public.manual_match_watch());
  exception when others then
    perform public.ops_alert('manual_match_watch', sqlstate);
  end;$a$,
  $b$  v_counts := v_counts || jsonb_build_object('lifecycle_stuck', v_n);$b$]);
select pg_temp.patch('public.admin_demand_board(integer, text, text)', array[
  $a$'bands', x.bands, 'why', public.supply_why_counts(x.category_slug, x.service_slug, x.area_slug, x.week),$a$,
  $b$'bands', x.bands,$b$]);
select pg_temp.patch('public.vendor_get_lead_pre84(uuid)', array[
  $a$  return v_row || jsonb_build_object('buyer_brief', v_brief, 'matched_by_team', (select l.matched_by_team from public.vendor_leads l where l.id = p_lead_id));$a$,
  $b$  return v_row || jsonb_build_object('buyer_brief', v_brief);$b$]);
select pg_temp.patch('public.vendor_list_leads_pre84()', array[
  $a$        'lead_ref', l.lead_ref,
        'matched_by_team', l.matched_by_team,$a$,
  $b$        'lead_ref', l.lead_ref,$b$]);
select pg_temp.patch('public.notification_group_for_pre374(text)', array[
  $a$    when 'match.offer' then 'quotes'
    when 'vendor_offer' then 'quotes' when 'updated_quote' then 'quotes'$a$,
  $b$    when 'vendor_offer' then 'quotes' when 'updated_quote' then 'quotes'$b$]);
select pg_temp.patch('public.push_event_enqueue()', array[
  $a$  -- A lead that staff matched says so in its push.
  if new.event_type = 'vendor_lead' and new.data ->> 'team_match' = 'true' then v_key := 'vendor_team_lead'; end if;
  v_ref := case when new.dedupe_key like$a$,
  $b$  v_ref := case when new.dedupe_key like$b$]);
select pg_temp.patch('public.request_deliver_match_lead_pre41(uuid)', array[
  $a$  if current_setting('askalert.team_match', true) = 'on' and public.usage_setting('match_counts_allowance', 2) = 1 then
    v_wa_allowed := true;
    v_ent := jsonb_build_object('outcome', 'allow', 'reason', 'team_match');
  elsif v_wa_live and v_identity is not null and v_match.vendor_user_id is not null then
    v_ent := public.consume_entitlement($a$,
  $b$  if v_wa_live and v_identity is not null and v_match.vendor_user_id is not null then
    v_ent := public.consume_entitlement($b$,
  $a$      'lead_id', v_lead_id,
      'channel', 'in_app'
    ) || case when current_setting('askalert.team_match', true) = 'on' then jsonb_build_object('team_match', true) else '{}'::jsonb end
  );$a$,
  $b$      'lead_id', v_lead_id,
      'channel', 'in_app'
    )
  );$b$,
  $a$    'vendor_lead',
    case when current_setting('askalert.team_match', true) = 'on' then 'Matched by the AskAlert team' else 'New lead' end,$a$,
  $b$    'vendor_lead',
    'New lead',$b$,
  $a$   where l.vendor_profile_id = v_match.vendor_profile_id
     and (not l.matched_by_team or public.usage_setting('match_counts_allowance', 2) = 2)
     and l.created_at >= date_trunc('day', timezone('utc', now()));
  if v_sent_today >= v_daily_cap and coalesce(current_setting('askalert.team_match', true), '') <> 'on' then$a$,
  $b$   where l.vendor_profile_id = v_match.vendor_profile_id
     and l.created_at >= date_trunc('day', timezone('utc', now()));
  if v_sent_today >= v_daily_cap then$b$]);
drop function if exists public.admin_match_stats(integer), public.lead_reservations_run(), public.admin_reserve_lead(uuid, text, text), public.admin_send_match(uuid, uuid[], text, boolean, text),
  public.admin_match_candidates(uuid, text), public.supply_reasons(uuid, uuid), public.admin_match_queue(), public.buyer_ask_match(uuid, text), public.buyer_match_state(uuid), public.manual_match_watch(),
  public.manual_match_tell_staff(text, text, text, uuid), public.supply_send_team_lead(uuid, uuid), public.supply_why_counts(text, text, text, date), public.supply_why(uuid);
drop table if exists public.lead_reservations, public.manual_matches;
alter table public.vendor_leads drop column if exists matched_by_team;
delete from public.push_event_deliveries where event_key in ('buyer_match_offer', 'staff_match_waiting', 'vendor_team_lead');
delete from public.push_event_allowlist where event_type in ('match.offer', 'staff.match_waiting');
delete from public.notifications where event_type in ('match.offer', 'staff.match_waiting');
delete from public.notification_templates where event_key in ('match.offer', 'staff.match_waiting');
delete from public.price_changes where key in ('match_stale_hours', 'match_buyer_prompt_hours', 'match_deadline_hours', 'match_max_vendors', 'match_counts_allowance', 'reserve_lead_days');
delete from public.price_settings where key in ('match_stale_hours', 'match_buyer_prompt_hours', 'match_deadline_hours', 'match_max_vendors', 'match_counts_allowance', 'reserve_lead_days');
delete from public.feature_switches where key = 'manual_match_enabled';
notify pgrst, 'reload schema';
