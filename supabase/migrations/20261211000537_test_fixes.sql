-- Fixes from the 31 December test.
-- 1. Four functions changed a one-row table with no WHERE. Supabase refuses that for every call from the app ("UPDATE requires a WHERE clause"),
--    so no Channel or Community link could be saved, and a Plug page could fail when the reward budget ran short or a reward was taken back.
-- 2. A Channel or group link is taken as WhatsApp gives it: spaces around it and anything after ? or # are cut off before the check.
-- 3. The Plug invite names no city. {area} is optional and comes from one platform setting, empty at first.
-- 4. "Asked 1 vendor", and no page offers to widen a search a buyer cannot widen.
-- No amount, reward or budget changes.
-- Down: supabase/rollbacks/20261211000537_test_fixes.down.sql

select public.migration_patch('537', 'public.admin_save_channel_setting(text, text, text)', array[
  $o$  if p_key = 'channel_link' then
    if v_value <> ''$o$, $n$  if p_key in ('channel_link', 'community_link') then
    v_value := regexp_replace(regexp_replace(v_value, '[[:space:]\u00A0\u200B-\u200F\u2060\uFEFF]', '', 'g'), '[?#].*$', '');
  end if;
  if p_key = 'channel_link' then
    if v_value <> ''$n$,
  $o$invite_text = case when p_key = 'invite_text' then v_value else invite_text end, updated_at = now();$o$,
  $n$invite_text = case when p_key = 'invite_text' then v_value else invite_text end, updated_at = now() where id;$n$]);
select public.migration_patch('537', 'public.plug_reward_open(uuid, text, integer, text, integer, integer, uuid, timestamptz)', array[
  $o$update public.plug_budget set short_since = v_now;$o$, $n$update public.plug_budget set short_since = v_now where short_since is null;$n$]);
select public.migration_patch('537', 'public.plug_reward_take_back(uuid)', array[
  $o$update public.plug_budget set spent_minor = greatest(spent_minor - v_back, 0), updated_at = v_now;$o$,
  $n$update public.plug_budget set spent_minor = greatest(spent_minor - v_back, 0), updated_at = v_now where id = 'default';$n$]);
select public.migration_patch('537', 'public.schedule_runs_note()', array[
  $o$(select max(runid) + 1 from fresh), 0))$q$;$o$, $n$(select max(runid) + 1 from fresh), 0)) where true$q$;$n$]);

-- The words as staff wrote them, and as people share them. {area} and the "in" before it go when no area is set.
create function public.plug_share_words() returns text language sql stable security definer set search_path to 'public' as $$
  select coalesce((select value ->> 'text' from public.app_settings where key = 'plug.share_text'),
    'Join me on AskAlert to find trusted vendors and get quotes fast. Use my code {code} or this link: {link}');
$$;
create function public.platform_area_name() returns text language sql stable security definer set search_path to 'public' as $$
  select coalesce((select value ->> 'name' from public.app_settings where key = 'platform.area_name'), '');
$$;
create or replace function public.plug_share_text() returns text language sql stable security definer set search_path to 'public' as $$
  select case when public.platform_area_name() = '' then regexp_replace(public.plug_share_words(), '(\s+(in|around|near|across|for))?\s*\{area\}', '', 'gi')
              else replace(public.plug_share_words(), '{area}', public.platform_area_name()) end;
$$;
create or replace function public.admin_plug_share_text() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object('text', public.plug_share_words(), 'area', public.platform_area_name(), 'shown', public.plug_share_text());
end;
$$;
create function public.admin_save_platform_area(p_name text, p_reason text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_name text := btrim(coalesce(p_name, '')); v_reason text := left(btrim(coalesce(p_reason, '')), 300); v_old text := public.platform_area_name();
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if length(v_reason) < 10 then raise exception 'reason_required' using errcode = '22023'; end if;
  if v_name <> '' and v_name !~ '^[[:alpha:]][[:alpha:] ''.,-]{1,59}$' then raise exception 'area_name_invalid' using errcode = '22023'; end if;
  insert into public.app_settings (key, value) values ('platform.area_name', jsonb_build_object('name', v_name)) on conflict (key) do update set value = excluded.value;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'platform_area_changed', 'app_settings', null, jsonb_build_object('old', v_old, 'new', v_name, 'reason', v_reason));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.plug_share_words(), public.platform_area_name(), public.plug_share_text(), public.admin_plug_share_text(), public.admin_save_platform_area(text, text) from public, anon, authenticated;
