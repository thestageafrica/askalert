-- =============================================================================
-- Services that end with the visit (property viewing first).
--  * The viewing fee is the whole charge: no job price step, nothing credited.
--  * Completion needs check-in and the buyer's code; the share always waits for an admin review.
--  * The buyer says it happened or it did not; the second opens a visit case.
--  * Agents need the business verification level before they can offer viewings.
--  * AskAlert's share can be set per service, apart from the general inspection share.
--  * Catalog: the Real estate category, and fee limits for viewings and fridge repair.
-- Down: supabase/rollbacks/20261211000039_viewing_services.down.sql
-- =============================================================================

alter table public.catalog_service_rules
  add column if not exists visit_only boolean not null default false,
  add column if not exists min_vendor_tier text check (min_vendor_tier in ('id', 'business', 'trusted')),
  add column if not exists insp_platform_share_pct numeric(5,2) check (insp_platform_share_pct between 0 and 100),
  add column if not exists insp_platform_min_minor integer check (insp_platform_min_minor >= 0);

alter table public.bookings
  add column if not exists visit_only boolean not null default false,
  add column if not exists viewing_marked_at timestamptz,
  add column if not exists viewing_share_pct numeric(5,2),
  add column if not exists viewing_share_min_minor integer;

-- The rules of the service a request is for, when that service ends with the visit.
create or replace function public.viewing_rules_for_request(p_request_id uuid)
returns public.catalog_service_rules
language sql
stable
security definer
set search_path = public
as $$
  select c.* from public.requests r
    join public.catalog_service_rules c on c.category_slug = r.category_slug and c.visit_only
   where r.id = p_request_id
     and c.service_slug = coalesce(public.quote_service_slug(r.id, null), c.service_slug)
   order by c.service_slug
   limit 1;
$$;
revoke all on function public.viewing_rules_for_request(uuid) from public, anon, authenticated;
grant execute on function public.viewing_rules_for_request(uuid) to service_role;

-- A viewing booking has its own, shorter plan. The share is fixed when the booking is made.
create or replace function public.booking_viewing_setup()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.catalog_service_rules;
begin
  if tg_op = 'INSERT' then
    select * into c from public.viewing_rules_for_request(
      (select m.request_id from public.missions m where m.id = new.mission_id));
    if c.visit_only is true then
      new.visit_only := true;
      new.viewing_share_pct := c.insp_platform_share_pct;
      new.viewing_share_min_minor := c.insp_platform_min_minor;
    end if;
  end if;
  if new.visit_only then
    new.stage_plan := '["request_sent","quotes","vendor_chosen","inspection_fee","visit","done"]'::jsonb;
  end if;
  return new;
end;
$$;
revoke all on function public.booking_viewing_setup() from public, anon, authenticated;
-- Sorts after the default-plan trigger, so this plan wins.
drop trigger if exists zz_booking_viewing_setup on public.bookings;
create trigger zz_booking_viewing_setup before insert or update of stage_plan on public.bookings
  for each row execute function public.booking_viewing_setup();

