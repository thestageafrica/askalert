-- Prompt 81 (completion): timers, edit/cancel rules, entitlements, attachments,
-- referral attribution, claim buyer_key merge, admin lifecycle, area check, buyer_get_request,
-- and admin-editable abuse caps (request.abuse_limits in app_settings).
-- Builds on 20260372000001_request_service_p81.sql.
-- Down: supabase/rollbacks/20260373000001_request_service_p81_complete.down.sql

-- ---------------------------------------------------------------------------
-- 0. Abuse caps: pilot defaults, editable by super admin and operations.
-- ---------------------------------------------------------------------------
insert into public.app_settings (key, value)
values ('request.abuse_limits', jsonb_build_object('perHour', 10, 'perDay', 30))
on conflict (key) do nothing;

create or replace function public.request_abuse_limits()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select jsonb_build_object(
        'perHour', greatest(1, least(coalesce((value ->> 'perHour')::integer, 10), 200)),
        'perDay', greatest(1, least(coalesce((value ->> 'perDay')::integer, 30), 1000))
      )
      from public.app_settings
      where key = 'request.abuse_limits'
    ),
    jsonb_build_object('perHour', 10, 'perDay', 30)
  );
$$;

revoke all on function public.request_abuse_limits() from public, anon;
grant execute on function public.request_abuse_limits() to authenticated, service_role;

create or replace function public.get_request_abuse_limits()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return public.request_abuse_limits();
end;
$$;

revoke all on function public.get_request_abuse_limits() from public, anon;
grant execute on function public.get_request_abuse_limits() to authenticated;

