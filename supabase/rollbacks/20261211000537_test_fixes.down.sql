-- Undo 537. The missing WHERE words are NOT taken out: without them the server refuses the change, so putting the fault back helps nobody.
-- A saved area name is deleted. Put the older admin app back first.
select public.migration_patch('537', 'public.admin_save_channel_setting(text, text, text)', array[
  $o$  if p_key in ('channel_link', 'community_link') then
    v_value := regexp_replace(regexp_replace(v_value, '[[:space:]\u00A0\u200B-\u200F\u2060\uFEFF]', '', 'g'), '[?#].*$', '');
  end if;
  if p_key = 'channel_link' then$o$, $n$  if p_key = 'channel_link' then$n$]);
create or replace function public.plug_share_text() returns text language sql stable security definer set search_path to 'public' as $$
  select coalesce((select value ->> 'text' from public.app_settings where key = 'plug.share_text'),
    'Join me on AskAlert to find trusted vendors in Lekki and get quotes fast. Use my code {code} or this link: {link}');
$$;
create or replace function public.admin_plug_share_text() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object('text', public.plug_share_text());
end;
$$;
drop function public.admin_save_platform_area(text, text), public.platform_area_name(), public.plug_share_words();
delete from public.app_settings where key = 'platform.area_name';
select public.migration_patch('537', 'public.buyer_list_request_timeline_pre97(uuid)', array[
  $o$public.count_words(v_quotes, 'quote') || ' ready'$o$, $n$v_quotes::text || ' quotes ready'$n$,
  $o$'Asked ' || public.count_words(v_contacted, 'vendor')$o$, $n$'Asked ' || v_contacted::text || ' vendors'$n$,
  $o$'Usually 1 to 2 hours.'$o$, $n$'Usually 1 to 2 hours in Lekki.'$n$,
  $o$'next_action', 'Wait. We will tell you when a quote arrives',
      'next_action_kind', 'wait'$o$, $n$'next_action', 'Wait, or widen the search if it takes too long',
      'next_action_kind', 'widen'$n$]);
select public.migration_patch('537', 'public.buyer_milestone_copy_base_pre132(text)', array[
  $o$No quotes yet. You can wait a bit longer or edit your request.$o$, $n$No quotes yet. You can widen the search, wait a bit longer, or edit your ask.$n$]);
select public.migration_patch('537', 'public.request_run_nudge(uuid)', array[
  $o$No quotes yet. You can wait a bit longer or edit your request.$o$, $n$No quotes yet. You can edit your request or widen the area.$n$]);
select public.migration_patch('537', 'public.desk_check_sla()', array[
  $o$'A human request has waited about ' || public.count_words(floor(v_wait_min)::bigint, 'minute') || '.'$o$, $n$'A human request has waited about ' || floor(v_wait_min)::text || ' minutes.'$n$,
  $o$'A human request has waited about ' || public.count_words(floor(v_wait_min)::bigint, 'minute') || '. Please reply.'$o$, $n$'A human request has waited about ' || floor(v_wait_min)::text || ' minutes. Please reply.'$n$]);
select public.migration_patch('537', 'public.admin_publish_plan(text, integer, integer, jsonb, text)', array[
  $o$'\d+ requests?', public.count_words(coalesce((v_limits ->> 'requestsPerMonth')::bigint, 0), 'request'))$o$, $n$'\d+ requests', coalesce(v_limits ->> 'requestsPerMonth', '0') || ' requests')$n$]);
select public.migration_patch('537', 'public.admin_save_price(text, integer, text)', array[
  $o$'\d+ requests?', public.count_words(p_value, 'request'))$o$, $n$'\d+ requests', p_value || ' requests')$n$]);
select public.migration_patch('537', 'public.health_part(text)', array[
  $o$public.count_words(s.pending_payment_minutes, 'minute')$o$, $n$s.pending_payment_minutes || ' minutes'$n$,
  $o$public.count_words(s.payout_unpaid_days, 'day') || ', '$o$, $n$s.payout_unpaid_days || ' days, '$n$,
  $o$public.count_words(s.payout_settlement_days, 'day')$o$, $n$s.payout_settlement_days || ' days'$n$]);
drop function public.count_words(bigint, text, text);