-- AskAlert's share ------------------------------------------------------------------------------
create or replace function public.booking_split_settings(p_settings jsonb, p_booking_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select p_settings || coalesce(
    (select jsonb_strip_nulls(jsonb_build_object(
              'insp_fee_platform_share_pct', b.viewing_share_pct,
              'insp_fee_platform_min_minor', b.viewing_share_min_minor))
       from public.bookings b where b.id = p_booking_id and b.visit_only), '{}'::jsonb);
$$;
revoke all on function public.booking_split_settings(jsonb, uuid) from public, anon, authenticated;
grant execute on function public.booking_split_settings(jsonb, uuid) to service_role;

-- Every place that works out a booking's split now asks for this booking's settings.
do $$
declare
  r     record;
  v_new text;
  v_n   integer := 0;
begin
  for r in
    select p.proname, pg_get_functiondef(p.oid) as def
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname <> 'split_payment' and p.prosrc like '%split_payment(%'
  loop
    v_new := replace(r.def, 'v_settings := row_to_json(v_rate)::jsonb;',
      'v_settings := public.booking_split_settings(row_to_json(v_rate)::jsonb, v_booking_id);');
    v_new := replace(v_new, 'p_purpose, row_to_json(v_rates)::jsonb',
      'p_purpose, public.booking_split_settings(row_to_json(v_rates)::jsonb, v_b.id)');
    v_new := replace(v_new, 'v_purpose, row_to_json(v_rate)::jsonb',
      'v_purpose, public.booking_split_settings(row_to_json(v_rate)::jsonb, v_b.id)');
    if v_new = r.def then
      raise exception 'split call in % was not updated', r.proname;
    end if;
    execute v_new;
    v_n := v_n + 1;
  end loop;
  if v_n < 4 then
    raise exception 'expected at least four split callers, found %', v_n;
  end if;
end $$;

-- The payout always waits for a review, and never before the booking is over ------------------------
create or replace function public.payout_review_required(p_booking_id uuid, p_vendor_profile_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.booking_policy_settings;
begin
  if exists (select 1 from public.bookings b where b.id = p_booking_id and b.visit_only) then
    return true;
  end if;
  select * into s from public.booking_policy_settings where id = 'default';
  if not s.conditional_payout_release then
    return false;
  end if;
  if s.payout_review_mode = 'manual_all' then
    return true;
  end if;
  if s.payout_review_mode = 'manual_new_vendors' then
    return (select count(*) from public.bookings b
             where b.vendor_profile_id = p_vendor_profile_id and b.current_stage = 'done') < s.new_vendor_jobs;
  end if;
  return cardinality(public.inspection_flags(p_booking_id)) > 0;
end;
$$;
revoke all on function public.payout_review_required(uuid, uuid) from public, anon, authenticated;

alter function public.admin_list_inspection_reviews() rename to admin_list_inspection_reviews_pre39;
revoke all on function public.admin_list_inspection_reviews_pre39() from public, anon, authenticated;
grant execute on function public.admin_list_inspection_reviews_pre39() to service_role;

create or replace function public.admin_list_inspection_reviews()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res jsonb := public.admin_list_inspection_reviews_pre39();
begin
  return v_res || jsonb_build_object('payouts', coalesce((
    select jsonb_agg(x.item || jsonb_build_object('viewing',
             coalesce((select b.visit_only from public.bookings b where b.id = (x.item->>'booking_id')::uuid), false)) order by x.n)
      from jsonb_array_elements(v_res->'payouts') with ordinality as x(item, n)), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_list_inspection_reviews() from public, anon;
grant execute on function public.admin_list_inspection_reviews() to authenticated;

-- Who may offer a viewing -----------------------------------------------------------------------
create or replace function public.quote_vendor_tier_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.catalog_service_rules;
  v_allowed text[];
begin
  if new.status not in ('sent', 'viewed', 'countered') then
    return new;
  end if;
  select * into c from public.viewing_rules_for_request(new.request_id);
  -- There is no job after a viewing, so only the viewing fee can be offered.
  if c.visit_only is true and new.kind <> 'inspection_offer' then
    raise exception 'inspection_offer_required' using errcode = '22023';
  end if;
  if c.min_vendor_tier is null then
    return new;
  end if;
  v_allowed := case c.min_vendor_tier
    when 'id' then array['id', 'business', 'trusted']
    when 'business' then array['business', 'trusted']
    else array['trusted'] end;
  if not exists (select 1 from public.vendor_profiles vp
                  where vp.id = new.vendor_profile_id and vp.verification_tiers::text[] && v_allowed) then
    raise exception 'vendor_tier_required' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.quote_vendor_tier_check() from public, anon, authenticated;
drop trigger if exists zz_quote_vendor_tier on public.quotes;
create trigger zz_quote_vendor_tier before insert or update of status, amount_minor on public.quotes
  for each row execute function public.quote_vendor_tier_check();

-- Completion ------------------------------------------------------------------------------------
insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('viewing_confirm_buyer', null, 'How did the viewing go?', 'Open the booking and tell us if you viewed the property.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('viewing_done_vendor', null, 'The buyer confirmed the viewing', 'Your share is paid after our team reviews it.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('viewing_review_buyer', null, 'Rate the agent', 'Your viewing is complete. Tell other buyers how the agent did.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('viewing_disputed_vendor', null, 'The buyer says the viewing did not happen', 'Our team is checking the check-in record and will contact you. Your payout is paused.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('viewing_disputed_buyer', null, 'We are checking the viewing', 'Our team will check the record and contact you.', '/app/requests/', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;

-- One notice to one side; a notification problem never stops the booking.
create or replace function public.viewing_notify(p_user uuid, p_mode text, p_key text, p_booking_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.notify(p_user::text, p_mode, p_key, jsonb_build_object('booking_id', p_booking_id),
    null, p_key || ':' || p_booking_id::text, p_booking_id::text, null);
exception when others then
  null;
end;
$$;
revoke all on function public.viewing_notify(uuid, text, text, uuid) from public, anon, authenticated;

alter function public.booking_vendor_mark_visit_done(uuid, integer) rename to booking_vendor_mark_visit_done_pre39;
revoke all on function public.booking_vendor_mark_visit_done_pre39(uuid, integer) from public, anon, authenticated;
grant execute on function public.booking_vendor_mark_visit_done_pre39(uuid, integer) to service_role;

create or replace function public.booking_vendor_mark_visit_done(p_booking_id uuid, p_state_version integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.bookings;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or not b.visit_only then
    return public.booking_vendor_mark_visit_done_pre39(p_booking_id, p_state_version);
  end if;
  if b.vendor_user_id is distinct from auth.uid() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if b.current_stage <> 'visit' then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;
  if p_state_version is distinct from b.state_version then
    raise exception 'stale_state_version' using errcode = '40001';
  end if;
  if b.arrival_proof is distinct from 'code' then
    raise exception 'code_required' using errcode = '22023';
  end if;
  if b.viewing_marked_at is null then
    update public.bookings set viewing_marked_at = timezone('utc', now()), state_version = state_version + 1 where id = b.id;
    perform public.booking_write_event(b.id, 'viewing_marked', 'vendor', null, '{}', 'viewing_marked:' || b.id::text);
    perform public.viewing_notify(b.buyer_user_id, 'buyer', 'viewing_confirm_buyer', b.id);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.booking_vendor_mark_visit_done(uuid, integer) from public, anon;
grant execute on function public.booking_vendor_mark_visit_done(uuid, integer) to authenticated, service_role;

create or replace function public.booking_complete_viewing(p_booking_id uuid, p_actor text, p_event text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.bookings;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  perform public.booking_advance_stage(b.id, 'done', p_actor, b.state_version, p_event, null, '{}', p_event || ':' || b.id::text);
  perform public.viewing_notify(b.vendor_user_id, 'vendor', 'viewing_done_vendor', b.id);
  perform public.viewing_notify(b.buyer_user_id, 'buyer', 'viewing_review_buyer', b.id);
end;
$$;
revoke all on function public.booking_complete_viewing(uuid, text, text) from public, anon, authenticated;
grant execute on function public.booking_complete_viewing(uuid, text, text) to service_role;

alter table public.visit_cases drop constraint if exists visit_cases_reason_check;
alter table public.visit_cases add constraint visit_cases_reason_check
  check (reason in ('nobody_checked_in', 'vendor_absent', 'buyer_absent', 'code_missing', 'viewing_disputed'));

create or replace function public.booking_buyer_viewing_result(p_booking_id uuid, p_state_version integer, p_result text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b    public.bookings;
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or b.buyer_user_id is distinct from auth.uid() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if not b.visit_only or b.current_stage <> 'visit' then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;
  if p_state_version is distinct from b.state_version then
    raise exception 'stale_state_version' using errcode = '40001';
  end if;
  if exists (select 1 from public.visit_cases where booking_id = b.id and status = 'open') then
    raise exception 'already_reported' using errcode = '22023';
  end if;

  if p_result = 'viewed' then
    if b.arrival_proof is distinct from 'code' then
      raise exception 'code_required' using errcode = '22023';
    end if;
    perform public.booking_complete_viewing(b.id, 'buyer', 'viewing_confirmed');
  elsif p_result = 'not_happened' then
    if b.arrival_proof is distinct from 'code'
       and (b.visit_scheduled_at is null or b.visit_scheduled_at > timezone('utc', now())) then
      raise exception 'too_early_to_report' using errcode = '22023';
    end if;
    insert into public.visit_cases (booking_id, reason, evidence, recommendation)
    values (b.id, 'viewing_disputed',
      jsonb_build_object('visit_scheduled_at', b.visit_scheduled_at, 'arrived_at', b.arrived_at,
                         'arrival_proof', b.arrival_proof, 'buyer_ready_at', b.buyer_ready_at),
      public.visit_case_recommendation(b.id) || jsonb_build_object('outcome', 'review', 'clear', false,
        'summary', 'The buyer says the viewing did not happen. Check the check-in record and the arrival code, contact both sides and decide.'))
    returning id into v_id;
    update public.payouts set frozen = true where booking_id = b.id and status = 'pending';
    update public.bookings set state_version = state_version + 1 where id = b.id;
    perform public.booking_write_event(b.id, 'visit_case_opened', 'buyer', null,
      jsonb_build_object('reason', 'viewing_disputed'), 'visit_case:' || v_id::text);
    perform public.viewing_notify(b.buyer_user_id, 'buyer', 'viewing_disputed_buyer', b.id);
    perform public.viewing_notify(b.vendor_user_id, 'vendor', 'viewing_disputed_vendor', b.id);
    begin
      perform public.notify_admins('system', 'A buyer says a viewing did not happen',
        'Check the check-in record, contact both sides and decide.', 'booking', b.id::text, '/admin/disputes/',
        'viewing_disputed:' || v_id::text, 'all', null, 'admin_operations');
    exception when others then null;
    end;
  else
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.booking_buyer_viewing_result(uuid, integer, text) from public, anon;
grant execute on function public.booking_buyer_viewing_result(uuid, integer, text) to authenticated;

-- A confirmed code and no answer: the viewing completes after the usual window. The share still waits for review.
create or replace function public.complete_silent_viewings()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  s public.booking_policy_settings;
begin
  select * into s from public.booking_policy_settings where id = 'default';
  for r in
    select b.id from public.bookings b
     where b.visit_only and b.current_stage = 'visit' and b.arrival_proof = 'code'
       and coalesce(b.viewing_marked_at, b.arrived_at) + make_interval(hours => s.job_auto_confirm_hours) <= timezone('utc', now())
       and not exists (select 1 from public.visit_cases c where c.booking_id = b.id and c.status = 'open')
  loop
    begin
      perform public.booking_complete_viewing(r.id, 'system', 'viewing_auto_confirmed');
    exception when others then
      raise warning 'viewing completion failed: %', sqlstate;
    end;
  end loop;
end;
$$;
revoke all on function public.complete_silent_viewings() from public, anon, authenticated;
grant execute on function public.complete_silent_viewings() to service_role;

alter function public.process_booking_timers() rename to process_booking_timers_pre39;
revoke all on function public.process_booking_timers_pre39() from public, anon, authenticated;
grant execute on function public.process_booking_timers_pre39() to service_role;

create or replace function public.process_booking_timers()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.process_booking_timers_pre39();
  perform public.complete_silent_viewings();
end;
$$;
revoke all on function public.process_booking_timers() from public, anon, authenticated;
grant execute on function public.process_booking_timers() to service_role;

-- A disputed viewing is never a clear case, so it cannot be decided with one click.
alter function public.visit_case_recommendation(uuid) rename to visit_case_recommendation_pre39;
revoke all on function public.visit_case_recommendation_pre39(uuid) from public, anon, authenticated;
grant execute on function public.visit_case_recommendation_pre39(uuid) to service_role;

create or replace function public.visit_case_recommendation(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res jsonb;
begin
  v_res := public.visit_case_recommendation_pre39(p_booking_id);
  if exists (select 1 from public.visit_cases c where c.booking_id = p_booking_id and c.status = 'open' and c.reason = 'viewing_disputed') then
    v_res := v_res || jsonb_build_object('outcome', 'review', 'clear', false,
      'summary', 'The buyer says the viewing did not happen. Check the check-in record and the arrival code, contact both sides and decide.');
  end if;
  return v_res;
end;
$$;
revoke all on function public.visit_case_recommendation(uuid) from public, anon, authenticated;
grant execute on function public.visit_case_recommendation(uuid) to service_role;

-- What each side sees ---------------------------------------------------------------------------
alter function public.get_booking_plan(uuid) rename to get_booking_plan_pre39;
revoke all on function public.get_booking_plan_pre39(uuid) from public, anon, authenticated;
grant execute on function public.get_booking_plan_pre39(uuid) to service_role;

create or replace function public.get_booking_plan(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan   jsonb := public.get_booking_plan_pre39(p_booking_id);
  b        public.bookings;
  v_action jsonb;
  v_role   text := v_plan->>'caller_role';
begin
  select * into b from public.bookings where id = p_booking_id;
  if not b.visit_only then
    return v_plan || jsonb_build_object('viewing', false);
  end if;
  v_action := v_plan->'next_action';
  if jsonb_typeof(v_action) = 'object' then
    -- A viewing cannot be skipped.
    if v_action ? 'secondary' then
      v_action := v_action || jsonb_build_object('secondary', coalesce((
        select jsonb_agg(x) from jsonb_array_elements(v_action->'secondary') x
         where x->>'key' not in ('skip_inspection', 'no_inspection_needed')), '[]'::jsonb));
    end if;
    if b.current_stage = 'visit' and not exists (select 1 from public.visit_cases c where c.booking_id = b.id and c.status = 'open') then
      if v_role = 'vendor' and b.arrival_proof = 'code' then
        v_action := jsonb_build_object('key', case when b.viewing_marked_at is null then 'mark_viewing_done' else 'waiting_for_viewing_result' end);
      elsif v_role = 'buyer' and b.arrival_proof = 'code' then
        v_action := jsonb_build_object('key', 'confirm_viewing',
          'secondary', jsonb_build_array(jsonb_build_object('key', 'viewing_not_happened')));
      elsif v_role = 'buyer' and b.visit_scheduled_at is not null and b.visit_scheduled_at <= timezone('utc', now()) then
        v_action := v_action || jsonb_build_object('secondary',
          coalesce(v_action->'secondary', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('key', 'viewing_not_happened')));
      end if;
    end if;
  end if;
  return v_plan || jsonb_build_object('viewing', true, 'next_action', v_action);
end;
$$;
revoke all on function public.get_booking_plan(uuid) from public, anon;
grant execute on function public.get_booking_plan(uuid) to authenticated, service_role;

-- The same two buttons work when tapped on WhatsApp.
do $$
declare
  v_def text;
  v_old constant text := 'when ''buyer_ready'' then';
begin
  select pg_get_functiondef(p.oid) into strict v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'booking_wa_apply';
  if position(v_old in v_def) = 0 then
    raise exception 'booking_wa_apply action list not found';
  end if;
  execute replace(v_def, v_old,
    'when ''mark_viewing_done'' then perform public.booking_vendor_mark_visit_done(p_booking_id, p_state_version); '
    || 'when ''confirm_viewing'' then perform public.booking_buyer_viewing_result(p_booking_id, p_state_version, ''viewed''); '
    || v_old);
end $$;

-- Admin settings for these services -------------------------------------------------------------
create or replace function public.admin_set_viewing_rules(
  p_category_slug text, p_service_slug text, p_visit_only boolean,
  p_share_pct numeric default null, p_share_min_minor integer default null, p_min_tier text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied: only admin_super may change the split' using errcode = '42501';
  end if;
  update public.catalog_service_rules
     set visit_only = coalesce(p_visit_only, visit_only), insp_platform_share_pct = p_share_pct,
         insp_platform_min_minor = p_share_min_minor, min_vendor_tier = nullif(p_min_tier, ''),
         updated_by = auth.uid(), updated_at = timezone('utc', now())
   where category_slug = p_category_slug and service_slug = p_service_slug;
  if not found then
    raise exception 'service_not_found: set its fee limits first' using errcode = 'P0002';
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'viewing_rules_set', 'catalog_service_rules', null, jsonb_build_object(
    'category', p_category_slug, 'service', p_service_slug, 'visit_only', p_visit_only,
    'share_pct', p_share_pct, 'share_min_minor', p_share_min_minor, 'min_tier', p_min_tier));
end;
$$;
revoke all on function public.admin_set_viewing_rules(text, text, boolean, numeric, integer, text) from public, anon;
grant execute on function public.admin_set_viewing_rules(text, text, boolean, numeric, integer, text) to authenticated;

alter function public.admin_list_fee_limits() rename to admin_list_fee_limits_pre39;
revoke all on function public.admin_list_fee_limits_pre39() from public, anon, authenticated;
grant execute on function public.admin_list_fee_limits_pre39() to service_role;

create or replace function public.admin_list_fee_limits()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res jsonb := public.admin_list_fee_limits_pre39();
begin
  return v_res || jsonb_build_object('services', coalesce((
    select jsonb_agg(jsonb_build_object('category_slug', r.category_slug, 'service_slug', r.service_slug,
             'min_minor', r.inspection_fee_min_minor, 'max_minor', r.inspection_fee_max_minor,
             'visit_only', r.visit_only, 'share_pct', r.insp_platform_share_pct,
             'share_min_minor', r.insp_platform_min_minor, 'min_tier', r.min_vendor_tier)
           order by r.category_slug, r.service_slug)
      from public.catalog_service_rules r), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_list_fee_limits() from public, anon;
grant execute on function public.admin_list_fee_limits() to authenticated;

-- Catalog ---------------------------------------------------------------------------------------
insert into public.catalog_service_rules (category_slug, service_slug, inspection_type, regulated, required_documents)
values
  ('real-estate', 'property-viewing', 'home_visit', false, '[]'::jsonb)
on conflict (category_slug, service_slug) do nothing;

insert into public.catalog_service_rules
  (category_slug, service_slug, inspection_type, inspection_policy, inspection_fee_min_minor,
   inspection_fee_max_minor, inspection_fee_default_minor, visit_only, min_vendor_tier)
values ('real-estate', 'property-viewing', 'home_visit', 'required', 500000, 2000000, 1000000, true, 'business')
on conflict (category_slug, service_slug) do update
  set inspection_type = excluded.inspection_type, inspection_policy = excluded.inspection_policy,
      inspection_fee_min_minor = excluded.inspection_fee_min_minor,
      inspection_fee_max_minor = excluded.inspection_fee_max_minor,
      inspection_fee_default_minor = excluded.inspection_fee_default_minor,
      visit_only = true, min_vendor_tier = 'business';

insert into public.catalog_service_rules
  (category_slug, service_slug, inspection_type, inspection_fee_min_minor, inspection_fee_max_minor, inspection_fee_default_minor)
values ('home-care', 'refrigerator-freezer-repair', 'home_visit', 500000, 1000000, 500000)
on conflict (category_slug, service_slug) do update
  set inspection_fee_min_minor = excluded.inspection_fee_min_minor,
      inspection_fee_max_minor = excluded.inspection_fee_max_minor,
      inspection_fee_default_minor = excluded.inspection_fee_default_minor
  where public.catalog_service_rules.inspection_fee_min_minor = 0
    and public.catalog_service_rules.inspection_fee_max_minor = 5000000;

-- The new category is added to what is published, without publishing anyone's unfinished drafts.
do $$
declare
  v_doc  jsonb := public.catalog_p80_normalise_doc($seed${"category_slug":"real-estate","category_name":"Real estate","type_label":"Property type","status":"active","vendor_requirements":[{"key":"verified_id","label":"Verified ID"},{"key":"passport_photo","label":"Passport photo"},{"key":"address_verification","label":"Address verification"},{"key":"guarantor","label":"Guarantor or referee"},{"key":"business_verification","label":"Business verification (CAC registration). Needed before you can offer viewings"}],"aliases":[{"alias":"real estate","language":"en"},{"alias":"estate agent","language":"en"},{"alias":"house agent","language":"pcm"}],"types":[{"slug":"apartment","name":"Apartment to rent or buy","aliases":[],"status":"active","sort":0,"attributes":[]},{"slug":"house","name":"House to rent or buy","aliases":[],"status":"active","sort":1,"attributes":[]},{"slug":"office","name":"Office or shop space","aliases":[],"status":"active","sort":2,"attributes":[]},{"slug":"land","name":"Land to buy or lease","aliases":[],"status":"active","sort":3,"attributes":[]}],"services":[{"slug":"property-viewing","name":"Property viewing","description":"An agent shows you a property. You pay a viewing fee only. Do not pay rent or deposits before viewing.","pricing_model":"quote_only","dimension":"units","dimension_label":"Properties","inspection_mode":"required","inspection_type":"home_visit","aliases":[{"alias":"house hunting","language":"en"},{"alias":"apartment viewing","language":"en"},{"alias":"view a flat","language":"en"},{"alias":"view house","language":"pcm"}],"type_slugs":["apartment","house","office","land"]}]}$seed$::jsonb);
  v_last public.catalog_versions;
begin
  if public.catalog_p80_validate_doc(v_doc) is not null then
    raise exception 'property category is not valid: %', public.catalog_p80_validate_doc(v_doc);
  end if;
  insert into public.categories (slug, name, icon, status)
  values ('real-estate', 'Real estate', 'building', 'pilot')
  on conflict (slug) do update
    set name = 'Real estate', status = case when public.categories.status = 'draft' then 'pilot' else public.categories.status end;

  select * into v_last from public.catalog_versions
   where snapshot->>'format' = 'p80' and published_at is not null and archived_at is null
   order by version_number desc limit 1;
  if found and not exists (select 1 from jsonb_array_elements(v_last.snapshot->'categories') c
                            where c->>'category_slug' = 'real-estate') then
    insert into public.catalog_drafts (category_slug, doc, updated_at)
    values ('real-estate', v_doc, timezone('utc', now()))
    on conflict (category_slug) do update set doc = excluded.doc, updated_at = excluded.updated_at;
    insert into public.catalog_versions (version_number, snapshot, published_by, published_at, change_note)
    values ((select max(version_number) + 1 from public.catalog_versions),
            jsonb_set(v_last.snapshot, '{categories}', (v_last.snapshot->'categories') || jsonb_build_array(v_doc)),
            'migration', timezone('utc', now()), 'Add Property viewing');
  end if;
end $$;
