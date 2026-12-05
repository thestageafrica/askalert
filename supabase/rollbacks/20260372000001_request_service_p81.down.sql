-- Rolls back supabase/migrations/20260372000001_request_service_p81.sql.
-- Run only if the Prompt 81 migration was applied and nothing depends on request_create yet.
-- Deletes the lifecycle history rows (request_events of the new kinds) and the request_items and
-- request_idempotency data. Existing requests keep their rows, without the new columns.

-- Triggers and the functions behind them
drop trigger if exists missions_follow_lifecycle on public.missions;
drop trigger if exists requests_lifecycle_record on public.requests;
drop trigger if exists requests_lifecycle_guard on public.requests;
drop trigger if exists request_events_append_only on public.request_events;

drop function if exists public.missions_follow_lifecycle();
drop function if exists public.requests_lifecycle_record();
drop function if exists public.requests_lifecycle_guard();
drop function if exists public.request_events_no_change();

-- buyer_create_request: the Prompt 80 version (direct insert, catalog version pinned, mission created)
create or replace function public.buyer_create_request(
  p_category_slug text,
  p_area_slug text,
  p_need_payload jsonb default '{}'::jsonb,
  p_budget_min_minor integer default null,
  p_budget_max_minor integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ref text;
  v_request_id uuid;
  v_mission_id uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_category_slug, ''))) = 0 then
    raise exception 'category_required' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_area_slug, ''))) = 0 then
    raise exception 'area_required' using errcode = '22023';
  end if;

  v_ref := 'ASK-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.requests (
    buyer_user_id,
    category_slug,
    area_slug,
    need_payload,
    budget_min_minor,
    budget_max_minor,
    currency,
    status,
    request_source,
    request_ref,
    catalog_version_id
  )
  values (
    v_uid,
    btrim(p_category_slug),
    btrim(p_area_slug),
    coalesce(p_need_payload, '{}'::jsonb),
    p_budget_min_minor,
    p_budget_max_minor,
    'NGN',
    'active',
    'web',
    v_ref,
    public.catalog_p80_current_version_id()
  )
  returning id into v_request_id;

  insert into public.missions (request_id, status, expires_at)
  values (v_request_id, 'SEARCHING', timezone('utc', now()) + interval '48 hours')
  returning id into v_mission_id;

  return jsonb_build_object(
    'request_id', v_request_id,
    'mission_id', v_mission_id,
    'request_ref', v_ref
  );
end;
$$;

revoke all on function public.buyer_create_request(text, text, jsonb, integer, integer) from public, anon;
grant execute on function public.buyer_create_request(text, text, jsonb, integer, integer) to authenticated;

-- request_create and its helpers
drop function if exists public.request_create(text, uuid, uuid, uuid, jsonb, text);
drop function if exists public.request_p81_result(uuid, boolean, boolean);
drop function if exists public.request_p81_minor(jsonb);
drop function if exists public.request_record_event(uuid, text, text, uuid, jsonb);

-- Tables. The item policy uses request_is_owned_by_me, so the function goes after the table.
drop table if exists public.request_idempotency;
drop table if exists public.request_items;
drop function if exists public.request_is_owned_by_me(uuid);
drop table if exists public.request_lifecycle_transitions;
drop function if exists public.request_lifecycle_from_mission(public.mission_status);

-- request_events: drop the new rows, then the Prompt 74 kind list and no channel column
delete from public.request_events
 where kind not in ('nudge', 'widen', 'narrow', 'add_vendor', 'message_buyer', 'cancel', 'reassign_inspection', 'close_unmet');

alter table public.request_events drop constraint if exists request_events_ids_only;
alter table public.request_events drop constraint if exists request_events_channel_check;
alter table public.request_events drop constraint if exists request_events_kind_check;
alter table public.request_events
  add constraint request_events_kind_check check (kind in (
    'nudge', 'widen', 'narrow', 'add_vendor', 'message_buyer', 'cancel', 'reassign_inspection', 'close_unmet'
  ));
alter table public.request_events drop column if exists channel;

-- requests
drop index if exists public.requests_buyer_key_dedupe_idx;
drop index if exists public.requests_lifecycle_idx;
alter table public.requests
  drop column if exists dedupe_key,
  drop column if exists buyer_key,
  drop column if exists lifecycle;

drop type if exists public.request_lifecycle;