grant execute on function public.admin_plug_share_text(), public.admin_save_platform_area(text, text) to authenticated;

-- One place for "1 vendor" and "2 vendors".
create function public.count_words(p_n bigint, p_one text, p_many text default null) returns text language sql immutable set search_path to 'public' as $$
  select coalesce(p_n, 0)::text || ' ' || case when coalesce(p_n, 0) = 1 then p_one else coalesce(p_many, p_one || 's') end;
$$;
revoke all on function public.count_words(bigint, text, text) from public, anon, authenticated;

select public.migration_patch('537', 'public.buyer_list_request_timeline_pre97(uuid)', array[
  $o$v_quotes::text || ' quotes ready'$o$, $n$public.count_words(v_quotes, 'quote') || ' ready'$n$,
  $o$'Asked ' || v_contacted::text || ' vendors'$o$, $n$'Asked ' || public.count_words(v_contacted, 'vendor')$n$,
  $o$'Usually 1 to 2 hours in Lekki.'$o$, $n$'Usually 1 to 2 hours.'$n$,
  $o$'next_action', 'Wait, or widen the search if it takes too long',
      'next_action_kind', 'widen'$o$, $n$'next_action', 'Wait. We will tell you when a quote arrives',
      'next_action_kind', 'wait'$n$]);
select public.migration_patch('537', 'public.buyer_milestone_copy_base_pre132(text)', array[
  $o$No quotes yet. You can widen the search, wait a bit longer, or edit your ask.$o$, $n$No quotes yet. You can wait a bit longer or edit your request.$n$]);
select public.migration_patch('537', 'public.request_run_nudge(uuid)', array[
  $o$No quotes yet. You can edit your request or widen the area.$o$, $n$No quotes yet. You can wait a bit longer or edit your request.$n$]);
select public.migration_patch('537', 'public.desk_check_sla()', array[
  $o$'A human request has waited about ' || floor(v_wait_min)::text || ' minutes.'$o$, $n$'A human request has waited about ' || public.count_words(floor(v_wait_min)::bigint, 'minute') || '.'$n$,
  $o$'A human request has waited about ' || floor(v_wait_min)::text || ' minutes. Please reply.'$o$, $n$'A human request has waited about ' || public.count_words(floor(v_wait_min)::bigint, 'minute') || '. Please reply.'$n$]);
select public.migration_patch('537', 'public.admin_publish_plan(text, integer, integer, jsonb, text)', array[
  $o$'\d+ requests', coalesce(v_limits ->> 'requestsPerMonth', '0') || ' requests')$o$, $n$'\d+ requests?', public.count_words(coalesce((v_limits ->> 'requestsPerMonth')::bigint, 0), 'request'))$n$]);
select public.migration_patch('537', 'public.admin_save_price(text, integer, text)', array[
  $o$'\d+ requests', p_value || ' requests')$o$, $n$'\d+ requests?', public.count_words(p_value, 'request'))$n$]);
select public.migration_patch('537', 'public.health_part(text)', array[
  $o$s.pending_payment_minutes || ' minutes'$o$, $n$public.count_words(s.pending_payment_minutes, 'minute')$n$,
  $o$s.payout_unpaid_days || ' days, '$o$, $n$public.count_words(s.payout_unpaid_days, 'day') || ', '$n$,
  $o$s.payout_settlement_days || ' days'$o$, $n$public.count_words(s.payout_settlement_days, 'day')$n$]);