create or replace function public.set_request_abuse_limits(p_per_hour integer, p_per_day integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_per_hour is null or p_per_hour < 1 or p_per_hour > 200 then
    raise exception 'invalid_per_hour' using errcode = '22023';
  end if;
  if p_per_day is null or p_per_day < 1 or p_per_day > 1000 then
    raise exception 'invalid_per_day' using errcode = '22023';
  end if;
  if p_per_day < p_per_hour then
    raise exception 'invalid_per_day' using errcode = '22023';
  end if;

  insert into public.app_settings (key, value)
  values ('request.abuse_limits', jsonb_build_object('perHour', p_per_hour, 'perDay', p_per_day))
  on conflict (key) do update set value = excluded.value;

  if to_regclass('public.audit_log') is not null then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (
      v_uid::text,
      'request_abuse_limits_updated',
      'app_settings',
      null,
      jsonb_build_object('perHour', p_per_hour, 'perDay', p_per_day)
    );
  end if;

  return public.request_abuse_limits();
end;
$$;

revoke all on function public.set_request_abuse_limits(integer, integer) from public, anon;
grant execute on function public.set_request_abuse_limits(integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 1. Claim merge: when a WhatsApp ask is claimed, buyer_key becomes the user key.
-- ---------------------------------------------------------------------------
create or replace function public.requests_claim_buyer_key()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old_key text;
  v_new_key text;
begin
  if new.buyer_user_id is null then
    return new;
  end if;
  if old.buyer_user_id is not distinct from new.buyer_user_id
     and coalesce(new.buyer_key, '') like 'user:%' then
    return new;
  end if;

  v_old_key := old.buyer_key;
  v_new_key := 'user:' || new.buyer_user_id::text;
  new.buyer_key := v_new_key;

  if v_old_key is not null and v_old_key is distinct from v_new_key then
    update public.request_idempotency
       set buyer_key = v_new_key
     where buyer_key = v_old_key;
  end if;
  return new;
end;
$$;

drop trigger if exists requests_claim_buyer_key on public.requests;
create trigger requests_claim_buyer_key
before update of buyer_user_id on public.requests
for each row execute function public.requests_claim_buyer_key();

-- ---------------------------------------------------------------------------
-- 2. Entitlements: monthly plan limit for app users; free WhatsApp allowance.
-- ---------------------------------------------------------------------------
create or replace function public.request_monthly_limit(p_user_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit integer;
begin
  if p_user_id is null then
    return null;
  end if;

  select nullif((pv.limits ->> 'requestsPerMonth'), '')::integer
    into v_limit
    from public.subscriptions s
    join public.plan_versions pv on pv.plan_id = s.plan_id and pv.version = s.version
   where s.user_id = p_user_id
     and s.status = 'active'
     and s.starts_at <= timezone('utc', now())
     and s.ends_at > timezone('utc', now())
   order by s.starts_at desc
   limit 1;

  if v_limit is not null then
    return v_limit;
  end if;

  -- Implicit free plan when plans are seeded.
  select nullif((pv.limits ->> 'requestsPerMonth'), '')::integer
    into v_limit
    from public.plans p
    join public.plan_versions pv on pv.plan_id = p.id
   where p.slug = 'buyer_free' and p.disabled = false
   order by pv.version desc
   limit 1;

  return v_limit; -- null means no plan catalogue yet: skip entitlement, keep abuse limits
end;
$$;

revoke all on function public.request_monthly_limit(uuid) from public, anon, authenticated;

create or replace function public.request_check_entitlement(
  p_channel text,
  p_buyer_user_id uuid,
  p_whatsapp_identity_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit integer;
  v_used integer;
  v_allowance integer := 1;
  v_free_used integer;
begin
  if p_buyer_user_id is not null then
    v_limit := public.request_monthly_limit(p_buyer_user_id);
    if v_limit is null then
      return;
    end if;
    select count(*)::int into v_used
      from public.usage_events u
     where u.user_id = p_buyer_user_id
       and u.type = 'request'
       and u.created_at >= date_trunc('month', timezone('utc', now()));
    if v_used >= v_limit then
      raise exception 'plan_limit_reached' using errcode = 'P0001';
    end if;
    return;
  end if;

  -- WhatsApp-only: the inbound gate already checks, this is the hard stop.
  if p_channel = 'whatsapp' and p_whatsapp_identity_id is not null then
    select coalesce((value ->> 'allowance')::integer, 1) into v_allowance
      from public.app_settings where key = 'whatsapp.new_user_free_requests';
    select free_requests_used into v_free_used
      from public.whatsapp_identities
     where id = p_whatsapp_identity_id;
    if not found then
      raise exception 'buyer_required' using errcode = '22023';
    end if;
    if coalesce(v_free_used, 0) >= coalesce(v_allowance, 1) then
      raise exception 'plan_limit_reached' using errcode = 'P0001';
    end if;
  end if;
end;
$$;

revoke all on function public.request_check_entitlement(text, uuid, uuid) from public, anon, authenticated;


-- ---------------------------------------------------------------------------
-- 3. Timers: expire, pre-expiry nudge, escalate stuck asks to NEEDS_ADMIN.
-- ---------------------------------------------------------------------------
create or replace function public.request_schedule_timers(p_request_id uuid, p_mission_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expires timestamptz;
begin
  select expires_at into v_expires from public.missions where id = p_mission_id;
  -- The minute cron runs expire_missions. These jobs are the per-request path.
  perform public.enqueue_job(jsonb_build_object(
    'type', 'mission_expire',
    'missionId', p_mission_id,
    'requestId', p_request_id,
    'runAt', v_expires,
    'idempotencyKey', 'expire:' || p_mission_id::text
  ));
  perform public.enqueue_job(jsonb_build_object(
    'type', 'request_nudge',
    'missionId', p_mission_id,
    'requestId', p_request_id,
    'runAt', timezone('utc', now()) + interval '42 hours',
    'idempotencyKey', 'nudge:' || p_mission_id::text
  ));
  perform public.enqueue_job(jsonb_build_object(
    'type', 'request_escalate',
    'missionId', p_mission_id,
    'requestId', p_request_id,
    'runAt', timezone('utc', now()) + interval '6 hours',
    'idempotencyKey', 'escalate:' || p_mission_id::text
  ));
end;
$$;

revoke all on function public.request_schedule_timers(uuid, uuid) from public, anon, authenticated;

create or replace function public.request_run_timers(p_batch_size integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expired jsonb;
  v_nudged integer := 0;
  v_escalated integer := 0;
  r record;
begin
  v_expired := public.expire_missions(p_batch_size);

  -- Pre-expiry nudge: within 6 hours of expiry, once, for open asks.
  for r in
    select m.id as mission_id, m.request_id
      from public.missions m
      join public.requests req on req.id = m.request_id
     where m.status not in ('BOOKED', 'EXPIRED', 'CANCELLED')
       and m.expires_at is not null
       and m.expires_at > timezone('utc', now())
       and m.expires_at <= timezone('utc', now()) + interval '6 hours'
       and req.lifecycle not in ('CANCELLED', 'CLOSED', 'EXPIRED', 'COMPLETED', 'BOOKED', 'IN_PROGRESS')
       and not exists (
         select 1 from public.request_events e
          where e.request_id = m.request_id and e.kind = 'nudge'
            and e.data ->> 'reason' = 'pre_expiry'
       )
     order by m.expires_at
     limit greatest(p_batch_size, 1)
  loop
    perform public.request_record_event(
      r.request_id, 'nudge', 'system', null,
      jsonb_build_object('reason', 'pre_expiry', 'missionId', r.mission_id)
    );
    v_nudged := v_nudged + 1;
  end loop;

  -- Escalate: still MATCHING or OUTREACH after 6 hours with no offers → NEEDS_ADMIN.
  for r in
    select req.id as request_id, m.id as mission_id, req.lifecycle
      from public.requests req
      join public.missions m on m.request_id = req.id
     where req.lifecycle in ('MATCHING', 'OUTREACH', 'COLLECTING', 'SUBMITTED')
       and m.state_entered_at < timezone('utc', now()) - interval '6 hours'
       and m.status not in ('BOOKED', 'EXPIRED', 'CANCELLED')
       and not exists (select 1 from public.offers o where o.mission_id = m.id)
     order by m.state_entered_at
     limit greatest(p_batch_size, 1)
  loop
    update public.requests
       set lifecycle = 'NEEDS_ADMIN'
     where id = r.request_id
       and lifecycle is distinct from 'NEEDS_ADMIN';
    if found then
      perform public.request_record_event(
        r.request_id, 'admin_action', 'system', null,
        jsonb_build_object('reason', 'sla_no_quotes', 'from', r.lifecycle)
      );
      v_escalated := v_escalated + 1;
    end if;
  end loop;

  -- Mirror expire into an expired event when lifecycle just became EXPIRED.
  for r in
    select req.id as request_id
      from public.requests req
      join public.missions m on m.request_id = req.id
     where req.lifecycle = 'EXPIRED'
       and m.status = 'EXPIRED'
       and not exists (
         select 1 from public.request_events e
          where e.request_id = req.id and e.kind = 'expired'
       )
     limit greatest(p_batch_size, 1)
  loop
    perform public.request_record_event(r.request_id, 'expired', 'system', null, '{}'::jsonb);
  end loop;

  return jsonb_build_object(
    'expired', coalesce(v_expired ->> 'expired', '0')::integer,
    'nudged', v_nudged,
    'escalated', v_escalated
  );
end;
$$;

revoke all on function public.request_run_timers(integer) from public, anon, authenticated;
grant execute on function public.request_run_timers(integer) to service_role;

do $outer$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'askalert-request-timers-every-minute';
exception when others then null;
end;
$outer$;

do $outer$
begin
  perform cron.schedule(
    'askalert-request-timers-every-minute',
    '* * * * *',
    $job$select public.request_run_timers(50);$job$
  );
exception
  when others then
    raise notice 'pg_cron request timers schedule skipped: %', sqlerrm;
end;
$outer$;

-- Handle delayed request_nudge / request_escalate from the job queue.
create or replace function public.process_mission_job(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_type text := coalesce(p_payload ->> 'type', '');
  v_mission_id uuid;
  v_request_id uuid;
  v_mission public.missions%rowtype;
  v_request public.requests%rowtype;
  v_idem text;
  v_nudged integer := 0;
  v_ignored integer := 0;
  v_run_at timestamptz;
  r record;
begin
  v_mission_id := nullif(p_payload ->> 'missionId', '')::uuid;
  v_request_id := nullif(p_payload ->> 'requestId', '')::uuid;
  v_run_at := nullif(p_payload ->> 'runAt', '')::timestamptz;

  if v_run_at is not null and v_run_at > timezone('utc', now()) then
    return jsonb_build_object('ok', true, 'deferred', true, 'runAt', v_run_at);
  end if;

  if v_type in ('request_nudge', 'request_escalate') then
    -- The cron path owns these; the queued job is a backup that reuses request_run_timers.
    return public.request_run_timers(20);
  end if;

  if v_mission_id is null then
    return jsonb_build_object('ok', false, 'reason', 'missing_mission_id');
  end if;

  select * into v_mission from public.missions where id = v_mission_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'mission_not_found');
  end if;

  select * into v_request from public.requests where id = v_mission.request_id;

  v_idem := coalesce(p_payload ->> 'idempotencyKey', v_type || ':' || v_mission_id::text);

  if v_type = 'mission_expire' then
    return public.transition_mission(
      v_mission_id,
      'EXPIRED'::public.mission_status,
      v_idem
    );
  end if;

  if v_mission.expires_at is not null and v_mission.expires_at < timezone('utc', now())
     and v_mission.status not in ('BOOKED', 'EXPIRED', 'CANCELLED') then
    return public.transition_mission(v_mission_id, 'EXPIRED'::public.mission_status, 'expire:' || v_mission_id::text);
  end if;

  if v_type = 'mission_nudge' then
    for r in
      select *
      from public.mission_candidates
      where mission_id = v_mission_id
        and status = 'contacted'
        and nudged_at is null
        and contacted_at is not null
        and contacted_at < timezone('utc', now()) - interval '60 minutes'
    loop
      update public.mission_candidates
      set status = 'nudged',
          nudged_at = timezone('utc', now()),
          updated_at = timezone('utc', now())
      where id = r.id;
      v_nudged := v_nudged + 1;
    end loop;
    if v_nudged > 0 then
      perform public.request_record_event(
        v_mission.request_id, 'nudge', 'system', null,
        jsonb_build_object('reason', 'vendor_nudge', 'count', v_nudged)
      );
    end if;
    return jsonb_build_object('ok', true, 'nudged', v_nudged);
  end if;

  if v_type = 'mission_tick' then
    if v_mission.status = 'DRAFT' then
      return public.transition_mission(v_mission_id, 'CLARIFYING'::public.mission_status, v_idem);
    elsif v_mission.status = 'CLARIFYING' then
      return public.transition_mission(v_mission_id, 'SEARCHING'::public.mission_status, v_idem);
    elsif v_mission.status = 'OUTREACH' then
      if exists (
        select 1 from public.mission_candidates
        where mission_id = v_mission_id
          and status in ('contacted', 'nudged', 'responded', 'ignored', 'declined')
      ) then
        return public.transition_mission(v_mission_id, 'COLLECTING'::public.mission_status, v_idem);
      end if;
    elsif v_mission.status = 'COLLECTING' then
      if exists (select 1 from public.offers where mission_id = v_mission_id and status = 'pending') then
        return public.transition_mission(v_mission_id, 'RANKING'::public.mission_status, v_idem);
      end if;
      if v_mission.collect_deadline_at is not null
         and v_mission.collect_deadline_at < timezone('utc', now()) then
        for r in
          select id from public.mission_candidates
          where mission_id = v_mission_id
            and status in ('contacted', 'nudged')
        loop
          update public.mission_candidates
          set status = 'ignored', updated_at = timezone('utc', now())
          where id = r.id;
          v_ignored := v_ignored + 1;
        end loop;
        return public.transition_mission(
          v_mission_id,
          'AWAITING_USER'::public.mission_status,
          v_idem || ':collect_deadline'
        );
      end if;
    elsif v_mission.status = 'RANKING' then
      return public.transition_mission(v_mission_id, 'AWAITING_USER'::public.mission_status, v_idem);
    end if;

    return jsonb_build_object('ok', true, 'status', v_mission.status, 'noop', true);
  end if;

  return jsonb_build_object('ok', false, 'reason', 'unknown_mission_job_type');
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Cancel and edit rules.
-- ---------------------------------------------------------------------------
create or replace function public.request_cancel(
  p_request_id uuid,
  p_actor uuid,
  p_channel text,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.requests;
  v_mission public.missions;
  v_quotes integer := 0;
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
begin
  select * into v_req from public.requests where id = p_request_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_req.status in ('cancelled', 'closed') or v_req.lifecycle in ('CANCELLED', 'CLOSED', 'COMPLETED') then
    raise exception 'already_closed' using errcode = '22023';
  end if;

  select * into v_mission from public.missions where request_id = p_request_id;
  if found and v_mission.status = 'BOOKED' then
    raise exception 'already_booked' using errcode = '22023';
  end if;
  if v_req.lifecycle in ('BOOKED', 'IN_PROGRESS') then
    raise exception 'already_booked' using errcode = '22023';
  end if;

  select count(*)::int into v_quotes
    from public.offers o
   where o.mission_id = v_mission.id and o.status in ('pending', 'accepted');

  -- After quotes: still allowed to cancel before booking; withdraw open offers.
  if v_quotes > 0 and v_mission.id is not null then
    update public.offers
       set status = 'declined'
     where mission_id = v_mission.id and status = 'pending';
    begin
      update public.vendor_leads
         set status = 'withdrawn'
       where request_id = p_request_id and status in ('pending_send', 'sent', 'viewed');
    exception when undefined_table or undefined_column then
      null;
    end;
  end if;

  update public.requests
     set status = 'cancelled',
         need_payload = need_payload || jsonb_build_object('cancel_reason', v_reason)
   where id = p_request_id;

  if v_mission.id is not null then
    perform public.transition_mission(v_mission.id, 'CANCELLED'::public.mission_status, 'cancel:' || p_request_id::text);
    -- Fallback if transition refused (already terminal elsewhere).
    update public.missions
       set status = 'CANCELLED',
           state_entered_at = timezone('utc', now())
     where id = v_mission.id and status is distinct from 'CANCELLED';
  end if;

  -- Ensure lifecycle landed on CANCELLED even if status trigger already moved it.
  update public.requests
     set lifecycle = 'CANCELLED'
   where id = p_request_id and lifecycle is distinct from 'CANCELLED';

  perform public.request_record_event(
    p_request_id, 'cancelled', p_channel, p_actor,
    jsonb_build_object('reason', v_reason, 'hadQuotes', v_quotes > 0)
  );

  -- Notify vendors who had open offers (in-app), when the notifications table exists.
  begin
    insert into public.notifications (user_id, event_type, title, body, url)
    select distinct o.vendor_user_id::text,
           'request_cancelled',
           'A request was cancelled',
           'A buyer cancelled a request you were quoting on.',
           '/vendor/leads/'
      from public.offers o
     where o.mission_id = v_mission.id
       and o.vendor_user_id is not null;
  exception when undefined_table or undefined_column then
    null;
  end;

  return jsonb_build_object(
    'request_id', p_request_id,
    'status', 'cancelled',
    'lifecycle', 'CANCELLED',
    'had_quotes', v_quotes > 0
  );
end;
$$;

revoke all on function public.request_cancel(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.request_cancel(uuid, uuid, text, text) to service_role;

create or replace function public.buyer_cancel_request(
  p_request_id uuid,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.requests;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_req from public.requests where id = p_request_id and buyer_user_id = v_uid;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return public.request_cancel(p_request_id, v_uid, 'app', p_reason);
end;
$$;

revoke all on function public.buyer_cancel_request(uuid, text) from public, anon;
grant execute on function public.buyer_cancel_request(uuid, text) to authenticated;

create or replace function public.request_edit(
  p_request_id uuid,
  p_actor uuid,
  p_channel text,
  p_patch jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.requests;
  v_mission public.missions;
  v_quotes integer := 0;
  v_patch jsonb := coalesce(p_patch, '{}'::jsonb);
  v_items jsonb;
  v_elem jsonb;
  v_slug text;
  v_qty integer;
  v_slugs text[] := array[]::text[];
  v_notes text;
  v_venue text;
  v_budget_min integer;
  v_budget_max integer;
  v_start date;
  v_end date;
  v_structured jsonb;
begin
  select * into v_req from public.requests where id = p_request_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_req.lifecycle not in ('SUBMITTED', 'MATCHING', 'OUTREACH', 'COLLECTING') then
    raise exception 'edit_not_allowed' using errcode = '22023';
  end if;

  select * into v_mission from public.missions where request_id = p_request_id;
  select count(*)::int into v_quotes
    from public.offers o where o.mission_id = v_mission.id and o.status in ('pending', 'accepted');
  if v_quotes > 0 then
    raise exception 'edit_after_quotes' using errcode = '22023';
  end if;

  v_notes := nullif(btrim(coalesce(v_patch->>'notes', '')), '');
  if v_notes is not null and char_length(v_notes) > 1000 then
    raise exception 'text_too_long' using errcode = '22023';
  end if;
  v_venue := nullif(btrim(coalesce(v_patch->>'venueText', '')), '');
  if v_venue is not null and char_length(v_venue) > 240 then
    raise exception 'text_too_long' using errcode = '22023';
  end if;

  if v_patch ? 'budgetMinMinor' then
    v_budget_min := public.request_p81_minor(v_patch->'budgetMinMinor');
  else
    v_budget_min := v_req.budget_min_minor;
  end if;
  if v_patch ? 'budgetMaxMinor' then
    v_budget_max := public.request_p81_minor(v_patch->'budgetMaxMinor');
  else
    v_budget_max := v_req.budget_max_minor;
  end if;
  if v_budget_min is not null and v_budget_max is not null and v_budget_min > v_budget_max then
    raise exception 'budget_invalid' using errcode = '22023';
  end if;

  if nullif(btrim(coalesce(v_patch->>'startDate', '')), '') is not null then
    begin
      v_start := (v_patch->>'startDate')::date;
    exception when others then
      raise exception 'date_invalid' using errcode = '22023';
    end;
    if v_start < (timezone('Africa/Lagos', now()))::date then
      raise exception 'date_in_past' using errcode = '22023';
    end if;
  end if;
  if nullif(btrim(coalesce(v_patch->>'endDate', '')), '') is not null then
    begin
      v_end := (v_patch->>'endDate')::date;
    exception when others then
      raise exception 'date_invalid' using errcode = '22023';
    end;
  end if;

  if jsonb_typeof(v_patch->'items') = 'array' then
    if jsonb_array_length(v_patch->'items') = 0 or jsonb_array_length(v_patch->'items') > 30 then
      raise exception 'items_required' using errcode = '22023';
    end if;
    v_items := '[]'::jsonb;
    for v_elem in select e.value from jsonb_array_elements(v_patch->'items') as e(value) loop
      v_slug := btrim(coalesce(v_elem->>'serviceSlug', ''));
      if v_slug = '' or v_slug = any(v_slugs) then
        raise exception 'item_invalid' using errcode = '22023';
      end if;
      begin
        v_qty := (v_elem->>'quantity')::integer;
      exception when others then
        raise exception 'quantity_invalid' using errcode = '22023';
      end;
      if v_qty is null or v_qty < 1 or v_qty > 1000 then
        raise exception 'quantity_invalid' using errcode = '22023';
      end if;
      v_slugs := array_append(v_slugs, v_slug);
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'serviceSlug', v_slug,
        'quantity', v_qty,
        'attributes', coalesce(v_elem->'attributes', '{}'::jsonb)
      ));
    end loop;

    delete from public.request_items where request_id = p_request_id;
    insert into public.request_items (request_id, service_slug, quantity, attributes, sort_order)
    select p_request_id, e.value->>'serviceSlug', (e.value->>'quantity')::integer, e.value->'attributes', e.ord - 1
      from jsonb_array_elements(v_items) with ordinality as e(value, ord);
  end if;

  v_structured := coalesce(v_req.need_payload->'structured', '{}'::jsonb)
    || jsonb_strip_nulls(jsonb_build_object(
      'items', v_items,
      'notes', v_notes,
      'venueText', v_venue,
      'startDate', v_start,
      'endDate', v_end,
      'budgetMinMinor', v_budget_min,
      'budgetMaxMinor', v_budget_max
    ));

  update public.requests
     set budget_min_minor = v_budget_min,
         budget_max_minor = v_budget_max,
         need_payload = v_req.need_payload || jsonb_build_object('structured', v_structured)
                        || case when v_notes is not null then jsonb_build_object('notes', v_notes) else '{}'::jsonb end
   where id = p_request_id;

  perform public.request_record_event(
    p_request_id, 'edited', p_channel, p_actor,
    jsonb_build_object('fields', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(v_patch) as k))
  );

  return jsonb_build_object('request_id', p_request_id, 'lifecycle', v_req.lifecycle, 'edited', true);
end;
$$;

revoke all on function public.request_edit(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.request_edit(uuid, uuid, text, jsonb) to service_role;

create or replace function public.buyer_edit_request(p_request_id uuid, p_patch jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not exists (select 1 from public.requests where id = p_request_id and buyer_user_id = v_uid) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return public.request_edit(p_request_id, v_uid, 'app', p_patch);
end;
$$;

revoke all on function public.buyer_edit_request(uuid, jsonb) from public, anon;
grant execute on function public.buyer_edit_request(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Attachments helper (photos + one voice note), limits from Prompt 58.
-- ---------------------------------------------------------------------------
create or replace function public.request_link_attachments(
  p_request_id uuid,
  p_media_ids uuid[],
  p_max_photos integer default 4
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_photos integer := 0;
  v_voice integer := 0;
  v_id uuid;
  v_kind text;
  v_linked integer := 0;
begin
  if p_media_ids is null or array_length(p_media_ids, 1) is null then
    return 0;
  end if;
  if array_length(p_media_ids, 1) > (coalesce(p_max_photos, 4) + 1) then
    raise exception 'attachments_too_many' using errcode = '22023';
  end if;

  foreach v_id in array p_media_ids loop
    select media_kind into v_kind from public.message_media where id = v_id and status = 'stored';
    if not found then
      raise exception 'attachment_not_found' using errcode = '22023';
    end if;
    if v_kind = 'image' then
      v_photos := v_photos + 1;
      if v_photos > coalesce(p_max_photos, 4) then
        raise exception 'attachments_too_many' using errcode = '22023';
      end if;
    elsif v_kind = 'audio' then
      v_voice := v_voice + 1;
      if v_voice > 1 then
        raise exception 'attachments_too_many' using errcode = '22023';
      end if;
    else
      raise exception 'attachment_invalid' using errcode = '22023';
    end if;

    insert into public.request_media (request_id, message_media_id)
    values (p_request_id, v_id)
    on conflict do nothing;
    update public.message_media set request_id = p_request_id where id = v_id;
    v_linked := v_linked + 1;
  end loop;
  return v_linked;
end;
$$;

revoke all on function public.request_link_attachments(uuid, uuid[], integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Replace request_create with the complete version.
-- ---------------------------------------------------------------------------
create or replace function public.request_create(
  p_channel text,
  p_buyer_user_id uuid,
  p_whatsapp_buyer_id uuid,
  p_whatsapp_identity_id uuid,
  p_payload jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payload jsonb;
  v_category text;
  v_location text;
  v_type text;
  v_involvement text;
  v_source text;
  v_buyer_key text;
  v_elem jsonb;
  v_items jsonb := '[]'::jsonb;
  v_items_sorted jsonb;
  v_item_count integer;
  v_slugs text[] := array[]::text[];
  v_slug text;
  v_qty integer;
  v_text text;
  v_start date;
  v_end date;
  v_budget_min integer;
  v_budget_max integer;
  v_version_id uuid;
  v_version_number integer := 0;
  v_snapshot jsonb;
  v_category_json jsonb;
  v_geo jsonb;
  v_fingerprint text;
  v_existing_id uuid;
  v_recent integer;
  v_request_id uuid;
  v_mission_id uuid;
  v_ref text;
  v_structured jsonb;
  v_need jsonb;
  v_referral text;
  v_inspection boolean := false;
  v_media_ids uuid[] := array[]::uuid[];
  v_media_id uuid;
  v_start_time text;
  v_limit_hour integer;
  v_limit_day integer;
begin
  if p_channel not in ('app', 'web', 'whatsapp', 'admin') then
    raise exception 'channel_invalid' using errcode = '22023';
  end if;
  v_source := case p_channel when 'whatsapp' then 'whatsapp' when 'admin' then 'agent' else 'web' end;

  if p_whatsapp_identity_id is not null then
    v_buyer_key := 'wa:' || p_whatsapp_identity_id::text;
  elsif p_buyer_user_id is not null then
    v_buyer_key := 'user:' || p_buyer_user_id::text;
  else
    raise exception 'buyer_required' using errcode = '22023';
  end if;

  perform public.request_check_entitlement(p_channel, p_buyer_user_id, p_whatsapp_identity_id);

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'payload_invalid' using errcode = '22023';
  end if;
  v_payload := p_payload - 'catalogVersion';

  v_category := btrim(coalesce(v_payload->>'categorySlug', ''));
  if v_category = '' then
    raise exception 'category_required' using errcode = '22023';
  end if;
  v_location := btrim(coalesce(v_payload->>'locationSlug', ''));
  if v_location = '' then
    raise exception 'location_required' using errcode = '22023';
  end if;
  v_type := nullif(btrim(coalesce(v_payload->>'typeSlug', '')), '');
  v_involvement := coalesce(nullif(v_payload->>'involvement', ''), 'assist');
  if v_involvement not in ('match', 'relay', 'assist', 'autopilot') then
    raise exception 'involvement_invalid' using errcode = '22023';
  end if;
  v_start_time := nullif(btrim(coalesce(v_payload->>'startTime', '')), '');
  if v_start_time is not null and v_start_time !~ '^\d{2}:\d{2}$' then
    raise exception 'time_invalid' using errcode = '22023';
  end if;

  if char_length(coalesce(v_payload->>'title', '')) > 160
     or char_length(coalesce(v_payload->>'venueText', '')) > 240
     or char_length(coalesce(v_payload->>'notes', '')) > 1000
     or char_length(coalesce(v_payload->>'summary', '')) > 2000 then
    raise exception 'text_too_long' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(v_payload->'answers', '{}'::jsonb)) <> 'object' then
    raise exception 'payload_invalid' using errcode = '22023';
  end if;

  select v.id, v.version_number, v.snapshot
    into v_version_id, v_version_number, v_snapshot
    from public.catalog_versions v
   where v.id = public.catalog_p80_current_version_id();

  if v_version_id is not null then
    select e.value into v_category_json
      from jsonb_array_elements(coalesce(v_snapshot->'categories', '[]'::jsonb)) as e(value)
     where e.value->>'category_slug' = v_category
     limit 1;

    if v_category_json is null or v_category_json->>'status' = 'draft' then
      raise exception 'category_not_found' using errcode = '22023';
    end if;
    if v_category_json->>'status' = 'paused' then
      raise exception 'category_paused' using errcode = '22023';
    end if;
    if v_category_json->>'status' = 'archived' then
      raise exception 'category_archived' using errcode = '22023';
    end if;
    if v_type is not null and not exists (
      select 1 from jsonb_array_elements(coalesce(v_category_json->'types', '[]'::jsonb)) as t(value)
       where t.value->>'slug' = v_type and coalesce(t.value->>'status', 'active') = 'active'
    ) then
      raise exception 'type_not_found' using errcode = '22023';
    end if;
  end if;

  -- Location: if the published geography names this slug as paused or archived, refuse.
  -- A slug that is not in the snapshot is still allowed (seed areas such as lagos:lekki).
  begin
    select snapshot into v_geo
      from public.geo_versions
     order by version_number desc
     limit 1;
    if v_geo is not null and exists (
      select 1 from jsonb_array_elements(coalesce(v_geo->'nodes', '[]'::jsonb)) as n(value)
       where n.value->>'slug' = v_location
         and coalesce(n.value->>'status', 'active') in ('paused', 'archived', 'draft')
    ) then
      raise exception 'location_paused' using errcode = '22023';
    end if;
  exception when undefined_table then
    null;
  end;

  if coalesce(jsonb_typeof(v_payload->'items'), '') <> 'array' then
    raise exception 'items_required' using errcode = '22023';
  end if;
  if jsonb_array_length(v_payload->'items') = 0 then
    raise exception 'items_required' using errcode = '22023';
  end if;
  if jsonb_array_length(v_payload->'items') > 30 then
    raise exception 'items_too_many' using errcode = '22023';
  end if;

  for v_elem in select e.value from jsonb_array_elements(v_payload->'items') as e(value) loop
    if jsonb_typeof(v_elem) <> 'object' then
      raise exception 'item_invalid' using errcode = '22023';
    end if;
    v_slug := btrim(coalesce(v_elem->>'serviceSlug', ''));
    if v_slug = '' or char_length(v_slug) > 80 then
      raise exception 'item_invalid' using errcode = '22023';
    end if;
    if v_slug = any(v_slugs) then
      raise exception 'duplicate_service' using errcode = '22023';
    end if;
    begin
      v_qty := (v_elem->>'quantity')::integer;
    exception when others then
      v_qty := null;
    end;
    if v_qty is null or v_qty < 1 or v_qty > 1000 then
      raise exception 'quantity_invalid' using errcode = '22023';
    end if;
    if jsonb_typeof(coalesce(v_elem->'attributes', '{}'::jsonb)) <> 'object' then
      raise exception 'item_invalid' using errcode = '22023';
    end if;
    if v_category_json is not null and not exists (
      select 1 from jsonb_array_elements(coalesce(v_category_json->'services', '[]'::jsonb)) as s(value)
       where s.value->>'slug' = v_slug and coalesce(s.value->>'status', 'active') = 'active'
    ) then
      raise exception 'service_not_found' using errcode = '22023';
    end if;
    if v_category_json is not null and exists (
      select 1 from jsonb_array_elements(coalesce(v_category_json->'services', '[]'::jsonb)) as s(value)
       where s.value->>'slug' = v_slug
         and (
           coalesce((s.value->>'requires_inspection')::boolean, false)
           or coalesce(s.value->>'inspection_mode', '') in ('required', 'offer')
         )
    ) then
      v_inspection := true;
    end if;

    v_slugs := array_append(v_slugs, v_slug);
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'serviceSlug', v_slug,
      'quantity', v_qty,
      'attributes', coalesce(v_elem->'attributes', '{}'::jsonb)
    ));
  end loop;
  v_item_count := jsonb_array_length(v_items);

  select coalesce(jsonb_agg(e.value order by e.value->>'serviceSlug'), '[]'::jsonb)
    into v_items_sorted
    from jsonb_array_elements(v_items) as e(value);

  v_text := nullif(btrim(coalesce(v_payload->>'startDate', '')), '');
  if v_text is not null then
    if v_text !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'date_invalid' using errcode = '22023';
    end if;
    begin
      v_start := v_text::date;
    exception when others then
      raise exception 'date_invalid' using errcode = '22023';
    end;
    if v_start < (timezone('Africa/Lagos', now()))::date then
      raise exception 'date_in_past' using errcode = '22023';
    end if;
  end if;
  v_text := nullif(btrim(coalesce(v_payload->>'endDate', '')), '');
  if v_text is not null then
    begin
      v_end := v_text::date;
    exception when others then
      raise exception 'date_invalid' using errcode = '22023';
    end;
    if v_start is not null and v_end < v_start then
      raise exception 'date_invalid' using errcode = '22023';
    end if;
  end if;

  v_budget_min := public.request_p81_minor(v_payload->'budgetMinMinor');
  v_budget_max := public.request_p81_minor(v_payload->'budgetMaxMinor');
  if v_budget_min is not null and v_budget_max is not null and v_budget_min > v_budget_max then
    raise exception 'budget_invalid' using errcode = '22023';
  end if;

  -- Attachments: optional array of message_media ids.
  if v_payload ? 'attachmentMediaIds' then
    if jsonb_typeof(v_payload->'attachmentMediaIds') <> 'array' then
      raise exception 'attachment_invalid' using errcode = '22023';
    end if;
    for v_elem in select e.value from jsonb_array_elements(v_payload->'attachmentMediaIds') as e(value) loop
      begin
        v_media_id := (v_elem #>> '{}')::uuid;
      exception when others then
        raise exception 'attachment_invalid' using errcode = '22023';
      end;
      v_media_ids := array_append(v_media_ids, v_media_id);
    end loop;
  end if;

  if p_idempotency_key is not null then
    if char_length(btrim(p_idempotency_key)) = 0 or char_length(p_idempotency_key) > 500 then
      raise exception 'idempotency_key_invalid' using errcode = '22023';
    end if;
    select i.request_id into v_existing_id
      from public.request_idempotency i
     where i.buyer_key = v_buyer_key and i.idempotency_key = p_idempotency_key;
    if found then
      return public.request_p81_result(v_existing_id, true, false);
    end if;
  end if;

  v_fingerprint := md5(jsonb_build_object(
    'category', v_category,
    'type', v_type,
    'location', v_location,
    'start', v_start,
    'end', v_end,
    'budgetMin', v_budget_min,
    'budgetMax', v_budget_max,
    'items', v_items_sorted
  )::text);

  select r.id into v_existing_id
    from public.requests r
   where r.buyer_key = v_buyer_key
     and r.dedupe_key = v_fingerprint
     and r.status <> 'cancelled'
     and r.created_at > now() - interval '10 minutes'
   order by r.created_at desc
   limit 1;
  if found then
    return public.request_p81_result(v_existing_id, false, true);
  end if;

  -- Abuse caps from app_settings (admin Settings page). Defaults 10/hour and 30/day.
  select (lim ->> 'perHour')::integer, (lim ->> 'perDay')::integer
    into v_limit_hour, v_limit_day
    from (select public.request_abuse_limits() as lim) q;

  select count(*) into v_recent from public.requests r
   where r.buyer_key = v_buyer_key and r.created_at > now() - interval '1 hour';
  if v_recent >= v_limit_hour then
    raise exception 'too_many_requests' using errcode = '53400';
  end if;
  select count(*) into v_recent from public.requests r
   where r.buyer_key = v_buyer_key and r.created_at > now() - interval '24 hours';
  if v_recent >= v_limit_day then
    raise exception 'too_many_requests' using errcode = '53400';
  end if;

  if p_whatsapp_identity_id is not null then
    select nullif(referral_code_attributed, '') into v_referral
      from public.whatsapp_identities where id = p_whatsapp_identity_id;
  end if;
  v_referral := coalesce(nullif(btrim(coalesce(v_payload->>'referralCode', '')), ''), v_referral);

  v_structured := jsonb_strip_nulls(v_payload || jsonb_build_object(
    'categorySlug', v_category,
    'locationSlug', v_location,
    'typeSlug', v_type,
    'items', v_items,
    'involvement', v_involvement,
    'startDate', v_start,
    'endDate', v_end,
    'startTime', v_start_time,
    'budgetMinMinor', v_budget_min,
    'budgetMaxMinor', v_budget_max,
    'requiresInspection', case when v_inspection then true else null end,
    'referralCode', v_referral
  ));
  v_need := jsonb_strip_nulls(jsonb_build_object(
    'catalogVersion', v_version_number,
    'title', nullif(v_payload->>'title', ''),
    'categoryName', nullif(v_payload->>'categoryName', ''),
    'involvement', v_involvement,
    'answers', coalesce(v_payload->'answers', '{}'::jsonb),
    'summary', nullif(v_payload->>'summary', ''),
    'notes', nullif(v_payload->>'notes', ''),
    'referralCode', v_referral,
    'structured', v_structured
  ));

  v_ref := case when p_channel = 'whatsapp' then 'WA-' else 'ASK-' end
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.requests (
    buyer_user_id, whatsapp_buyer_id, whatsapp_identity_id, request_source, request_ref,
    category_slug, area_slug, need_payload, budget_min_minor, budget_max_minor, currency,
    status, catalog_version_id, buyer_key, dedupe_key, lifecycle
  )
  values (
    p_buyer_user_id, p_whatsapp_buyer_id, p_whatsapp_identity_id, v_source, v_ref,
    v_category, v_location, v_need, v_budget_min, v_budget_max, 'NGN',
    'active', v_version_id, v_buyer_key, v_fingerprint, 'SUBMITTED'
  )
  returning id into v_request_id;

  insert into public.request_items (request_id, service_slug, quantity, attributes, sort_order)
  select v_request_id, e.value->>'serviceSlug', (e.value->>'quantity')::integer, e.value->'attributes', e.ord - 1
    from jsonb_array_elements(v_items) with ordinality as e(value, ord);

  insert into public.missions (request_id, status, expires_at)
  values (v_request_id, 'SEARCHING', timezone('utc', now()) + interval '48 hours')
  returning id into v_mission_id;

  if array_length(v_media_ids, 1) is not null then
    perform public.request_link_attachments(v_request_id, v_media_ids, 4);
  end if;

  perform public.request_record_event(
    v_request_id, 'created', p_channel, p_buyer_user_id,
    jsonb_build_object(
      'catalogVersion', v_version_number,
      'items', v_item_count,
      'source', v_source,
      'requiresInspection', v_inspection,
      'referralAttributed', v_referral is not null
    )
  );

  update public.requests set lifecycle = 'MATCHING' where id = v_request_id;

  perform public.request_schedule_timers(v_request_id, v_mission_id);

  if p_buyer_user_id is not null then
    insert into public.usage_events (user_id, request_id, type, units, est_cost_minor)
    values (p_buyer_user_id, v_request_id::text, 'request', 1, 0);
  end if;

  if p_idempotency_key is not null then
    insert into public.request_idempotency (buyer_key, idempotency_key, request_id)
    values (v_buyer_key, p_idempotency_key, v_request_id)
    on conflict do nothing;
  end if;

  return public.request_p81_result(v_request_id, false, false);
end;
$$;

revoke all on function public.request_create(text, uuid, uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.request_create(text, uuid, uuid, uuid, jsonb, text) to service_role;

-- ---------------------------------------------------------------------------
-- 7. buyer_get_request + lifecycle on list.
-- ---------------------------------------------------------------------------
create or replace function public.buyer_get_request(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'id', r.id,
    'request_ref', r.request_ref,
    'category_slug', r.category_slug,
    'area_slug', r.area_slug,
    'need_payload', r.need_payload,
    'budget_min_minor', r.budget_min_minor,
    'budget_max_minor', r.budget_max_minor,
    'currency', r.currency,
    'status', r.status::text,
    'lifecycle', r.lifecycle::text,
    'mission_id', m.id,
    'mission_status', m.status::text,
    'created_at', r.created_at,
    'updated_at', r.updated_at,
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id,
        'vendor_profile_id', o.vendor_profile_id,
        'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
        'verification_tiers', to_jsonb(vp.verification_tiers),
        'amount_minor', o.amount_minor,
        'currency', o.currency,
        'message', coalesce(o.message, ''),
        'status', o.status::text,
        'rank_reason', o.rank_reason,
        'created_at', o.created_at
      ) order by o.created_at)
      from public.offers o
      join public.vendor_profiles vp on vp.id = o.vendor_profile_id
      where o.mission_id = m.id
    ), '[]'::jsonb),
    'booking', (
      select jsonb_build_object(
        'id', b.id,
        'offer_id', b.offer_id,
        'vendor_profile_id', b.vendor_profile_id,
        'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
        'status', b.status::text,
        'total_minor', b.total_minor,
        'currency', b.currency,
        'created_at', b.created_at
      )
      from public.bookings b
      join public.vendor_profiles vp on vp.id = b.vendor_profile_id
      where b.mission_id = m.id
      order by b.created_at desc
      limit 1
    )
  )
  into v_row
  from public.requests r
  left join public.missions m on m.request_id = r.id
  where r.id = p_request_id and r.buyer_user_id = v_uid;

  if v_row is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

revoke all on function public.buyer_get_request(uuid) from public, anon;
grant execute on function public.buyer_get_request(uuid) to authenticated;

create or replace function public.buyer_list_requests()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_rows jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(item order by created_at desc), '[]'::jsonb)
    into v_rows
  from (
    select
      r.created_at,
      jsonb_build_object(
        'id', r.id,
        'request_ref', r.request_ref,
        'category_slug', r.category_slug,
        'area_slug', r.area_slug,
        'need_payload', r.need_payload,
        'budget_min_minor', r.budget_min_minor,
        'budget_max_minor', r.budget_max_minor,
        'currency', r.currency,
        'status', r.status::text,
        'lifecycle', r.lifecycle::text,
        'mission_id', m.id,
        'mission_status', m.status::text,
        'created_at', r.created_at,
        'updated_at', r.updated_at,
        'offers', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', o.id,
            'vendor_profile_id', o.vendor_profile_id,
            'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
            'verification_tiers', to_jsonb(vp.verification_tiers),
            'amount_minor', o.amount_minor,
            'currency', o.currency,
            'message', coalesce(o.message, ''),
            'status', o.status::text,
            'rank_reason', o.rank_reason,
            'created_at', o.created_at
          ) order by o.created_at)
          from public.offers o
          join public.vendor_profiles vp on vp.id = o.vendor_profile_id
          where o.mission_id = m.id
        ), '[]'::jsonb),
        'booking', (
          select jsonb_build_object(
            'id', b.id,
            'offer_id', b.offer_id,
            'vendor_profile_id', b.vendor_profile_id,
            'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
            'status', b.status::text,
            'total_minor', b.total_minor,
            'currency', b.currency,
            'created_at', b.created_at
          )
          from public.bookings b
          join public.vendor_profiles vp on vp.id = b.vendor_profile_id
          where b.mission_id = m.id
          order by b.created_at desc
          limit 1
        )
      ) as item
    from public.requests r
    left join public.missions m on m.request_id = r.id
    where r.buyer_user_id = v_uid
  ) q;

  return v_rows;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Admin desk: expose lifecycle on the overview (same shape as Prompt 74, plus lifecycle).
--    Drop first: create or replace cannot insert a column in the middle of a view.
-- ---------------------------------------------------------------------------
drop view if exists public.request_overview;
create view public.request_overview as
select
  r.id,
  public.request_reference(r.id, r.request_ref) as reference,
  r.request_source as source,
  r.category_slug,
  coalesce(
    nullif(r.need_payload -> 'structured' ->> 'typeSlug', ''),
    nullif(r.need_payload ->> 'typeSlug', '')
  ) as type_slug,
  coalesce(
    (select array_agg(distinct x.slug order by x.slug)
       from (
         select i ->> 'serviceSlug' as slug
         from jsonb_array_elements(
           case
             when jsonb_typeof(r.need_payload -> 'structured' -> 'items') = 'array'
               then r.need_payload -> 'structured' -> 'items'
             when jsonb_typeof(r.need_payload -> 'items') = 'array'
               then r.need_payload -> 'items'
             else '[]'::jsonb
           end
         ) as i
       ) x
      where x.slug is not null),
    '{}'::text[]
  ) as service_slugs,
  r.area_slug,
  case
    when r.status = 'cancelled' then 'cancelled'
    when r.status = 'closed' and coalesce(ud.found, false) then 'unmet'
    when m.status is not null then lower(m.status::text)
    else r.status::text
  end as status,
  r.status::text as request_status,
  r.lifecycle::text as lifecycle,
  m.id as mission_id,
  m.status::text as mission_status,
  r.created_at,
  greatest(r.updated_at, m.updated_at, cc.last_touch, oq.last_quote_at, ev.last_event_at,
           ins.last_inspection_at, vl.last_lead_at) as last_activity_at,
  coalesce(oq.quotes, 0)::integer as quotes,
  insl.state as inspection_state,
  public.request_buyer_last4(r) as buyer_last4,
  coalesce(greatest(cc.last_response, oq.last_quote_at, vl.last_response), cc.first_contact, m.state_entered_at)
    as waiting_since,
  (r.status = 'active' and m.status in ('OUTREACH', 'COLLECTING')) as is_waiting
from public.requests r
left join public.missions m on m.request_id = r.id
left join lateral (
  select true as found from public.unmet_demand u where u.request_id = r.id limit 1
) ud on true
left join lateral (
  select count(*) as quotes, max(o.created_at) as last_quote_at
  from public.offers o where o.mission_id = m.id
) oq on true
left join lateral (
  select max(c.responded_at) as last_response, min(c.contacted_at) as first_contact,
         max(c.updated_at) as last_touch
  from public.mission_candidates c where c.mission_id = m.id
) cc on true
left join lateral (
  select max(l.updated_at) filter (where l.status in ('viewed', 'quoted', 'declined')) as last_response,
         max(l.updated_at) as last_lead_at
  from public.vendor_leads l where l.mission_id = m.id
) vl on true
left join lateral (
  select max(e.created_at) as last_event_at from public.request_events e where e.request_id = r.id
) ev on true
left join lateral (
  select max(ib.updated_at) as last_inspection_at from public.inspection_bookings ib where ib.request_id = r.id
) ins on true
left join lateral (
  select ib.state from public.inspection_bookings ib
  where ib.request_id = r.id order by ib.created_at desc, ib.id desc limit 1
) insl on true;

revoke all on public.request_overview from public, anon, authenticated;
grant select on public.request_overview to service_role;

create or replace function public.admin_request_lifecycle(p_request_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select lifecycle::text from public.requests where id = p_request_id;
$$;

revoke all on function public.admin_request_lifecycle(uuid) from public, anon;
grant execute on function public.admin_request_lifecycle(uuid) to authenticated;
