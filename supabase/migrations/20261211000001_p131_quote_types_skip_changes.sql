-- =============================================================================
-- Prompt 131: Quote types, inspection policy, skip agreement, job price and
-- change requests (Phase 12). Block A (money) and Block B (notify) apply.
-- All amounts: integer kobo. Every state change is a server function with a row
-- lock; the client never sends a price it can be trusted on.
-- Down: supabase/rollbacks/20261211000001_p131_quote_types_skip_changes.down.sql
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 0. Small shared helpers
-- ---------------------------------------------------------------------------
create or replace function public.format_naira_minor(p_minor integer)
returns text
language sql
immutable
as $$
  select case when p_minor is null then null
    else '₦' || regexp_replace(to_char(p_minor / 100.0, 'FM999,999,999,990.00'), '\.00$', '')
  end;
$$;

grant execute on function public.format_naira_minor(integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 1. Booking policy settings (singleton): refund and cancellation rules, change
--    request cap, auto-confirm times, payout release mode. admin_super edits.
-- ---------------------------------------------------------------------------
create table if not exists public.booking_policy_settings (
  id                        text primary key default 'default' check (id = 'default'),
  change_cap_pct            numeric(5,2) not null default 25
    check (change_cap_pct >= 0 and change_cap_pct <= 1000),
  cancel_free_hours         integer not null default 24 check (cancel_free_hours >= 0),
  no_job_price_days         integer not null default 3  check (no_job_price_days >= 1),
  fee_auto_confirm_hours    integer not null default 24 check (fee_auto_confirm_hours >= 0),
  job_auto_confirm_hours    integer not null default 48 check (job_auto_confirm_hours >= 1),
  payout_release_mode       text not null default 'manual'
    check (payout_release_mode in ('manual', 'automatic')),
  updated_by                uuid references auth.users (id) on delete set null,
  updated_at                timestamptz not null default timezone('utc', now())
);

insert into public.booking_policy_settings (id) values ('default') on conflict (id) do nothing;

alter table public.booking_policy_settings enable row level security;

drop policy if exists booking_policy_settings_read on public.booking_policy_settings;
create policy booking_policy_settings_read on public.booking_policy_settings
  for select to authenticated using (true);

drop policy if exists booking_policy_settings_service on public.booking_policy_settings;
create policy booking_policy_settings_service on public.booking_policy_settings
  for all to service_role using (true) with check (true);

revoke all on public.booking_policy_settings from anon, authenticated;
grant select on public.booking_policy_settings to authenticated;
grant select, insert, update on public.booking_policy_settings to service_role;

create or replace function public.get_booking_policy_settings()
returns public.booking_policy_settings
language sql
stable
security definer
set search_path = public
as $$
  select * from public.booking_policy_settings where id = 'default';
$$;

grant execute on function public.get_booking_policy_settings() to authenticated, service_role;

create or replace function public.admin_update_booking_policy(
  p_patch jsonb,
  p_note  text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_old public.booking_policy_settings;
  v_new public.booking_policy_settings;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied: only admin_super may change booking rules'
      using errcode = '42501';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'patch_invalid' using errcode = '22023';
  end if;

  select * into v_old from public.booking_policy_settings where id = 'default' for update;

  update public.booking_policy_settings
     set change_cap_pct         = coalesce((p_patch->>'change_cap_pct')::numeric,        change_cap_pct),
         cancel_free_hours      = coalesce((p_patch->>'cancel_free_hours')::integer,     cancel_free_hours),
         no_job_price_days      = coalesce((p_patch->>'no_job_price_days')::integer,     no_job_price_days),
         fee_auto_confirm_hours = coalesce((p_patch->>'fee_auto_confirm_hours')::integer, fee_auto_confirm_hours),
         job_auto_confirm_hours = coalesce((p_patch->>'job_auto_confirm_hours')::integer, job_auto_confirm_hours),
         payout_release_mode    = coalesce( p_patch->>'payout_release_mode',             payout_release_mode),
         updated_by             = v_uid,
         updated_at             = timezone('utc', now())
   where id = 'default'
  returning * into v_new;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(v_uid::text, 'admin'),
    'booking_policy_updated',
    'booking_policy_settings',
    null,
    jsonb_build_object(
      'old', to_jsonb(v_old), 'new', to_jsonb(v_new),
      'note', coalesce(p_note, '')
    )
  );

  perform public.notify_admins(
    'system',
    'Booking rules updated',
    'Booking and refund rules were changed. Open settings to review the old and new values.',
    'booking_policy_settings', 'default',
    '/admin/settings/rates/',
    'booking_policy_changed:' || to_char(timezone('utc', now()), 'YYYYMMDDHH24MISSMS'),
    'all', null, 'admin_super'
  );

  return to_jsonb(v_new);
end;
$$;

revoke all on function public.admin_update_booking_policy(jsonb, text) from public, anon;
grant execute on function public.admin_update_booking_policy(jsonb, text) to authenticated;

-- Refund rules as plain sentences, built from the settings. Shown to the buyer
-- before paying the fee. Copy-lint: no 'hold', 'escrow' or similar words.
create or replace function public.get_booking_refund_rules()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.booking_policy_settings;
begin
  select * into s from public.booking_policy_settings where id = 'default';
  return jsonb_build_object(
    'rules', jsonb_build_array(
      format('You get the fee back in full if the vendor does not show up, cancels, or sends no job price within %s days of the visit.', s.no_job_price_days),
      format('Cancel at least %s hours before the visit and you get the fee back, minus the payment processing fee.', s.cancel_free_hours),
      'Cancel later than that and the vendor keeps their share of the fee.',
      'If you decline the job after the visit, the fee is not refunded. It pays for the visit.',
      'If you choose to hire this vendor, the whole fee is credited toward the job price.'
    ),
    'cancel_free_hours', s.cancel_free_hours,
    'no_job_price_days', s.no_job_price_days
  );
end;
$$;

grant execute on function public.get_booking_refund_rules() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Catalog: inspection policy, fee limits, visit rules per service
-- ---------------------------------------------------------------------------
alter table public.catalog_service_rules
  add column if not exists inspection_policy text not null default 'optional'
    check (inspection_policy in ('required', 'optional', 'none')),
  add column if not exists inspection_fee_min_minor integer not null default 0
    check (inspection_fee_min_minor >= 0),
  add column if not exists inspection_fee_max_minor integer not null default 5000000
    check (inspection_fee_max_minor >= 0),
  add column if not exists inspection_fee_default_minor integer not null default 500000
    check (inspection_fee_default_minor >= 0),
  add column if not exists visit_rules jsonb not null default '{}'::jsonb;

alter table public.catalog_service_rules
  drop constraint if exists catalog_service_rules_fee_limits_check;
alter table public.catalog_service_rules
  add constraint catalog_service_rules_fee_limits_check
  check (inspection_fee_min_minor <= inspection_fee_default_minor
     and inspection_fee_default_minor <= inspection_fee_max_minor);

-- The rules that apply to one service, with defaults when no row exists.
create or replace function public.catalog_inspection_rules(p_service_slug text, p_category_slug text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  r public.catalog_service_rules;
begin
  select * into r
    from public.catalog_service_rules
   where service_slug = p_service_slug
     and (p_category_slug is null or category_slug = p_category_slug)
   order by updated_at desc
   limit 1;
  if not found then
    return jsonb_build_object(
      'inspection_policy', 'optional',
      'fee_min_minor', 0, 'fee_max_minor', 5000000, 'fee_default_minor', 500000,
      'visit_rules', '{}'::jsonb
    );
  end if;
  return jsonb_build_object(
    'inspection_policy', r.inspection_policy,
    'fee_min_minor', r.inspection_fee_min_minor,
    'fee_max_minor', r.inspection_fee_max_minor,
    'fee_default_minor', r.inspection_fee_default_minor,
    'visit_rules', r.visit_rules
  );
end;
$$;

grant execute on function public.catalog_inspection_rules(text, text) to authenticated, service_role;

create or replace function public.admin_set_inspection_policy(
  p_category_slug text,
  p_service_slug  text,
  p_policy        text,
  p_fee_min_minor integer default null,
  p_fee_max_minor integer default null,
  p_fee_default_minor integer default null,
  p_visit_rules   jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.catalog_service_rules;
  v_min integer;
  v_max integer;
  v_def integer;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_policy not in ('required', 'optional', 'none') then
    raise exception 'invalid_inspection_policy' using errcode = '22023';
  end if;

  insert into public.catalog_service_rules (category_slug, service_slug, updated_by)
  values (p_category_slug, p_service_slug, v_uid)
  on conflict (category_slug, service_slug) do nothing;

  select * into v_row from public.catalog_service_rules
   where category_slug = p_category_slug and service_slug = p_service_slug for update;

  v_min := coalesce(p_fee_min_minor,     v_row.inspection_fee_min_minor);
  v_max := coalesce(p_fee_max_minor,     v_row.inspection_fee_max_minor);
  v_def := coalesce(p_fee_default_minor, v_row.inspection_fee_default_minor);
  if v_min < 0 or v_max < v_min or v_def < v_min or v_def > v_max then
    raise exception 'inspection_fee_limits_invalid' using errcode = '22023';
  end if;

  update public.catalog_service_rules
     set inspection_policy = p_policy,
         inspection_fee_min_minor = v_min,
         inspection_fee_max_minor = v_max,
         inspection_fee_default_minor = v_def,
         visit_rules = coalesce(p_visit_rules, visit_rules),
         updated_by = v_uid,
         updated_at = timezone('utc', now())
   where category_slug = p_category_slug and service_slug = p_service_slug
  returning * into v_row;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(v_uid::text, 'admin'), 'inspection_policy_updated', 'catalog_service_rules', null,
          jsonb_build_object('category', p_category_slug, 'service', p_service_slug,
                             'policy', p_policy, 'min', v_min, 'max', v_max, 'default', v_def));

  return public.catalog_inspection_rules(p_service_slug, p_category_slug);
end;
$$;

revoke all on function public.admin_set_inspection_policy(text, text, text, integer, integer, integer, jsonb)
  from public, anon;
grant execute on function public.admin_set_inspection_policy(text, text, text, integer, integer, integer, jsonb)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Quotes: a type, structured terms, and server-side validation
-- ---------------------------------------------------------------------------
alter table public.quotes
  add column if not exists quote_type text
    check (quote_type is null or quote_type in ('fixed', 'inspection_first')),
  add column if not exists includes_materials boolean,
  add column if not exists includes_transport boolean,
  add column if not exists earliest_availability text
    check (earliest_availability is null or char_length(earliest_availability) <= 200),
  add column if not exists conditions text
    check (conditions is null or char_length(conditions) <= 1000);

-- The service a quote is for: its request item, else the first item of the request.
create or replace function public.quote_service_slug(p_request_id uuid, p_request_item_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select ri.service_slug
    from public.request_items ri
   where ri.id = coalesce(
           p_request_item_id,
           (select id from public.request_items
             where request_id = p_request_id order by sort_order limit 1))
   limit 1;
$$;

create or replace function public.quotes_validate_type()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_slug  text;
  v_rules jsonb;
  v_policy text;
  v_fee_changed boolean;
begin
  new.quote_type := case when new.kind = 'inspection_offer' then 'inspection_first' else 'fixed' end;

  -- Structured terms may arrive in the breakdown from the app or WhatsApp parser.
  if new.includes_materials is null and jsonb_typeof(new.breakdown->'includesMaterials') = 'boolean' then
    new.includes_materials := (new.breakdown->>'includesMaterials')::boolean;
  end if;
  if new.includes_transport is null and jsonb_typeof(new.breakdown->'includesTransport') = 'boolean' then
    new.includes_transport := (new.breakdown->>'includesTransport')::boolean;
  end if;
  if new.earliest_availability is null and jsonb_typeof(new.breakdown->'earliestAvailability') = 'string' then
    new.earliest_availability := left(new.breakdown->>'earliestAvailability', 200);
  end if;
  if new.conditions is null and jsonb_typeof(new.breakdown->'conditions') = 'string' then
    new.conditions := left(new.breakdown->>'conditions', 1000);
  end if;

  if new.status not in ('sent', 'viewed', 'countered') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_fee_changed := true;
  else
    v_fee_changed := new.amount_minor is distinct from old.amount_minor
      or new.kind is distinct from old.kind
      or old.status = 'draft';
  end if;
  if not v_fee_changed then
    return new;
  end if;

  v_slug  := public.quote_service_slug(new.request_id, new.request_item_id);
  v_rules := public.catalog_inspection_rules(
    coalesce(v_slug, ''),
    (select r.category_slug from public.requests r where r.id = new.request_id));
  v_policy := v_rules->>'inspection_policy';

  if new.quote_type = 'fixed' and v_policy = 'required' then
    raise exception 'inspection_required' using errcode = '22023',
      detail = 'this service needs an inspection first';
  end if;
  if new.quote_type = 'inspection_first' then
    if v_policy = 'none' then
      raise exception 'inspection_not_allowed' using errcode = '22023';
    end if;
    if new.amount_minor < (v_rules->>'fee_min_minor')::integer
       or new.amount_minor > (v_rules->>'fee_max_minor')::integer then
      raise exception 'inspection_fee_out_of_range' using errcode = '22023',
        detail = format('allowed %s to %s',
                        (v_rules->>'fee_min_minor'), (v_rules->>'fee_max_minor'));
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists quotes_validate_type on public.quotes;
create trigger quotes_validate_type
  before insert or update on public.quotes
  for each row execute function public.quotes_validate_type();

-- Existing quotes get a type.
update public.quotes
   set quote_type = case when kind = 'inspection_offer' then 'inspection_first' else 'fixed' end
 where quote_type is null;

-- The quote contract. For an inspection quote 'price_minor' is null: the fee is
-- never returned as the price of the job.
create or replace function public.quote_card(p_quote public.quotes)
returns jsonb
language sql
stable
set search_path = public
as $$
  select case p_quote.quote_type
    when 'inspection_first' then jsonb_build_object(
      'quote_id', p_quote.id,
      'vendor_profile_id', p_quote.vendor_profile_id,
      'quote_type', 'inspection_first',
      'type_tag', 'Inspection first',
      'price_minor', null,
      'price_text', null,
      'inspection_fee_minor', p_quote.amount_minor,
      'inspection_text', 'Inspection ' || public.format_naira_minor(p_quote.amount_minor) || ', credited to the job',
      'job_price_text', 'Job price after the visit',
      'button_text', 'Book inspection ' || public.format_naira_minor(p_quote.amount_minor),
      'includes_materials', p_quote.includes_materials,
      'includes_transport', p_quote.includes_transport,
      'earliest_availability', p_quote.earliest_availability,
      'conditions', p_quote.conditions,
      'status', p_quote.status
    )
    else jsonb_build_object(
      'quote_id', p_quote.id,
      'vendor_profile_id', p_quote.vendor_profile_id,
      'quote_type', 'fixed',
      'type_tag', 'Fixed price',
      'price_minor', p_quote.amount_minor,
      'price_text', 'Fixed price ' || public.format_naira_minor(p_quote.amount_minor),
      'inspection_fee_minor', null,
      'inspection_text', null,
      'job_price_text', null,
      'button_text', 'Book for ' || public.format_naira_minor(p_quote.amount_minor),
      'includes_materials', p_quote.includes_materials,
      'includes_transport', p_quote.includes_transport,
      'earliest_availability', p_quote.earliest_availability,
      'conditions', p_quote.conditions,
      'status', p_quote.status
    )
  end;
$$;

create or replace function public.get_quote_card(p_quote_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_q   public.quotes;
begin
  select * into v_q from public.quotes where id = p_quote_id;
  if not found then
    raise exception 'quote_not_found' using errcode = 'P0002';
  end if;
  if not (
    public.is_admin()
    or v_q.vendor_user_id = v_uid
    or exists (select 1 from public.requests r
                where r.id = v_q.request_id and r.buyer_user_id = v_uid)
  ) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return public.quote_card(v_q);
end;
$$;

revoke all on function public.get_quote_card(uuid) from public, anon;
grant execute on function public.get_quote_card(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Choosing a quote: snapshot the policy onto the booking. The booking is
--    created by buyer_accept_quote (fixed) or the inspection link (inspection
--    first), each with the right stage plan, and neither marks anything paid.
-- ---------------------------------------------------------------------------
create or replace function public.bookings_policy_snapshot()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_q public.quotes;
  v_policy text;
begin
  if new.quote_id is null then
    return new;
  end if;
  select * into v_q from public.quotes where id = new.quote_id;
  if not found then
    return new;
  end if;
  -- Only a real catalog rule is copied; with no rule the policy stays empty and is read as
  -- 'optional' by booking_effective_policy (it is never guessed into the booking).
  select r.inspection_policy into v_policy
    from public.catalog_service_rules r
   where r.service_slug = coalesce(public.quote_service_slug(v_q.request_id, v_q.request_item_id), '')
     and r.category_slug = (select rq.category_slug from public.requests rq where rq.id = v_q.request_id)
   order by r.updated_at desc
   limit 1;
  new.inspection_policy := v_policy;
  if new.quote_type is null then
    new.quote_type := v_q.quote_type;
  end if;
  return new;
end;
$$;

drop trigger if exists bookings_policy_snapshot on public.bookings;
create trigger bookings_policy_snapshot
  before insert on public.bookings
  for each row execute function public.bookings_policy_snapshot();

-- ---------------------------------------------------------------------------
-- 5. Fee paid so far on a booking (net of refunds), the one place that answers
--    "how much of the inspection fee can be credited".
-- ---------------------------------------------------------------------------
create or replace function public.booking_fee_paid_minor(p_booking_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(p.amount_minor), 0)::integer
    from public.payments p
    join public.bookings b on b.id = p_booking_id
   where p.purpose = 'inspection_fee'
     and p.status = 'paid'
     and (p.booking_id = b.id
          or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id));
$$;

grant execute on function public.booking_fee_paid_minor(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Booking columns for skip agreement, job counter and inclusions
-- ---------------------------------------------------------------------------
alter table public.bookings
  add column if not exists skip_status text not null default 'none'
    check (skip_status in ('none', 'requested', 'agreed', 'price_sent', 'completed', 'declined')),
  add column if not exists skip_requested_by text
    check (skip_requested_by is null or skip_requested_by in ('buyer', 'vendor')),
  add column if not exists skip_requested_at timestamptz,
  add column if not exists skip_price_minor integer
    check (skip_price_minor is null or skip_price_minor > 0),
  add column if not exists skip_inclusions jsonb not null default '{}'::jsonb,
  add column if not exists skip_override_reason text,
  add column if not exists skip_override_by uuid references auth.users (id) on delete set null,
  add column if not exists job_inclusions jsonb not null default '{}'::jsonb,
  add column if not exists job_counter_minor integer
    check (job_counter_minor is null or job_counter_minor > 0),
  add column if not exists job_counter_status text not null default 'none'
    check (job_counter_status in ('none', 'proposed', 'accepted', 'declined')),
  add column if not exists job_counter_round integer not null default 0
    check (job_counter_round >= 0);

-- A mirror of the inspection state must never undo a skip or the capped credit:
-- the inspection sync honours a session flag set by the skip functions.
create or replace function public.inspection_bookings_after_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_b        public.bookings;
  v_stage    text;
  v_closed_q boolean;
  v_job      integer;
  v_paid     boolean;
  v_credit   integer;
  v_event    text;
  v_actor    text;
  v_amount   integer;
  v_idem     text := 'sync:' || new.id::text || ':' || new.state;
begin
  if new.booking_id is null or new.state is not distinct from old.state then
    return new;
  end if;
  if coalesce(current_setting('askalert.skip_ib_sync', true), '') = 'on' then
    return new;
  end if;

  begin
    select * into v_b from public.bookings where id = new.booking_id for update;
    if not found or v_b.current_stage in ('done', 'cancelled', 'expired') then
      return new;
    end if;

    v_closed_q := exists (
      select 1 from public.inspection_events ev
       where ev.booking_id = new.id and ev.event_type = 'close' and ev.from_state = 'QUOTE_SUBMITTED'
    ) or (new.state = 'CLOSED' and old.state = 'QUOTE_SUBMITTED');
    v_stage := public.booking_stage_for_inspection_state(new.state, v_closed_q);
    if v_stage is null then
      perform public.booking_report_unlinked(new.id, 'sync_unknown_state',
        jsonb_build_object('state', new.state));
      return new;
    end if;

    v_job := case when new.quote ? 'totalMinor' then (new.quote->>'totalMinor')::integer end;
    v_paid := new.fee_paid_at is not null
              or v_stage in ('visit', 'job_price', 'pay_balance', 'service', 'done');
    v_credit := case when v_paid then v_b.inspection_fee_minor else v_b.credited_fee_minor end;
    -- The credit can never be more than the job costs.
    if coalesce(v_job, v_b.job_price_minor) is not null then
      v_credit := least(v_credit, coalesce(v_job, v_b.job_price_minor));
    end if;

    update public.bookings
       set credited_fee_minor = v_credit,
           job_price_minor    = coalesce(v_job, job_price_minor),
           balance_minor      = case when coalesce(v_job, job_price_minor) is not null
                                     then greatest(coalesce(v_job, job_price_minor) - v_credit, 0)
                                     else balance_minor end,
           total_minor        = coalesce(v_job, job_price_minor, total_minor),
           visit_scheduled_at = coalesce(new.scheduled_at, visit_scheduled_at)
     where id = v_b.id;

    v_event := case
      when v_stage = 'cancelled' and v_closed_q then 'job_price_declined'
      when v_stage = 'cancelled'                then 'booking_cancelled'
      when v_stage = 'expired'                  then 'booking_expired'
      else case new.state
        when 'SCHEDULED'       then 'visit_scheduled'
        when 'FEE_PAID'        then 'inspection_fee_paid'
        when 'ARRIVED'         then 'vendor_arrived'
        when 'QUOTE_SUBMITTED' then 'job_price_sent'
        when 'QUOTE_APPROVED'  then 'job_price_accepted'
        when 'JOB_PAID'        then 'balance_payment_applied'
        when 'IN_PROGRESS'     then 'job_started'
        else 'job_confirmed_done'
      end
    end;
    v_actor := case new.state
      when 'ARRIVED' then 'vendor' when 'QUOTE_SUBMITTED' then 'vendor' when 'IN_PROGRESS' then 'vendor'
      when 'QUOTE_APPROVED' then 'buyer'
      else 'system'
    end;
    v_amount := case new.state
      when 'FEE_PAID'        then v_b.inspection_fee_minor
      when 'QUOTE_SUBMITTED' then v_job
      when 'QUOTE_APPROVED'  then greatest(coalesce(v_job, v_b.job_price_minor, 0) - v_credit, 0)
      when 'JOB_PAID'        then greatest(coalesce(v_job, v_b.job_price_minor, 0) - v_credit, 0)
      else null
    end;

    if v_stage = v_b.current_stage then
      update public.bookings
         set state_version = state_version + 1, updated_at = timezone('utc', now())
       where id = v_b.id;
      perform public.booking_write_event(v_b.id, v_event, v_actor, v_amount,
        jsonb_build_object('legacy_state', new.state), v_idem);
    else
      if new.state = 'QUOTE_SUBMITTED' then
        perform public.booking_write_event(v_b.id, 'visit_done', 'vendor', null, '{}'::jsonb,
          'sync:' || new.id::text || ':visit_done');
      end if;
      perform public.booking_advance_stage(
        v_b.id, v_stage, v_actor, v_b.state_version, v_event, v_amount,
        jsonb_build_object('legacy_state', new.state)
          || case when v_stage = 'cancelled' and v_closed_q then jsonb_build_object('fee_kept', true) else '{}'::jsonb end,
        v_idem);
    end if;
  exception when others then
    perform public.booking_report_unlinked(new.id, 'sync_failed',
      jsonb_build_object('state', new.state, 'sqlstate', sqlstate));
  end;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Notification templates for the new events (in-app and push only; the
--    WhatsApp templates are submitted in Prompt 134)
-- ---------------------------------------------------------------------------
insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('booking_skip_requested', null, 'Skip the inspection?',
   'The other side asked to skip the inspection. Open the booking to answer.',
   '/app/requests/detail/?id={{booking_id}}', '["in_app","push"]'::jsonb, null),
  ('booking_skip_declined', null, 'Inspection stays',
   'The inspection will go ahead as planned.',
   '/app/requests/detail/?id={{booking_id}}', '["in_app"]'::jsonb, null),
  ('booking_skip_agreed', null, 'Agreed to skip the inspection',
   'Both sides agreed to skip the inspection. The vendor will send a fixed price.',
   '/app/requests/detail/?id={{booking_id}}', '["in_app","push"]'::jsonb, null),
  ('booking_skip_price_ready', 'buyer', 'A fixed price is ready',
   'The vendor can do the job without a visit for {{amount}}. Accept it or keep the inspection.',
   '/app/requests/detail/?id={{booking_id}}', '["in_app","push"]'::jsonb, null),
  ('booking_skip_completed', null, 'Inspection skipped',
   'You agreed a fixed price of {{amount}}. Payment is the next step.',
   '/app/requests/detail/?id={{booking_id}}', '["in_app","push"]'::jsonb, null),
  ('booking_job_counter_proposed', 'vendor', 'The buyer made a counter offer',
   'The buyer would pay {{amount}} for the job. Accept or keep your price.',
   '/vendor/bookings/?id={{booking_id}}', '["in_app","push"]'::jsonb, null),
  ('booking_job_counter_accepted', 'buyer', 'Counter offer accepted',
   'The vendor accepted {{amount}}. You can pay now.',
   '/app/requests/detail/?id={{booking_id}}', '["in_app","push"]'::jsonb, null),
  ('booking_job_counter_declined', 'buyer', 'Counter offer not accepted',
   'The vendor kept their price. You can accept it or decline the job.',
   '/app/requests/detail/?id={{booking_id}}', '["in_app","push"]'::jsonb, null),
  ('booking_change_requested', 'buyer', 'Extra work needs your approval',
   'The vendor asks for {{amount}} more for extra work. Review it and approve or decline.',
   '/app/requests/detail/?id={{booking_id}}', '["in_app","push"]'::jsonb, null),
  ('booking_change_approved', 'vendor', 'Extra work approved',
   'The buyer approved {{amount}} of extra work. You can start once it is paid.',
   '/vendor/bookings/?id={{booking_id}}', '["in_app","push"]'::jsonb, null),
  ('booking_change_declined', 'vendor', 'Extra work declined',
   'The extra work request of {{amount}} was declined.',
   '/vendor/bookings/?id={{booking_id}}', '["in_app"]'::jsonb, null),
  ('booking_change_in_review', 'vendor', 'Extra work is being reviewed',
   'Your extra work request of {{amount}} is above the usual limit, so our team will review it first.',
   '/vendor/bookings/?id={{booking_id}}', '["in_app"]'::jsonb, null)
on conflict (event_key) do nothing;

-- ---------------------------------------------------------------------------
-- 8. Skip agreement
-- ---------------------------------------------------------------------------
-- The caller's role on a booking: 'buyer', 'vendor' or null.
create or replace function public.booking_caller_role(p_booking public.bookings)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when auth.uid() is not null and p_booking.buyer_user_id = auth.uid() then 'buyer'
    when auth.uid() is not null and exists (
      select 1 from public.vendor_profiles vp
       where vp.id = p_booking.vendor_profile_id and vp.user_id = auth.uid()
    ) then 'vendor'
    else null
  end;
$$;

grant execute on function public.booking_caller_role(public.bookings) to authenticated, service_role;

create or replace function public.booking_other_party(p_booking public.bookings, p_role text)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select case when p_role = 'buyer'
    then (select vp.user_id from public.vendor_profiles vp where vp.id = p_booking.vendor_profile_id)
    else p_booking.buyer_user_id end;
$$;

-- The policy that applies now: the booking's snapshot, or the catalog's current rule.
create or replace function public.booking_effective_policy(p_booking public.bookings)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    p_booking.inspection_policy,
    (select public.catalog_inspection_rules(
        coalesce(public.quote_service_slug(q.request_id, q.request_item_id), ''),
        (select r.category_slug from public.requests r where r.id = q.request_id))->>'inspection_policy'
       from public.quotes q where q.id = p_booking.quote_id),
    'optional');
$$;

grant execute on function public.booking_effective_policy(public.bookings) to authenticated, service_role;

create or replace function public.request_skip_inspection(
  p_booking_id uuid,
  p_by_role    text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_b    public.bookings;
  v_role text;
  v_ib_state text;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_by_role not in ('buyer', 'vendor') then
    raise exception 'invalid_role' using errcode = '22023';
  end if;

  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  v_role := public.booking_caller_role(v_b);
  if v_role is distinct from p_by_role then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  if v_b.quote_type <> 'inspection_first' or v_b.inspection_skipped then
    raise exception 'skip_not_applicable' using errcode = '22023';
  end if;
  if v_b.current_stage not in ('inspection_fee', 'visit') then
    raise exception 'visit_already_happened' using errcode = '22023';
  end if;
  if v_b.inspection_booking_id is not null then
    select state into v_ib_state from public.inspection_bookings where id = v_b.inspection_booking_id;
    if v_ib_state in ('ARRIVED', 'QUOTE_SUBMITTED') then
      raise exception 'visit_already_happened' using errcode = '22023';
    end if;
  end if;
  if public.booking_effective_policy(v_b) = 'required' and v_b.skip_override_reason is null then
    raise exception 'skip_not_allowed' using errcode = '22023',
      detail = 'this service needs an inspection; only an admin can override';
  end if;

  -- Same side asking twice changes nothing.
  if v_b.skip_status in ('requested', 'agreed', 'price_sent') and v_b.skip_requested_by = v_role then
    return jsonb_build_object('ok', true, 'idempotent', true,
      'skip_status', v_b.skip_status, 'state_version', v_b.state_version);
  end if;

  -- Both sides asking is the same as agreeing.
  if v_b.skip_status = 'requested' and v_b.skip_requested_by <> v_role then
    update public.bookings
       set skip_status = 'agreed', state_version = state_version + 1,
           updated_at = timezone('utc', now())
     where id = p_booking_id;
    perform public.booking_write_event(p_booking_id, 'skip_inspection_agreed', v_role, null, '{}'::jsonb,
      'skip_agreed:' || p_booking_id::text || ':' || (v_b.state_version + 1)::text);
    return jsonb_build_object('ok', true, 'skip_status', 'agreed', 'state_version', v_b.state_version + 1);
  end if;

  if v_b.skip_status in ('agreed', 'price_sent') then
    raise exception 'skip_in_progress' using errcode = '22023';
  end if;

  update public.bookings
     set skip_status = 'requested',
         skip_requested_by = v_role,
         skip_requested_at = timezone('utc', now()),
         skip_price_minor = null,
         skip_inclusions = '{}'::jsonb,
         state_version = state_version + 1,
         updated_at = timezone('utc', now())
   where id = p_booking_id;

  perform public.booking_write_event(p_booking_id, 'skip_inspection_requested', v_role, null, '{}'::jsonb,
    'skip_req:' || p_booking_id::text || ':' || (v_b.state_version + 1)::text);

  perform public.notify(
    public.booking_other_party(v_b, v_role)::text,
    case when v_role = 'buyer' then 'vendor' else 'buyer' end,
    'booking_skip_requested',
    jsonb_build_object('booking_id', p_booking_id),
    null,
    'skip_req:' || p_booking_id::text || ':' || (v_b.state_version + 1)::text,
    p_booking_id::text, null
  );

  return jsonb_build_object('ok', true, 'skip_status', 'requested', 'state_version', v_b.state_version + 1);
end;
$$;

revoke all on function public.request_skip_inspection(uuid, text) from public, anon;
grant execute on function public.request_skip_inspection(uuid, text) to authenticated;

create or replace function public.respond_skip_inspection(
  p_booking_id uuid,
  p_accept     boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_b    public.bookings;
  v_role text;
  v_new  text;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  v_role := public.booking_caller_role(v_b);
  if v_role is null then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_b.skip_status <> 'requested' then
    raise exception 'no_skip_request' using errcode = '22023';
  end if;
  if v_b.skip_requested_by = v_role then
    raise exception 'cannot_answer_own_request' using errcode = '22023';
  end if;
  if v_b.current_stage not in ('inspection_fee', 'visit') then
    raise exception 'visit_already_happened' using errcode = '22023';
  end if;

  v_new := case when p_accept then 'agreed' else 'declined' end;
  update public.bookings
     set skip_status = v_new, state_version = state_version + 1,
         updated_at = timezone('utc', now())
   where id = p_booking_id;

  perform public.booking_write_event(p_booking_id,
    case when p_accept then 'skip_inspection_agreed' else 'skip_inspection_declined' end,
    v_role, null, '{}'::jsonb,
    'skip_resp:' || p_booking_id::text || ':' || (v_b.state_version + 1)::text);

  perform public.notify(
    public.booking_other_party(v_b, v_role)::text,
    case when v_role = 'buyer' then 'vendor' else 'buyer' end,
    case when p_accept then 'booking_skip_agreed' else 'booking_skip_declined' end,
    jsonb_build_object('booking_id', p_booking_id),
    null,
    'skip_resp:' || p_booking_id::text || ':' || (v_b.state_version + 1)::text,
    p_booking_id::text, null
  );

  return jsonb_build_object('ok', true, 'skip_status', v_new, 'state_version', v_b.state_version + 1);
end;
$$;

revoke all on function public.respond_skip_inspection(uuid, boolean) from public, anon;
grant execute on function public.respond_skip_inspection(uuid, boolean) to authenticated;

-- Vendor sends the fixed price. Allowed when the buyer asked to skip (this is the
-- vendor accepting) or when the buyer agreed to the vendor's request.
create or replace function public.vendor_send_fixed_price(
  p_booking_id   uuid,
  p_amount_minor integer,
  p_inclusions   jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_b public.bookings;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'invalid_job_price' using errcode = '22023';
  end if;
  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if public.booking_caller_role(v_b) is distinct from 'vendor' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_b.current_stage not in ('inspection_fee', 'visit') then
    raise exception 'visit_already_happened' using errcode = '22023';
  end if;
  if not (
       (v_b.skip_status = 'requested' and v_b.skip_requested_by = 'buyer')
    or  v_b.skip_status in ('agreed', 'price_sent')
  ) then
    raise exception 'skip_not_agreed' using errcode = '22023',
      detail = 'a fixed price can only follow a skip request the vendor can accept';
  end if;

  update public.bookings
     set skip_status = 'price_sent',
         skip_price_minor = p_amount_minor,
         skip_inclusions = coalesce(p_inclusions, '{}'::jsonb),
         state_version = state_version + 1,
         updated_at = timezone('utc', now())
   where id = p_booking_id;

  perform public.booking_write_event(p_booking_id, 'skip_fixed_price_sent', 'vendor', p_amount_minor,
    jsonb_build_object('inclusions', coalesce(p_inclusions, '{}'::jsonb)),
    'skip_price:' || p_booking_id::text || ':' || (v_b.state_version + 1)::text);

  perform public.notify(
    v_b.buyer_user_id::text, 'buyer', 'booking_skip_price_ready',
    jsonb_build_object('booking_id', p_booking_id, 'amount', public.format_naira_minor(p_amount_minor)),
    null,
    'skip_price:' || p_booking_id::text || ':' || (v_b.state_version + 1)::text,
    p_booking_id::text, null
  );

  return jsonb_build_object('ok', true, 'skip_status', 'price_sent',
    'skip_price_minor', p_amount_minor, 'state_version', v_b.state_version + 1);
end;
$$;

revoke all on function public.vendor_send_fixed_price(uuid, integer, jsonb) from public, anon;
grant execute on function public.vendor_send_fixed_price(uuid, integer, jsonb) to authenticated;

-- Buyer accepts the fixed price: the skip is complete. A fee already paid is
-- credited fully toward the price (never more than the price).
create or replace function public.buyer_accept_fixed_price(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_b       public.bookings;
  v_paid    integer;
  v_credit  integer;
  v_balance integer;
  v_to      text;
  v_res     jsonb;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if public.booking_caller_role(v_b) is distinct from 'buyer' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_b.inspection_skipped and v_b.skip_status = 'completed' then
    return jsonb_build_object('ok', true, 'idempotent', true,
      'current_stage', v_b.current_stage, 'state_version', v_b.state_version);
  end if;
  if v_b.skip_status <> 'price_sent' or v_b.skip_price_minor is null then
    raise exception 'no_fixed_price' using errcode = '22023';
  end if;
  if v_b.current_stage not in ('inspection_fee', 'visit') then
    raise exception 'visit_already_happened' using errcode = '22023';
  end if;

  v_paid    := public.booking_fee_paid_minor(p_booking_id);
  v_credit  := least(v_paid, v_b.skip_price_minor);
  v_balance := v_b.skip_price_minor - v_credit;
  v_to      := case when v_balance > 0 then 'pay' else 'service' end;

  -- A fee that was never paid is no longer payable.
  update public.payments
     set status = 'cancelled', cancelled_at = timezone('utc', now()),
         failed_reason = 'inspection_skipped', updated_at = timezone('utc', now())
   where purpose = 'inspection_fee'
     and status in ('pending', 'pending_payment', 'draft')
     and (booking_id = p_booking_id
          or (v_b.inspection_booking_id is not null and inspection_booking_id = v_b.inspection_booking_id));

  -- Plan, price fields and the skip record change in the same transaction as the
  -- stage change, so a stale call rolls all of it back.
  update public.bookings
     set stage_plan = public.compute_stage_plan('inspection_first', true),
         inspection_skipped = true,
         inspection_skipped_by = skip_requested_by,
         inspection_skipped_at = timezone('utc', now()),
         skip_status = 'completed',
         job_price_minor = skip_price_minor,
         job_inclusions = skip_inclusions,
         credited_fee_minor = v_credit,
         balance_minor = v_balance,
         total_minor = skip_price_minor
   where id = p_booking_id;

  -- Keep the inspection record in step without letting its mirror move the stage.
  if v_b.inspection_booking_id is not null then
    perform set_config('askalert.skip_ib_sync', 'on', true);
    update public.inspection_bookings
       set state = 'QUOTE_APPROVED',
           quote = coalesce(quote, '{}'::jsonb) || jsonb_build_object('totalMinor', v_b.skip_price_minor, 'skipped', true),
           updated_at = timezone('utc', now())
     where id = v_b.inspection_booking_id
       and state in ('ACCEPTED', 'SCHEDULED', 'FEE_PAID', 'INSPECTION_REQUESTED');
    perform set_config('askalert.skip_ib_sync', 'off', true);
  end if;

  perform public.booking_write_event(p_booking_id, 'inspection_skipped', 'buyer', v_b.skip_price_minor,
    jsonb_build_object('by', v_b.skip_requested_by, 'credited_fee_minor', v_credit,
                       'balance_minor', v_balance),
    'inspection_skipped:' || p_booking_id::text);

  v_res := public.booking_advance_stage(
    p_booking_id, v_to, 'buyer', v_b.state_version,
    'fixed_price_accepted', v_balance,
    jsonb_build_object('price_minor', v_b.skip_price_minor, 'credited_fee_minor', v_credit),
    'fixed_price_accepted:' || p_booking_id::text
  );

  perform public.notify(
    public.booking_other_party(v_b, 'buyer')::text, 'vendor', 'booking_skip_completed',
    jsonb_build_object('booking_id', p_booking_id, 'amount', public.format_naira_minor(v_b.skip_price_minor)),
    null, 'skip_done:' || p_booking_id::text, p_booking_id::text, null
  );

  return v_res || jsonb_build_object('credited_fee_minor', v_credit, 'balance_minor', v_balance);
end;
$$;

revoke all on function public.buyer_accept_fixed_price(uuid) from public, anon;
grant execute on function public.buyer_accept_fixed_price(uuid) to authenticated;

-- Buyer turns the fixed price down: the inspection stays.
create or replace function public.buyer_decline_fixed_price(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_b public.bookings;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if public.booking_caller_role(v_b) is distinct from 'buyer' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_b.skip_status <> 'price_sent' then
    raise exception 'no_fixed_price' using errcode = '22023';
  end if;
  update public.bookings
     set skip_status = 'declined', skip_price_minor = null, skip_inclusions = '{}'::jsonb,
         state_version = state_version + 1, updated_at = timezone('utc', now())
   where id = p_booking_id;
  perform public.booking_write_event(p_booking_id, 'skip_inspection_declined', 'buyer', null,
    '{}'::jsonb, 'skip_price_declined:' || p_booking_id::text || ':' || (v_b.state_version + 1)::text);
  perform public.notify(
    public.booking_other_party(v_b, 'buyer')::text, 'vendor', 'booking_skip_declined',
    jsonb_build_object('booking_id', p_booking_id), null,
    'skip_price_declined:' || p_booking_id::text || ':' || (v_b.state_version + 1)::text,
    p_booking_id::text, null);
  return jsonb_build_object('ok', true, 'skip_status', 'declined', 'state_version', v_b.state_version + 1);
end;
$$;

revoke all on function public.buyer_decline_fixed_price(uuid) from public, anon;
grant execute on function public.buyer_decline_fixed_price(uuid) to authenticated;

-- Only an admin can open the skip path for a service that requires inspection.
create or replace function public.admin_override_skip_inspection(
  p_booking_id uuid,
  p_reason     text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_b public.bookings;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  update public.bookings
     set skip_override_reason = btrim(p_reason), skip_override_by = auth.uid(),
         state_version = state_version + 1, updated_at = timezone('utc', now())
   where id = p_booking_id;
  perform public.booking_write_event(p_booking_id, 'skip_inspection_override', 'admin', null,
    jsonb_build_object('reason', btrim(p_reason)),
    'skip_override:' || p_booking_id::text);
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(auth.uid()::text, 'admin'), 'skip_inspection_override', 'bookings', p_booking_id,
          jsonb_build_object('reason', btrim(p_reason)));
  return jsonb_build_object('ok', true, 'state_version', v_b.state_version + 1);
end;
$$;

revoke all on function public.admin_override_skip_inspection(uuid, text) from public, anon;
grant execute on function public.admin_override_skip_inspection(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Job price after the visit (same signature as P130; credit is capped and the
--    inclusions are kept), and one counter round with the ceiling guard
-- ---------------------------------------------------------------------------
create or replace function public.booking_vendor_send_job_price(
  p_booking_id         uuid,
  p_state_version      integer,
  p_job_price_minor    integer,
  p_includes_mats      boolean default false,
  p_includes_transport boolean default false,
  p_conditions         text    default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_booking public.bookings;
  v_credit  integer;
  v_balance integer;
  v_now     timestamptz := timezone('utc', now());
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_job_price_minor is null or p_job_price_minor <= 0 then
    raise exception 'invalid_job_price' using errcode = '22023';
  end if;

  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if public.booking_caller_role(v_booking) is distinct from 'vendor' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_booking.current_stage <> 'job_price' then
    raise exception 'wrong_stage' using errcode = '22023',
      detail = 'a job price can only be sent after the visit is done';
  end if;
  if p_state_version is distinct from v_booking.state_version then
    raise exception 'stale_state_version' using errcode = '40001';
  end if;

  -- The whole fee is credited, but never more than the job costs.
  v_credit  := least(greatest(v_booking.credited_fee_minor, 0), p_job_price_minor);
  v_balance := p_job_price_minor - v_credit;

  update public.bookings
     set job_price_minor     = p_job_price_minor,
         credited_fee_minor  = v_credit,
         balance_minor       = v_balance,
         total_minor         = p_job_price_minor,
         job_inclusions      = jsonb_build_object(
                                 'includes_materials', coalesce(p_includes_mats, false),
                                 'includes_transport', coalesce(p_includes_transport, false),
                                 'conditions', left(coalesce(p_conditions, ''), 1000)),
         job_counter_minor   = null,
         job_counter_status  = 'none',
         state_version       = state_version + 1,
         stage_timestamps    = stage_timestamps || jsonb_build_object('job_price_sent', v_now::text),
         updated_at          = v_now
   where id = p_booking_id;

  perform public.booking_write_event(
    p_booking_id, 'job_price_sent', 'vendor', p_job_price_minor,
    jsonb_build_object(
      'job_price_minor',    p_job_price_minor,
      'balance_minor',      v_balance,
      'credited_fee_minor', v_credit,
      'includes_materials', coalesce(p_includes_mats, false),
      'includes_transport', coalesce(p_includes_transport, false)),
    'job_price_sent:' || p_booking_id::text || ':' || (v_booking.state_version + 1)::text
  );

  perform public.notify(
    v_booking.buyer_user_id::text, 'buyer', 'booking_job_price_ready',
    jsonb_build_object('amount', public.format_naira_minor(p_job_price_minor), 'booking_id', p_booking_id),
    null,
    'job_price_ready:' || p_booking_id::text || ':' || (v_booking.state_version + 1)::text,
    p_booking_id::text, null
  );

  return jsonb_build_object(
    'ok', true, 'booking_id', p_booking_id,
    'job_price_minor', p_job_price_minor, 'credited_fee_minor', v_credit,
    'balance_minor', v_balance, 'state_version', v_booking.state_version + 1
  );
end;
$$;

revoke all on function public.booking_vendor_send_job_price(uuid, integer, integer, boolean, boolean, text)
  from public, anon;
grant execute on function public.booking_vendor_send_job_price(uuid, integer, integer, boolean, boolean, text)
  to authenticated;

-- Accepting a price that the fee already covers goes straight to service.
create or replace function public.booking_buyer_accept_job_price(
  p_booking_id    uuid,
  p_state_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_booking public.bookings;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if v_booking.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_booking.current_stage <> 'job_price' then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;
  if v_booking.job_price_minor is null then
    raise exception 'no_job_price' using errcode = '22023',
      detail = 'vendor has not sent a job price yet';
  end if;

  return public.booking_advance_stage(
    p_booking_id,
    case when v_booking.balance_minor > 0 then 'pay_balance' else 'service' end,
    'buyer', p_state_version,
    'job_price_accepted',
    v_booking.balance_minor,
    jsonb_build_object(
      'job_price_minor',    v_booking.job_price_minor,
      'balance_minor',      v_booking.balance_minor,
      'credited_fee_minor', v_booking.credited_fee_minor),
    'job_price_accepted:' || p_booking_id::text
  );
end;
$$;

revoke all on function public.booking_buyer_accept_job_price(uuid, integer) from public, anon;
grant execute on function public.booking_buyer_accept_job_price(uuid, integer) to authenticated;

-- One counter round. The counter must be below the vendor's price and within the
-- buyer's ceiling; both checks run here, never in the client.
create or replace function public.booking_buyer_counter_job_price(
  p_booking_id    uuid,
  p_state_version integer,
  p_counter_minor integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_b       public.bookings;
  v_ceiling integer;
  v_req     uuid;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_counter_minor is null or p_counter_minor <= 0 then
    raise exception 'invalid_counter' using errcode = '22023';
  end if;
  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if public.booking_caller_role(v_b) is distinct from 'buyer' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_b.current_stage <> 'job_price' or v_b.job_price_minor is null then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;
  if p_state_version is distinct from v_b.state_version then
    raise exception 'stale_state_version' using errcode = '40001';
  end if;
  if v_b.job_counter_round >= 1 then
    raise exception 'counter_round_used' using errcode = '22023';
  end if;
  if p_counter_minor >= v_b.job_price_minor then
    raise exception 'counter_not_lower' using errcode = '22023';
  end if;

  select q.request_id into v_req from public.quotes q where q.id = v_b.quote_id;
  if v_req is not null then
    v_ceiling := (public.negotiation_settings_for(v_req)->>'ceilingMinor')::integer;
    if v_ceiling is not null and p_counter_minor > v_ceiling then
      raise exception 'above_ceiling' using errcode = '22023';
    end if;
  end if;

  update public.bookings
     set job_counter_minor = p_counter_minor, job_counter_status = 'proposed',
         job_counter_round = job_counter_round + 1,
         state_version = state_version + 1, updated_at = timezone('utc', now())
   where id = p_booking_id;

  perform public.booking_write_event(p_booking_id, 'job_counter_proposed', 'buyer', p_counter_minor,
    jsonb_build_object('job_price_minor', v_b.job_price_minor),
    'job_counter:' || p_booking_id::text);

  perform public.notify(
    public.booking_other_party(v_b, 'buyer')::text, 'vendor', 'booking_job_counter_proposed',
    jsonb_build_object('booking_id', p_booking_id, 'amount', public.format_naira_minor(p_counter_minor)),
    null, 'job_counter:' || p_booking_id::text, p_booking_id::text, null);

  return jsonb_build_object('ok', true, 'job_counter_status', 'proposed',
    'job_counter_minor', p_counter_minor, 'state_version', v_b.state_version + 1);
end;
$$;

revoke all on function public.booking_buyer_counter_job_price(uuid, integer, integer) from public, anon;
grant execute on function public.booking_buyer_counter_job_price(uuid, integer, integer) to authenticated;

create or replace function public.booking_vendor_respond_job_counter(
  p_booking_id    uuid,
  p_state_version integer,
  p_accept        boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_b       public.bookings;
  v_credit  integer;
  v_balance integer;
  v_res     jsonb;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if public.booking_caller_role(v_b) is distinct from 'vendor' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_b.current_stage <> 'job_price' or v_b.job_counter_status <> 'proposed' then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;
  if p_state_version is distinct from v_b.state_version then
    raise exception 'stale_state_version' using errcode = '40001';
  end if;

  if not p_accept then
    update public.bookings
       set job_counter_status = 'declined', state_version = state_version + 1,
           updated_at = timezone('utc', now())
     where id = p_booking_id;
    perform public.booking_write_event(p_booking_id, 'job_counter_declined', 'vendor', null,
      '{}'::jsonb, 'job_counter_resp:' || p_booking_id::text);
    perform public.notify(v_b.buyer_user_id::text, 'buyer', 'booking_job_counter_declined',
      jsonb_build_object('booking_id', p_booking_id), null,
      'job_counter_resp:' || p_booking_id::text, p_booking_id::text, null);
    return jsonb_build_object('ok', true, 'job_counter_status', 'declined',
      'state_version', v_b.state_version + 1);
  end if;

  -- The vendor agrees to the buyer's number: it becomes the job price, and the
  -- buyer, who proposed it, goes straight to paying.
  v_credit  := least(v_b.credited_fee_minor, v_b.job_counter_minor);
  v_balance := v_b.job_counter_minor - v_credit;
  update public.bookings
     set job_price_minor = job_counter_minor, total_minor = job_counter_minor,
         credited_fee_minor = v_credit, balance_minor = v_balance,
         job_counter_status = 'accepted'
   where id = p_booking_id;

  perform public.booking_write_event(p_booking_id, 'job_counter_accepted', 'vendor',
    v_b.job_counter_minor, '{}'::jsonb, 'job_counter_resp:' || p_booking_id::text);

  v_res := public.booking_advance_stage(
    p_booking_id,
    case when v_balance > 0 then 'pay_balance' else 'service' end,
    'vendor', v_b.state_version,
    'job_price_accepted', v_balance,
    jsonb_build_object('job_price_minor', v_b.job_counter_minor, 'balance_minor', v_balance,
                       'credited_fee_minor', v_credit, 'via', 'counter'),
    'job_price_accepted:' || p_booking_id::text);

  perform public.notify(v_b.buyer_user_id::text, 'buyer', 'booking_job_counter_accepted',
    jsonb_build_object('booking_id', p_booking_id, 'amount', public.format_naira_minor(v_b.job_counter_minor)),
    null, 'job_counter_resp:' || p_booking_id::text, p_booking_id::text, null);

  return v_res || jsonb_build_object('job_price_minor', v_b.job_counter_minor, 'balance_minor', v_balance);
end;
$$;

revoke all on function public.booking_vendor_respond_job_counter(uuid, integer, boolean) from public, anon;
grant execute on function public.booking_vendor_respond_job_counter(uuid, integer, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Change requests (extra work)
-- ---------------------------------------------------------------------------
create table if not exists public.booking_extra_work (
  id            uuid primary key default gen_random_uuid(),
  booking_id    uuid not null references public.bookings (id) on delete cascade,
  requested_by  uuid not null references auth.users (id) on delete cascade,
  amount_minor  integer not null check (amount_minor > 0),
  reason        text not null check (char_length(reason) between 5 and 1000),
  photo_path    text check (photo_path is null or char_length(photo_path) <= 300),
  status        text not null default 'requested'
    check (status in ('pending_admin', 'requested', 'approved', 'declined', 'paid', 'cancelled')),
  over_cap      boolean not null default false,
  decided_by    uuid references auth.users (id) on delete set null,
  decided_at    timestamptz,
  decision_note text,
  payment_id    uuid references public.payments (id) on delete set null,
  started_at    timestamptz,
  created_at    timestamptz not null default timezone('utc', now()),
  updated_at    timestamptz not null default timezone('utc', now())
);

create unique index if not exists booking_extra_work_one_open_uidx
  on public.booking_extra_work (booking_id)
  where status in ('pending_admin', 'requested', 'approved');

create index if not exists booking_extra_work_booking_idx
  on public.booking_extra_work (booking_id, created_at desc);

drop trigger if exists booking_extra_work_set_updated_at on public.booking_extra_work;
create trigger booking_extra_work_set_updated_at
  before update on public.booking_extra_work
  for each row execute function public.set_updated_at();

alter table public.booking_extra_work enable row level security;

drop policy if exists booking_extra_work_select on public.booking_extra_work;
create policy booking_extra_work_select on public.booking_extra_work
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.bookings b
       where b.id = booking_extra_work.booking_id
         and (b.buyer_user_id = auth.uid()
              or exists (select 1 from public.vendor_profiles vp
                          where vp.id = b.vendor_profile_id and vp.user_id = auth.uid()))
    )
  );

drop policy if exists booking_extra_work_service on public.booking_extra_work;
create policy booking_extra_work_service on public.booking_extra_work
  for all to service_role using (true) with check (true);

revoke all on public.booking_extra_work from anon, authenticated;
grant select on public.booking_extra_work to authenticated;
grant select, insert, update on public.booking_extra_work to service_role;

create or replace function public.vendor_request_change(
  p_booking_id   uuid,
  p_amount_minor integer,
  p_reason       text,
  p_photo_path   text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_b      public.bookings;
  v_set    public.booking_policy_settings;
  v_cap    integer;
  v_status text;
  v_id     uuid;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if public.booking_caller_role(v_b) is distinct from 'vendor' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  -- Only once the job itself is paid, and before the vendor says it is done.
  if v_b.current_stage <> 'service' or v_b.vendor_marked_done_at is not null then
    raise exception 'job_not_paid' using errcode = '22023',
      detail = 'extra work can only be raised while the paid job is in progress';
  end if;
  if exists (select 1 from public.booking_extra_work c
              where c.booking_id = p_booking_id
                and c.status in ('pending_admin', 'requested', 'approved')) then
    raise exception 'change_request_open' using errcode = '22023';
  end if;

  v_set := public.get_booking_policy_settings();
  v_cap := floor(coalesce(v_b.job_price_minor, v_b.total_minor) * v_set.change_cap_pct / 100.0)::integer;
  v_status := case when v_b.extra_total_minor + p_amount_minor > v_cap
                   then 'pending_admin' else 'requested' end;

  insert into public.booking_extra_work
    (booking_id, requested_by, amount_minor, reason, photo_path, status, over_cap)
  values
    (p_booking_id, auth.uid(), p_amount_minor, btrim(p_reason), p_photo_path, v_status,
     v_status = 'pending_admin')
  returning id into v_id;

  perform public.booking_write_event(p_booking_id, 'change_requested', 'vendor', p_amount_minor,
    jsonb_build_object('change_id', v_id, 'needs_review', v_status = 'pending_admin'),
    'change_req:' || v_id::text);

  if v_status = 'requested' then
    perform public.notify(v_b.buyer_user_id::text, 'buyer', 'booking_change_requested',
      jsonb_build_object('booking_id', p_booking_id, 'amount', public.format_naira_minor(p_amount_minor)),
      null, 'change_req:' || v_id::text, p_booking_id::text, null);
  else
    perform public.notify(auth.uid()::text, 'vendor', 'booking_change_in_review',
      jsonb_build_object('booking_id', p_booking_id, 'amount', public.format_naira_minor(p_amount_minor)),
      null, 'change_review:' || v_id::text, p_booking_id::text, null);
    perform public.notify_admins(
      'system', 'Extra work needs review',
      'An extra work request is above the usual limit and needs a decision.',
      'booking_change_request', v_id::text, '/admin/requests/',
      'change_review:' || v_id::text, 'all', null, 'admin_operations');
  end if;

  return jsonb_build_object('ok', true, 'change_id', v_id, 'status', v_status);
end;
$$;

revoke all on function public.vendor_request_change(uuid, integer, text, text) from public, anon;
grant execute on function public.vendor_request_change(uuid, integer, text, text) to authenticated;

create or replace function public.buyer_respond_change_request(
  p_change_id uuid,
  p_approve   boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_c public.booking_extra_work;
  v_b public.bookings;
  v_new text;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_c from public.booking_extra_work where id = p_change_id for update;
  if not found then
    raise exception 'change_not_found' using errcode = 'P0002';
  end if;
  select * into v_b from public.bookings where id = v_c.booking_id for update;
  if public.booking_caller_role(v_b) is distinct from 'buyer' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_c.status = 'pending_admin' then
    raise exception 'awaiting_admin_review' using errcode = '22023';
  end if;
  if v_c.status in ('approved', 'declined') then
    -- A repeated tap changes nothing.
    return jsonb_build_object('ok', true, 'idempotent', true, 'status', v_c.status);
  end if;
  if v_c.status <> 'requested' then
    raise exception 'change_not_open' using errcode = '22023';
  end if;

  v_new := case when p_approve then 'approved' else 'declined' end;
  update public.booking_extra_work
     set status = v_new, decided_by = auth.uid(), decided_at = timezone('utc', now())
   where id = p_change_id;

  perform public.booking_write_event(v_c.booking_id,
    case when p_approve then 'change_approved' else 'change_declined' end,
    'buyer', v_c.amount_minor, jsonb_build_object('change_id', p_change_id),
    'change_resp:' || p_change_id::text);

  perform public.notify(public.booking_other_party(v_b, 'buyer')::text, 'vendor',
    case when p_approve then 'booking_change_approved' else 'booking_change_declined' end,
    jsonb_build_object('booking_id', v_c.booking_id, 'amount', public.format_naira_minor(v_c.amount_minor)),
    null, 'change_resp:' || p_change_id::text, v_c.booking_id::text, null);

  return jsonb_build_object('ok', true, 'status', v_new);
end;
$$;

revoke all on function public.buyer_respond_change_request(uuid, boolean) from public, anon;
grant execute on function public.buyer_respond_change_request(uuid, boolean) to authenticated;

-- Above the cap, an admin decides first. Approving sends it on to the buyer.
create or replace function public.admin_decide_change_request(
  p_change_id uuid,
  p_approve   boolean,
  p_note      text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_c public.booking_extra_work;
  v_b public.bookings;
  v_new text;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_note is null or char_length(btrim(p_note)) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into v_c from public.booking_extra_work where id = p_change_id for update;
  if not found then
    raise exception 'change_not_found' using errcode = 'P0002';
  end if;
  if v_c.status <> 'pending_admin' then
    raise exception 'change_not_in_review' using errcode = '22023';
  end if;
  select * into v_b from public.bookings where id = v_c.booking_id;

  v_new := case when p_approve then 'requested' else 'declined' end;
  update public.booking_extra_work
     set status = v_new, decided_by = auth.uid(), decided_at = timezone('utc', now()),
         decision_note = btrim(p_note)
   where id = p_change_id;

  perform public.booking_write_event(v_c.booking_id,
    case when p_approve then 'change_review_passed' else 'change_declined' end,
    'admin', v_c.amount_minor, jsonb_build_object('change_id', p_change_id),
    'change_admin:' || p_change_id::text);

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(auth.uid()::text, 'admin'), 'change_request_decided', 'booking_extra_work',
          p_change_id, jsonb_build_object('approve', p_approve, 'note', btrim(p_note)));

  if p_approve then
    perform public.notify(v_b.buyer_user_id::text, 'buyer', 'booking_change_requested',
      jsonb_build_object('booking_id', v_c.booking_id, 'amount', public.format_naira_minor(v_c.amount_minor)),
      null, 'change_req:' || p_change_id::text, v_c.booking_id::text, null);
  else
    perform public.notify(public.booking_other_party(v_b, 'buyer')::text, 'vendor',
      'booking_change_declined',
      jsonb_build_object('booking_id', v_c.booking_id, 'amount', public.format_naira_minor(v_c.amount_minor)),
      null, 'change_resp:' || p_change_id::text, v_c.booking_id::text, null);
  end if;

  return jsonb_build_object('ok', true, 'status', v_new);
end;
$$;

revoke all on function public.admin_decide_change_request(uuid, boolean, text) from public, anon;
grant execute on function public.admin_decide_change_request(uuid, boolean, text) to authenticated;

create or replace function public.vendor_cancel_change_request(p_change_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_c public.booking_extra_work;
  v_b public.bookings;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_c from public.booking_extra_work where id = p_change_id for update;
  if not found then
    raise exception 'change_not_found' using errcode = 'P0002';
  end if;
  select * into v_b from public.bookings where id = v_c.booking_id;
  if public.booking_caller_role(v_b) is distinct from 'vendor' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_c.status not in ('pending_admin', 'requested', 'approved') then
    raise exception 'change_not_open' using errcode = '22023';
  end if;
  if exists (select 1 from public.payments p
              where p.booking_id = v_c.booking_id and p.purpose = 'change_order'
                and p.meta->>'change_id' = p_change_id::text and p.status = 'paid') then
    raise exception 'change_already_paid' using errcode = '22023';
  end if;
  update public.booking_extra_work set status = 'cancelled' where id = p_change_id;
  perform public.booking_write_event(v_c.booking_id, 'change_cancelled', 'vendor', v_c.amount_minor,
    jsonb_build_object('change_id', p_change_id), 'change_cancel:' || p_change_id::text);
  return jsonb_build_object('ok', true, 'status', 'cancelled');
end;
$$;

revoke all on function public.vendor_cancel_change_request(uuid) from public, anon;
grant execute on function public.vendor_cancel_change_request(uuid) to authenticated;

-- The vendor may start extra work only after it is approved and paid.
create or replace function public.vendor_start_change_work(p_change_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_c public.booking_extra_work;
  v_b public.bookings;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_c from public.booking_extra_work where id = p_change_id for update;
  if not found then
    raise exception 'change_not_found' using errcode = 'P0002';
  end if;
  select * into v_b from public.bookings where id = v_c.booking_id;
  if public.booking_caller_role(v_b) is distinct from 'vendor' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_c.status <> 'paid' then
    raise exception 'extra_work_not_paid' using errcode = '22023',
      detail = 'extra work cannot start before it is approved and paid';
  end if;
  if v_c.started_at is null then
    update public.booking_extra_work set started_at = timezone('utc', now()) where id = p_change_id;
    perform public.booking_write_event(v_c.booking_id, 'change_work_started', 'vendor', v_c.amount_minor,
      jsonb_build_object('change_id', p_change_id), 'change_start:' || p_change_id::text);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.vendor_start_change_work(uuid) from public, anon;
grant execute on function public.vendor_start_change_work(uuid) to authenticated;

-- The vendor cannot say the job is done while extra work is unresolved.
create or replace function public.booking_vendor_mark_job_done(
  p_booking_id    uuid,
  p_state_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_booking public.bookings;
  v_now     timestamptz := timezone('utc', now());
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.vendor_profiles vp
    where vp.id = v_booking.vendor_profile_id and vp.user_id = v_uid
  ) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_booking.current_stage <> 'service' then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;
  if p_state_version is distinct from v_booking.state_version then
    raise exception 'stale_state_version' using errcode = '40001';
  end if;
  if exists (select 1 from public.booking_extra_work c
              where c.booking_id = p_booking_id
                and c.status in ('pending_admin', 'requested', 'approved')) then
    raise exception 'extra_work_unresolved' using errcode = '22023',
      detail = 'settle or cancel the extra work request first';
  end if;

  update public.bookings
     set vendor_marked_done_at = v_now,
         state_version = state_version + 1,
         updated_at = v_now
   where id = p_booking_id;

  perform public.booking_write_event(
    p_booking_id, 'vendor_marked_done', 'vendor', null,
    jsonb_build_object('marked_at', v_now::text),
    'vendor_done:' || p_booking_id::text
  );

  perform public.notify(
    v_booking.buyer_user_id::text, 'buyer', 'booking_vendor_marked_done',
    jsonb_build_object('booking_id', p_booking_id),
    null, 'vendor_done:' || p_booking_id::text, p_booking_id::text, null
  );

  return jsonb_build_object(
    'ok', true, 'booking_id', p_booking_id,
    'vendor_marked_done_at', v_now,
    'state_version', v_booking.state_version + 1
  );
end;
$$;

revoke all on function public.booking_vendor_mark_job_done(uuid, integer) from public, anon;
grant execute on function public.booking_vendor_mark_job_done(uuid, integer) to authenticated;
