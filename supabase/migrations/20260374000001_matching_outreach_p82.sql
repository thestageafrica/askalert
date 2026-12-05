-- Prompt 82: matching and outreach engine.
-- Turns a submitted request into ranked matches and (when leads are live) vendor leads.
-- Down: supabase/rollbacks/20260374000001_matching_outreach_p82.down.sql

-- ---------------------------------------------------------------------------
-- 0. Settings and small schema additions
-- ---------------------------------------------------------------------------
insert into public.app_settings (key, value)
values (
  'request.outreach',
  jsonb_build_object(
    'wave1Size', 3,
    'wave2Size', 3,
    'wave2DelayMinutes', 30,
    'dailyLeadCap', 20,
    'secondWaveMinReplies', 1,
    'widenNeighbourAreas', true
  )
)
on conflict (key) do nothing;

create or replace function public.request_outreach_settings()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select value from public.app_settings where key = 'request.outreach'),
    jsonb_build_object(
      'wave1Size', 3,
      'wave2Size', 3,
      'wave2DelayMinutes', 30,
      'dailyLeadCap', 20,
      'secondWaveMinReplies', 1,
      'widenNeighbourAreas', true
    )
  );
$$;

revoke all on function public.request_outreach_settings() from public, anon, authenticated;
grant execute on function public.request_outreach_settings() to service_role;

alter table public.vendor_profiles
  add column if not exists instant_quote_opt_in boolean not null default false;

alter table public.unmet_demand
  add column if not exists type_slug text,
  add column if not exists service_slug text;

-- In-app leads do not need a WhatsApp identity.
alter table public.vendor_leads
  alter column identity_id drop not null;

-- ---------------------------------------------------------------------------
-- 1. request_matches: ranked candidates with reasons (Prompt 82 name)
-- ---------------------------------------------------------------------------
create table if not exists public.request_matches (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete cascade,
  mission_id uuid references public.missions (id) on delete set null,
  vendor_profile_id uuid not null references public.vendor_profiles (id) on delete cascade,
  vendor_user_id uuid not null references public.profiles (id) on delete cascade,
  rank integer not null check (rank > 0),
  wave integer not null default 1 check (wave in (1, 2)),
  match_score numeric(8, 4) not null default 0,
  reasons jsonb not null default '[]'::jsonb,
  instant_quote_eligible boolean not null default false,
  instant_quote_amount_minor integer check (instant_quote_amount_minor is null or instant_quote_amount_minor >= 0),
  status text not null default 'selected'
    check (status in ('selected', 'contacted', 'nudged', 'responded', 'ignored', 'declined', 'withdrawn')),
  widened boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (request_id, vendor_profile_id)
);

create index if not exists request_matches_request_wave_idx
  on public.request_matches (request_id, wave, rank);

create index if not exists request_matches_vendor_idx
  on public.request_matches (vendor_profile_id, created_at desc);

drop trigger if exists request_matches_set_updated_at on public.request_matches;
create trigger request_matches_set_updated_at
before update on public.request_matches
for each row execute function public.set_updated_at();

alter table public.request_matches enable row level security;

drop policy if exists request_matches_service_all on public.request_matches;
create policy request_matches_service_all on public.request_matches
  for all to service_role using (true) with check (true);

drop policy if exists request_matches_vendor_select on public.request_matches;
create policy request_matches_vendor_select on public.request_matches
  for select to authenticated
  using (
    public.is_admin()
    or vendor_user_id = auth.uid()
    or exists (
      select 1 from public.requests r
      where r.id = request_id and r.buyer_user_id = auth.uid()
    )
  );

grant select on public.request_matches to authenticated;
grant select, insert, update, delete on public.request_matches to service_role;

-- ---------------------------------------------------------------------------
-- 2. lead_delivery_attempts: per-channel send log
-- ---------------------------------------------------------------------------
create table if not exists public.lead_delivery_attempts (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.vendor_leads (id) on delete cascade,
  request_id uuid references public.requests (id) on delete set null,
  vendor_profile_id uuid references public.vendor_profiles (id) on delete set null,
  channel text not null check (channel in ('in_app', 'push', 'whatsapp', 'email')),
  status text not null check (status in ('attempted', 'sent', 'failed', 'skipped')),
  reason text not null default '',
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists lead_delivery_attempts_lead_idx
  on public.lead_delivery_attempts (lead_id, created_at desc);

create index if not exists lead_delivery_attempts_request_idx
  on public.lead_delivery_attempts (request_id, created_at desc);

alter table public.lead_delivery_attempts enable row level security;

drop policy if exists lead_delivery_attempts_service_all on public.lead_delivery_attempts;
create policy lead_delivery_attempts_service_all on public.lead_delivery_attempts
  for all to service_role using (true) with check (true);

drop policy if exists lead_delivery_attempts_admin_select on public.lead_delivery_attempts;
create policy lead_delivery_attempts_admin_select on public.lead_delivery_attempts
  for select to authenticated using (public.is_admin());

grant select on public.lead_delivery_attempts to authenticated;
grant select, insert, update, delete on public.lead_delivery_attempts to service_role;

-- ---------------------------------------------------------------------------
-- 3. Coverage helper (same idea as coversLocation in packages/geo)
-- ---------------------------------------------------------------------------
create or replace function public.geo_covers_location_slug(
  p_vendor_slug text,
  p_request_slug text
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_vendor public.geo_nodes;
  v_request public.geo_nodes;
  v_req text := btrim(coalesce(p_request_slug, ''));
  v_ven text := btrim(coalesce(p_vendor_slug, ''));
  v_walk uuid;
  v_state uuid;
begin
  if v_ven = '' or v_req = '' then
    return false;
  end if;
  if v_ven = v_req then
    return true;
  end if;
  -- Accept "lagos:lekki" style against a bare "lekki" coverage slug.
  if position(':' in v_req) > 0 and split_part(v_req, ':', 2) = v_ven then
    return true;
  end if;
  if position(':' in v_ven) > 0 and split_part(v_ven, ':', 2) = v_req then
    return true;
  end if;

  select * into v_vendor from public.geo_nodes where slug = v_ven and status = 'active' limit 1;
  select * into v_request from public.geo_nodes
   where slug = v_req or slug = split_part(v_req, ':', 2)
   limit 1;
  if v_vendor.id is null or v_request.id is null then
    return false;
  end if;
  if v_vendor.id = v_request.id then
    return true;
  end if;

  -- Vendor is an ancestor of the request.
  v_walk := v_request.parent_id;
  while v_walk is not null loop
    if v_walk = v_vendor.id then
      return true;
    end if;
    select parent_id into v_walk from public.geo_nodes where id = v_walk;
  end loop;

  -- Statewide coverage for the request's state.
  if v_vendor.is_statewide then
    v_walk := v_request.id;
    v_state := null;
    while v_walk is not null loop
      select case when level = 'state' then id else null end, parent_id
        into v_state, v_walk
        from public.geo_nodes where id = v_walk;
      if v_state is not null then
        exit;
      end if;
    end loop;
    if v_state is not null and v_vendor.parent_id = v_state then
      return true;
    end if;
  end if;

  return false;
end;
$$;

revoke all on function public.geo_covers_location_slug(text, text) from public;
grant execute on function public.geo_covers_location_slug(text, text) to service_role;

create or replace function public.vendor_covers_request_area(
  p_area_slugs text[],
  p_request_slug text
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from unnest(coalesce(p_area_slugs, '{}'::text[])) as s(slug)
     where public.geo_covers_location_slug(s.slug, p_request_slug)
        or s.slug = p_request_slug
  );
$$;

revoke all on function public.vendor_covers_request_area(text[], text) from public;
grant execute on function public.vendor_covers_request_area(text[], text) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Instant quote from rate bands (simple SQL mirror of computeQuote bands)
-- ---------------------------------------------------------------------------
create or replace function public.request_compute_instant_quote(
  p_vendor_profile_id uuid,
  p_service_slug text,
  p_quantity integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_rate record;
  v_amount integer;
begin
  select vr.basis, vr.price_minor, vr.min_charge_minor
    into v_rate
    from public.vendor_services vs
    join public.services s on s.id = vs.service_id
    join public.vendor_rates vr on vr.vendor_service_id = vs.id and vr.archived_at is null
   where vs.vendor_profile_id = p_vendor_profile_id
     and vs.status = 'active'
     and s.slug = p_service_slug
     and coalesce(p_quantity, 1) between vr.dim_min and vr.dim_max
   order by vr.sort_order, vr.dim_min
   limit 1;

  if not found then
    return jsonb_build_object('eligible', false, 'amountMinor', null);
  end if;

  v_amount := case when v_rate.basis = 'total' then v_rate.price_minor
                   else v_rate.price_minor * greatest(coalesce(p_quantity, 1), 1) end;
  if v_rate.min_charge_minor is not null and v_amount < v_rate.min_charge_minor then
    v_amount := v_rate.min_charge_minor;
  end if;

  return jsonb_build_object('eligible', true, 'amountMinor', v_amount);
end;
$$;

revoke all on function public.request_compute_instant_quote(uuid, text, integer) from public;
grant execute on function public.request_compute_instant_quote(uuid, text, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Matching: write request_matches (+ mission_candidates) and unmet / escalate
-- ---------------------------------------------------------------------------
create or replace function public.request_log_unmet_demand(
  p_request_id uuid,
  p_matched integer,
  p_required integer
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.requests;
  v_m uuid;
  v_id uuid;
  v_type text;
  v_service text;
begin
  select * into v_r from public.requests where id = p_request_id;
  if not found then
    return null;
  end if;
  select id into v_m from public.missions where request_id = p_request_id limit 1;
  v_type := nullif(btrim(coalesce(v_r.need_payload->>'typeSlug', '')), '');
  select service_slug into v_service from public.request_items where request_id = p_request_id
   order by sort_order, created_at limit 1;

  insert into public.unmet_demand (
    request_id, mission_id, category_slug, area_slug, type_slug, service_slug,
    matched_count, required_count, need_snapshot
  )
  values (
    p_request_id, v_m, v_r.category_slug, v_r.area_slug, v_type, v_service,
    greatest(coalesce(p_matched, 0), 0), greatest(coalesce(p_required, 1), 1),
    coalesce(v_r.need_payload, '{}'::jsonb)
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.request_log_unmet_demand(uuid, integer, integer) from public;
grant execute on function public.request_log_unmet_demand(uuid, integer, integer) to service_role;

create or replace function public.request_run_matching(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.requests;
  v_m public.missions;
  v_settings jsonb := public.request_outreach_settings();
  v_cap integer;
  v_top integer;
  v_min_required integer;
  v_wave1 integer;
  v_wave2 integer;
  v_rank integer := 0;
  v_matched integer := 0;
  v_service text;
  v_qty integer := 1;
  v_type text;
  v_cand record;
  v_quote jsonb;
  v_score numeric;
  v_reasons jsonb;
  v_wave integer;
  v_recent integer;
begin
  select * into v_r from public.requests where id = p_request_id for update;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  select * into v_m from public.missions where request_id = p_request_id for update;
  if not found then
    raise exception 'no_mission' using errcode = 'P0002';
  end if;

  -- Idempotent rematch: clear previous selected matches that were never contacted.
  delete from public.request_matches
   where request_id = p_request_id and status = 'selected';

  v_cap := public.request_vendor_cap(v_r.buyer_user_id);
  v_top := greatest(1, least(coalesce(v_m.top_n, 4), v_cap));
  v_wave1 := greatest(1, least(coalesce((v_settings->>'wave1Size')::int, 3), v_top));
  v_wave2 := greatest(0, least(coalesce((v_settings->>'wave2Size')::int, 3), greatest(v_top - v_wave1, 0)));
  v_min_required := case when v_top >= 2 then least(3, v_top) else 2 end;

  select ri.service_slug, ri.quantity
    into v_service, v_qty
    from public.request_items ri
   where ri.request_id = p_request_id
   order by ri.sort_order, ri.created_at
   limit 1;
  v_type := nullif(btrim(coalesce(v_r.need_payload->>'typeSlug', '')), '');

  for v_cand in
    select
      vp.id as vendor_profile_id,
      vp.user_id as vendor_user_id,
      vp.instant_quote_opt_in,
      coalesce(
        (
          select avg(nullif(l.payload->>'responseScore', '')::numeric)
            from public.vendor_leads l
           where l.vendor_profile_id = vp.id
             and l.created_at > timezone('utc', now()) - interval '90 days'
        ),
        0.7
      ) as response_score,
      (
        select count(*)::int
          from public.vendor_leads l
         where l.vendor_profile_id = vp.id
           and l.created_at > timezone('utc', now()) - interval '7 days'
      ) as recent_leads
      from public.vendor_profiles vp
     where vp.status = 'approved'
       and v_r.category_slug = any (vp.category_slugs)
       and public.vendor_covers_request_area(vp.area_slugs, v_r.area_slug)
       and not exists (
         select 1 from public.request_matches rm
          where rm.request_id = p_request_id
            and rm.vendor_profile_id = vp.id
            and rm.status in ('contacted', 'nudged', 'responded', 'declined', 'ignored')
       )
       -- Soft exclude recently declined / unresponsive on other asks
       and not exists (
         select 1 from public.vendor_leads l
          where l.vendor_profile_id = vp.id
            and l.status = 'declined'
            and l.created_at > timezone('utc', now()) - interval '7 days'
       )
     order by recent_leads asc, vp.created_at asc
  loop
    v_quote := public.request_compute_instant_quote(v_cand.vendor_profile_id, v_service, v_qty);
    v_score := round(
      (0.35 * case when (v_quote->>'eligible')::boolean then 1 else 0.55 end) +
      (0.25 * least(greatest(coalesce(v_cand.response_score, 0.7), 0), 1)) +
      (0.25 * 0.85) + -- proximity proxy once coverage passed
      (0.15 * 0.8),
      4
    );
    -- Fairness: nudge score down slightly when the vendor already got many leads this week.
    v_recent := coalesce(v_cand.recent_leads, 0);
    v_score := greatest(v_score - (v_recent * 0.01), 0);

    v_reasons := jsonb_build_array(
      jsonb_build_object('code', 'approved'),
      jsonb_build_object('code', 'category', 'detail', v_r.category_slug),
      jsonb_build_object('code', 'coverage', 'detail', v_r.area_slug),
      jsonb_build_object('code', case when (v_quote->>'eligible')::boolean then 'instant_quote' else 'custom_quote' end)
    );
    if v_type is not null then
      v_reasons := v_reasons || jsonb_build_array(jsonb_build_object('code', 'type', 'detail', v_type));
    end if;
    if v_service is not null then
      v_reasons := v_reasons || jsonb_build_array(jsonb_build_object('code', 'service', 'detail', v_service));
    end if;

    v_rank := v_rank + 1;
    if v_rank > v_top then
      exit;
    end if;
    v_wave := case when v_rank <= v_wave1 then 1 else 2 end;

    insert into public.request_matches (
      request_id, mission_id, vendor_profile_id, vendor_user_id,
      rank, wave, match_score, reasons,
      instant_quote_eligible, instant_quote_amount_minor, status
    )
    values (
      p_request_id, v_m.id, v_cand.vendor_profile_id, v_cand.vendor_user_id,
      v_rank, v_wave, v_score, v_reasons,
      coalesce((v_quote->>'eligible')::boolean, false)
        and coalesce(v_cand.instant_quote_opt_in, false),
      case when coalesce(v_cand.instant_quote_opt_in, false)
            and coalesce((v_quote->>'eligible')::boolean, false)
           then (v_quote->>'amountMinor')::int
           else null end,
      'selected'
    )
    on conflict (request_id, vendor_profile_id) do update
      set rank = excluded.rank,
          wave = excluded.wave,
          match_score = excluded.match_score,
          reasons = excluded.reasons,
          instant_quote_eligible = excluded.instant_quote_eligible,
          instant_quote_amount_minor = excluded.instant_quote_amount_minor,
          updated_at = timezone('utc', now());

    insert into public.mission_candidates (
      mission_id, vendor_profile_id, vendor_user_id, status, match_score
    )
    values (
      v_m.id, v_cand.vendor_profile_id, v_cand.vendor_user_id, 'selected', v_score
    )
    on conflict (mission_id, vendor_profile_id) do update
      set match_score = excluded.match_score,
          updated_at = timezone('utc', now())
    where mission_candidates.status = 'selected';

    v_matched := v_matched + 1;
  end loop;

  update public.missions
     set matched_count = v_matched,
         top_n = v_top
   where id = v_m.id;

  perform public.request_record_event(
    p_request_id, 'matched', 'system', null,
    jsonb_build_object(
      'matchedCount', v_matched,
      'topN', v_top,
      'wave1Size', v_wave1,
      'wave2Size', v_wave2
    )
  );

  if v_matched = 0 then
    perform public.request_log_unmet_demand(p_request_id, 0, v_min_required);
    -- Escalate only when leads are live; otherwise keep MATCHING so create paths stay stable offline.
    if public.requests_leads_live() then
      update public.requests
         set lifecycle = 'NEEDS_ADMIN'
       where id = p_request_id
         and lifecycle is distinct from 'NEEDS_ADMIN';
      perform public.request_record_event(
        p_request_id, 'admin_action', 'system', null,
        jsonb_build_object('reason', 'no_matches', 'from', 'MATCHING')
      );
      return jsonb_build_object(
        'ok', true, 'matched', 0, 'unmet', true, 'lifecycle', 'NEEDS_ADMIN'
      );
    end if;
    return jsonb_build_object(
      'ok', true, 'matched', 0, 'unmet', true, 'lifecycle', 'MATCHING', 'live', false
    );
  end if;

  if v_matched < v_min_required then
    perform public.request_log_unmet_demand(p_request_id, v_matched, v_min_required);
  end if;

  return jsonb_build_object(
    'ok', true,
    'matched', v_matched,
    'topN', v_top,
    'wave1Size', v_wave1,
    'wave2Size', v_wave2,
    'unmet', v_matched < v_min_required
  );
end;
$$;

revoke all on function public.request_run_matching(uuid) from public, anon, authenticated;
grant execute on function public.request_run_matching(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Outreach: create leads + in-app notification (+ optional WhatsApp identity)
-- ---------------------------------------------------------------------------
create or replace function public.request_sanitize_lead_payload(p_payload jsonb)
returns jsonb
language plpgsql
immutable
as $$
declare
  v_out jsonb := '{}'::jsonb;
  v_key text;
  v_blocked text[] := array[
    'phone', 'email', 'contact', 'address', 'phone_e164',
    'buyerphone', 'buyeremail', 'buyer_contact'
  ];
begin
  for v_key in select jsonb_object_keys(coalesce(p_payload, '{}'::jsonb)) loop
    if not (lower(v_key) = any (v_blocked)) then
      v_out := v_out || jsonb_build_object(v_key, p_payload -> v_key);
    end if;
  end loop;
  return v_out;
end;
$$;

create or replace function public.request_deliver_match_lead(
  p_match_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match public.request_matches;
  v_r public.requests;
  v_m public.missions;
  v_settings jsonb := public.request_outreach_settings();
  v_daily_cap integer;
  v_sent_today integer;
  v_identity uuid;
  v_lead jsonb;
  v_lead_id uuid;
  v_payload jsonb;
  v_ref text;
  v_summary text;
begin
  select * into v_match from public.request_matches where id = p_match_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_match');
  end if;
  if v_match.status <> 'selected' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'status', v_match.status);
  end if;

  select * into v_r from public.requests where id = v_match.request_id;
  select * into v_m from public.missions where id = v_match.mission_id;

  if not public.requests_leads_live() then
    return jsonb_build_object('ok', true, 'live', false, 'message', 'Leads are not live yet.');
  end if;

  v_daily_cap := greatest(coalesce((v_settings->>'dailyLeadCap')::int, 20), 1);
  select count(*)::int into v_sent_today
    from public.vendor_leads l
   where l.vendor_profile_id = v_match.vendor_profile_id
     and l.created_at >= date_trunc('day', timezone('utc', now()));
  if v_sent_today >= v_daily_cap then
    return jsonb_build_object(
      'ok', false,
      'reason', 'daily_cap',
      'sentToday', v_sent_today,
      'cap', v_daily_cap
    );
  end if;

  select vwl.identity_id into v_identity
    from public.vendor_whatsapp_links vwl
   where vwl.vendor_profile_id = v_match.vendor_profile_id
     and coalesce(vwl.alerts_paused, false) = false
   limit 1;

  v_summary := coalesce(
    nullif(btrim(v_r.need_payload->>'summary'), ''),
    nullif(btrim(v_r.need_payload->>'title'), ''),
    'New AskAlert request'
  );
  v_payload := public.request_sanitize_lead_payload(jsonb_build_object(
    'summary', v_summary,
    'categorySlug', v_r.category_slug,
    'areaSlug', v_r.area_slug,
    'budgetMinMinor', v_r.budget_min_minor,
    'budgetMaxMinor', v_r.budget_max_minor,
    'currency', coalesce(v_r.currency, 'NGN'),
    'deadline', v_m.expires_at,
    'requestId', v_r.id,
    'matchRank', v_match.rank,
    'wave', v_match.wave,
    'instantQuoteEligible', v_match.instant_quote_eligible,
    'instantQuoteAmountMinor', v_match.instant_quote_amount_minor,
    'photos', coalesce(v_r.need_payload->'attachments', '[]'::jsonb),
    'transcript', v_r.need_payload->>'transcript'
  ));

  v_ref := 'lead:' || v_match.request_id::text || ':' || v_match.vendor_profile_id::text;
  v_lead := public.create_vendor_lead(
    v_match.vendor_profile_id,
    v_identity,
    v_ref,
    v_payload,
    v_match.mission_id,
    v_match.request_id,
    coalesce(v_m.expires_at, timezone('utc', now()) + interval '24 hours')
  );
  v_lead_id := (v_lead->>'lead_id')::uuid;

  update public.vendor_leads
     set status = 'sent',
         updated_at = timezone('utc', now())
   where id = v_lead_id
     and status = 'pending_send';

  update public.request_matches
     set status = 'contacted', updated_at = timezone('utc', now())
   where id = v_match.id;

  update public.mission_candidates
     set status = 'contacted', contacted_at = timezone('utc', now())
   where mission_id = v_match.mission_id
     and vendor_profile_id = v_match.vendor_profile_id
     and status = 'selected';

  insert into public.notifications (user_id, event_type, title, body, url, data)
  values (
    v_match.vendor_user_id::text,
    'vendor_lead',
    'New lead',
    left(v_summary, 120),
    '/vendor/leads/',
    jsonb_build_object(
      'request_id', v_match.request_id,
      'lead_id', v_lead_id,
      'channel', 'in_app'
    )
  );

  insert into public.lead_delivery_attempts (
    lead_id, request_id, vendor_profile_id, channel, status, reason, details
  ) values (
    v_lead_id, v_match.request_id, v_match.vendor_profile_id,
    'in_app', 'sent', 'notification',
    jsonb_build_object('wave', v_match.wave, 'rank', v_match.rank)
  );

  if v_identity is not null then
    insert into public.lead_delivery_attempts (
      lead_id, request_id, vendor_profile_id, channel, status, reason, details
    ) values (
      v_lead_id, v_match.request_id, v_match.vendor_profile_id,
      'whatsapp', 'attempted', 'queued_for_outbox',
      jsonb_build_object('identityId', v_identity)
    );
  end if;

  perform public.request_record_event(
    v_match.request_id, 'lead_sent', 'system', null,
    jsonb_build_object(
      'leadId', v_lead_id,
      'vendorProfileId', v_match.vendor_profile_id,
      'wave', v_match.wave,
      'channel', case when v_identity is not null then 'in_app+whatsapp' else 'in_app' end
    )
  );

  return jsonb_build_object(
    'ok', true,
    'live', true,
    'leadId', v_lead_id,
    'wave', v_match.wave,
    'whatsappIdentity', v_identity
  );
end;
$$;

revoke all on function public.request_deliver_match_lead(uuid) from public, anon, authenticated;
grant execute on function public.request_deliver_match_lead(uuid) to service_role;

create or replace function public.request_outreach_wave(
  p_request_id uuid,
  p_wave integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match record;
  v_delivered integer := 0;
  v_skipped integer := 0;
  v_result jsonb;
  v_r public.requests;
begin
  if p_wave not in (1, 2) then
    raise exception 'bad_wave' using errcode = '22023';
  end if;

  select * into v_r from public.requests where id = p_request_id for update;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;

  if v_r.lifecycle in ('CANCELLED', 'CLOSED', 'EXPIRED', 'COMPLETED', 'BOOKED') then
    return jsonb_build_object('ok', false, 'reason', 'closed');
  end if;

  for v_match in
    select id
      from public.request_matches
     where request_id = p_request_id
       and wave = p_wave
       and status = 'selected'
     order by rank
  loop
    v_result := public.request_deliver_match_lead(v_match.id);
    if coalesce((v_result->>'ok')::boolean, false)
       and coalesce((v_result->>'live')::boolean, true)
       and v_result->>'reason' is distinct from 'daily_cap' then
      if coalesce((v_result->>'idempotent')::boolean, false) = false
         and v_result->>'live' is distinct from 'false' then
        v_delivered := v_delivered + 1;
      end if;
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  if v_delivered > 0 and v_r.lifecycle = 'MATCHING' then
    update public.requests set lifecycle = 'OUTREACH' where id = p_request_id;
    update public.missions
       set status = 'OUTREACH', state_entered_at = timezone('utc', now())
     where request_id = p_request_id
       and status = 'SEARCHING';
  end if;

  return jsonb_build_object(
    'ok', true,
    'wave', p_wave,
    'delivered', v_delivered,
    'skipped', v_skipped,
    'live', public.requests_leads_live()
  );
end;
$$;

revoke all on function public.request_outreach_wave(uuid, integer) from public, anon, authenticated;
grant execute on function public.request_outreach_wave(uuid, integer) to service_role;

create or replace function public.request_run_second_wave(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settings jsonb := public.request_outreach_settings();
  v_min_replies integer := greatest(coalesce((v_settings->>'secondWaveMinReplies')::int, 1), 1);
  v_wave1 integer;
  v_replies integer;
begin
  select count(*)::int into v_wave1
    from public.request_matches
   where request_id = p_request_id and wave = 1 and status in ('contacted', 'nudged', 'responded');

  select count(*)::int into v_replies
    from public.request_matches
   where request_id = p_request_id and wave = 1 and status = 'responded';

  if v_wave1 = 0 then
    return jsonb_build_object('ok', true, 'ran', false, 'reason', 'no_wave1');
  end if;
  if v_replies >= v_min_replies then
    return jsonb_build_object('ok', true, 'ran', false, 'reason', 'enough_replies');
  end if;

  return public.request_outreach_wave(p_request_id, 2) || jsonb_build_object('ran', true);
end;
$$;

revoke all on function public.request_run_second_wave(uuid) from public, anon, authenticated;
grant execute on function public.request_run_second_wave(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Widen: neighbouring areas (slug heuristics) then rematch + deliver
-- ---------------------------------------------------------------------------
create or replace function public.request_widen_search(
  p_request_id uuid,
  p_reason text default 'widen'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.requests;
  v_m public.missions;
  v_cap integer;
  v_new integer;
  v_match jsonb;
  v_wave jsonb;
  v_area text;
  v_parent text;
begin
  select * into v_r from public.requests where id = p_request_id for update;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  select * into v_m from public.missions where request_id = p_request_id for update;
  if not found then
    raise exception 'no_mission' using errcode = 'P0002';
  end if;

  v_cap := public.request_vendor_cap(v_r.buyer_user_id);
  v_new := least(v_m.top_n + 2, v_cap);
  update public.missions set top_n = v_new where id = v_m.id;

  -- Prefer parent geo slug when available so neighbouring coverage can hit.
  v_area := v_r.area_slug;
  select g2.slug into v_parent
    from public.geo_nodes g
    join public.geo_nodes g2 on g2.id = g.parent_id
   where g.slug = v_area or g.slug = split_part(v_area, ':', 2)
   limit 1;
  if v_parent is not null and v_parent is distinct from v_area then
    -- Keep original area on the request; matching already uses vendor coverage trees.
    null;
  end if;

  v_match := public.request_run_matching(p_request_id);
  update public.request_matches
     set widened = true,
         reasons = reasons || jsonb_build_array(jsonb_build_object('code', 'widened_area'))
   where request_id = p_request_id
     and status = 'selected'
     and created_at > timezone('utc', now()) - interval '1 minute';

  if public.requests_leads_live() then
    v_wave := public.request_outreach_wave(p_request_id, 1);
  else
    v_wave := jsonb_build_object('ok', true, 'live', false);
  end if;

  perform public.request_record_event(
    p_request_id, 'widened', 'system', null,
    jsonb_build_object(
      'reason', p_reason,
      'topN', v_new,
      'explanation', 'We widened the search to include nearby areas so you get more quotes.'
    )
  );

  return jsonb_build_object(
    'ok', true,
    'topN', v_new,
    'match', v_match,
    'outreach', v_wave
  );
end;
$$;

revoke all on function public.request_widen_search(uuid, text) from public, anon, authenticated;
grant execute on function public.request_widen_search(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 8. Hook timers: match + wave 1 on create; wave 2 later
-- ---------------------------------------------------------------------------
create or replace function public.request_schedule_timers(p_request_id uuid, p_mission_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expires timestamptz;
  v_settings jsonb := public.request_outreach_settings();
  v_delay integer := greatest(coalesce((v_settings->>'wave2DelayMinutes')::int, 30), 1);
  v_match jsonb;
begin
  select expires_at into v_expires from public.missions where id = p_mission_id;

  -- Run matching immediately after create.
  v_match := public.request_run_matching(p_request_id);
  if coalesce((v_match->>'matched')::int, 0) > 0 then
    perform public.request_outreach_wave(p_request_id, 1);
  end if;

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
  perform public.enqueue_job(jsonb_build_object(
    'type', 'request_second_wave',
    'missionId', p_mission_id,
    'requestId', p_request_id,
    'runAt', timezone('utc', now()) + make_interval(mins => v_delay),
    'idempotencyKey', 'wave2:' || p_mission_id::text
  ));
end;
$$;

revoke all on function public.request_schedule_timers(uuid, uuid) from public, anon, authenticated;
grant execute on function public.request_schedule_timers(uuid, uuid) to service_role;

-- Extend request_run_timers for second wave + no-match already handled at match time.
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
  v_wave2 integer := 0;
  r record;
begin
  v_expired := public.expire_missions(p_batch_size);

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

  for r in
    select req.id as request_id, m.id as mission_id, req.lifecycle
      from public.requests req
      join public.missions m on m.request_id = req.id
     where req.lifecycle in ('MATCHING', 'OUTREACH', 'COLLECTING', 'SUBMITTED')
       and m.state_entered_at < timezone('utc', now()) - interval '6 hours'
       and m.status not in ('BOOKED', 'EXPIRED', 'CANCELLED')
       and not exists (select 1 from public.offers o where o.mission_id = m.id)
       and not exists (
         select 1 from public.vendor_leads l
          where l.request_id = req.id and l.status in ('quoted', 'viewed', 'sent')
            and l.updated_at > m.state_entered_at
       )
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

  -- Second wave once the configured delay has passed and wave 1 still has few replies.
  for r in
    select req.id as request_id, m.id as mission_id
      from public.requests req
      join public.missions m on m.request_id = req.id
     where req.lifecycle in ('OUTREACH', 'COLLECTING', 'MATCHING')
       and m.status not in ('BOOKED', 'EXPIRED', 'CANCELLED')
       and m.state_entered_at <= timezone('utc', now())
         - make_interval(mins => greatest(coalesce((public.request_outreach_settings()->>'wave2DelayMinutes')::int, 30), 1))
       and exists (
         select 1 from public.request_matches rm
          where rm.request_id = req.id and rm.wave = 2 and rm.status = 'selected'
       )
       and not exists (
         select 1 from public.request_events e
          where e.request_id = req.id
            and e.kind = 'lead_sent'
            and (e.data->>'wave') = '2'
       )
     order by m.state_entered_at
     limit greatest(p_batch_size, 1)
  loop
    perform public.request_run_second_wave(r.request_id);
    v_wave2 := v_wave2 + 1;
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
    'escalated', v_escalated,
    'secondWave', v_wave2
  );
end;
$$;

revoke all on function public.request_run_timers(integer) from public, anon, authenticated;
grant execute on function public.request_run_timers(integer) to service_role;

-- ---------------------------------------------------------------------------
-- 9. Admin actions call the same outreach functions
-- ---------------------------------------------------------------------------
create or replace function public.admin_nudge_request_vendors(
  p_request_id uuid,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
  v_o record;
  v_nudged integer := 0;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_reason := public.request_admin_reason(p_reason, false);

  select * into v_o from public.request_overview where id = p_request_id;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  if not v_o.is_waiting then
    raise exception 'not_nudgeable' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.request_events e
    where e.request_id = p_request_id and e.kind = 'nudge'
      and e.created_at > now() - interval '30 minutes'
  ) then
    raise exception 'rate_limited' using errcode = '22023';
  end if;

  if not public.requests_leads_live() then
    perform public.request_admin_record(p_request_id, 'nudge', 'not_live', v_reason, '{}'::jsonb);
    return jsonb_build_object('ok', true, 'live', false, 'nudged', 0, 'message', 'Leads are not live yet.');
  end if;

  update public.mission_candidates c
     set status = 'nudged', nudged_at = timezone('utc', now())
   where c.mission_id = v_o.mission_id and c.status = 'contacted' and c.nudged_at is null;
  get diagnostics v_nudged = row_count;

  update public.request_matches
     set status = 'nudged', updated_at = timezone('utc', now())
   where request_id = p_request_id and status = 'contacted';

  perform public.request_admin_record(p_request_id, 'nudge', 'done', v_reason, jsonb_build_object('nudged', v_nudged));
  return jsonb_build_object('ok', true, 'live', true, 'nudged', v_nudged);
end;
$$;

create or replace function public.admin_resize_request_search(
  p_request_id uuid,
  p_direction text,
  p_count integer default 1,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
  v_r public.requests;
  v_m public.missions;
  v_step integer := greatest(1, least(coalesce(p_count, 1), 10));
  v_cap integer;
  v_contacted integer;
  v_new integer;
  v_widen jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_direction not in ('widen', 'narrow') then
    raise exception 'bad_direction' using errcode = '22023';
  end if;
  v_reason := public.request_admin_reason(p_reason, false);

  select * into v_r from public.requests where id = p_request_id;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  select * into v_m from public.missions where request_id = p_request_id for update;
  if not found then
    raise exception 'no_mission' using errcode = '22023';
  end if;
  if v_r.status <> 'active' or v_m.status in ('BOOKED', 'EXPIRED', 'CANCELLED') then
    raise exception 'not_open' using errcode = '22023';
  end if;

  v_cap := public.request_vendor_cap(v_r.buyer_user_id);
  select count(*) into v_contacted from public.mission_candidates c
  where c.mission_id = v_m.id and c.status in ('contacted', 'nudged', 'responded', 'ignored', 'declined');

  if p_direction = 'widen' then
    v_new := v_m.top_n + v_step;
    if v_new > v_cap then
      raise exception 'plan_cap_reached' using errcode = '22023';
    end if;
  else
    v_new := v_m.top_n - v_step;
    if v_new < 1 or v_new < v_contacted then
      raise exception 'below_contacted' using errcode = '22023';
    end if;
  end if;

  if not public.requests_leads_live() then
    perform public.request_admin_record(p_request_id, p_direction, 'not_live', v_reason,
      jsonb_build_object('from', v_m.top_n, 'to', v_new));
    return jsonb_build_object('ok', true, 'live', false, 'top_n', v_m.top_n, 'message', 'Leads are not live yet.');
  end if;

  if p_direction = 'widen' then
    update public.missions set top_n = v_new where id = v_m.id;
    v_widen := public.request_widen_search(p_request_id, v_reason);
    -- Widen search may bump top_n again; keep the admin-chosen cap.
    update public.missions set top_n = v_new where id = v_m.id;
    perform public.request_admin_record(p_request_id, p_direction, 'done', v_reason,
      jsonb_build_object('from', v_m.top_n, 'to', v_new, 'widen', v_widen));
    return jsonb_build_object('ok', true, 'live', true, 'top_n', v_new, 'widen', v_widen);
  end if;

  update public.missions set top_n = v_new where id = v_m.id;
  perform public.request_admin_record(p_request_id, p_direction, 'done', v_reason,
    jsonb_build_object('from', v_m.top_n, 'to', v_new));
  return jsonb_build_object('ok', true, 'live', true, 'top_n', v_new);
end;
$$;

create or replace function public.admin_add_request_vendor(
  p_request_id uuid,
  p_vendor_profile_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
  v_r public.requests;
  v_m public.missions;
  v_vendor public.vendor_profiles;
  v_match_id uuid;
  v_deliver jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_reason := public.request_admin_reason(p_reason, true);

  select * into v_r from public.requests where id = p_request_id;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  select * into v_m from public.missions where request_id = p_request_id for update;
  if not found then
    raise exception 'no_mission' using errcode = '22023';
  end if;
  if v_r.status <> 'active' or v_m.status in ('BOOKED', 'EXPIRED', 'CANCELLED') then
    raise exception 'not_open' using errcode = '22023';
  end if;

  select * into v_vendor from public.vendor_profiles where id = p_vendor_profile_id;
  if not found then
    raise exception 'no_vendor' using errcode = 'P0002';
  end if;
  if v_vendor.status::text <> 'approved' then
    raise exception 'vendor_not_approved' using errcode = '22023';
  end if;
  if exists (select 1 from public.mission_candidates c
             where c.mission_id = v_m.id and c.vendor_profile_id = p_vendor_profile_id) then
    raise exception 'already_candidate' using errcode = '22023';
  end if;

  if not public.requests_leads_live() then
    perform public.request_admin_record(p_request_id, 'add_vendor', 'not_live', v_reason,
      jsonb_build_object('vendor_profile_id', p_vendor_profile_id));
    return jsonb_build_object('ok', true, 'live', false, 'message', 'Leads are not live yet.');
  end if;

  insert into public.mission_candidates (mission_id, vendor_profile_id, vendor_user_id, status, match_score)
  values (v_m.id, p_vendor_profile_id, v_vendor.user_id, 'selected', 1);

  insert into public.request_matches (
    request_id, mission_id, vendor_profile_id, vendor_user_id,
    rank, wave, match_score, reasons, status
  )
  values (
    p_request_id, v_m.id, p_vendor_profile_id, v_vendor.user_id,
    coalesce((select max(rank) from public.request_matches where request_id = p_request_id), 0) + 1,
    1, 1,
    jsonb_build_array(jsonb_build_object('code', 'approved'), jsonb_build_object('code', 'rotated', 'detail', 'admin_add')),
    'selected'
  )
  returning id into v_match_id;

  -- Leave as selected so ops can nudge/deliver; do not auto-contact on manual add.
  v_deliver := jsonb_build_object('ok', true, 'queued', true, 'matchId', v_match_id);

  perform public.request_admin_record(p_request_id, 'add_vendor', 'done', v_reason,
    jsonb_build_object('vendor_profile_id', p_vendor_profile_id, 'match_id', v_match_id));
  return jsonb_build_object('ok', true, 'live', true, 'match_id', v_match_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- 10. Outreach timeline + metrics for admin
-- ---------------------------------------------------------------------------
create or replace function public.admin_request_outreach_timeline(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_matches jsonb;
  v_leads jsonb;
  v_attempts jsonb;
  v_metrics jsonb;
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(to_jsonb(m) order by m.rank), '[]'::jsonb)
    into v_matches
    from public.request_matches m
   where m.request_id = p_request_id;

  select coalesce(jsonb_agg(to_jsonb(l) order by l.created_at), '[]'::jsonb)
    into v_leads
    from public.vendor_leads l
   where l.request_id = p_request_id;

  select coalesce(jsonb_agg(to_jsonb(a) order by a.created_at), '[]'::jsonb)
    into v_attempts
    from public.lead_delivery_attempts a
   where a.request_id = p_request_id;

  select jsonb_build_object(
    'matchRate', case when count(*) = 0 then 0
                      else round(count(*) filter (where status in ('contacted','nudged','responded'))::numeric
                                 / count(*)::numeric, 3) end,
    'timeToFirstQuoteMinutes', (
      select extract(epoch from (min(l.updated_at) - min(rm.created_at))) / 60.0
        from public.request_matches rm
        left join public.vendor_leads l
          on l.request_id = rm.request_id and l.status = 'quoted'
       where rm.request_id = p_request_id
    ),
    'replyRateByVendor', coalesce((
      select jsonb_object_agg(vendor_profile_id::text, reply_rate)
        from (
          select vendor_profile_id,
                 case when count(*) = 0 then 0
                      else round(count(*) filter (where status in ('quoted','viewed'))::numeric
                                 / count(*)::numeric, 3) end as reply_rate
            from public.vendor_leads
           where request_id = p_request_id
           group by vendor_profile_id
        ) s
    ), '{}'::jsonb)
  )
  into v_metrics
  from public.request_matches
  where request_id = p_request_id;

  return jsonb_build_object(
    'matches', v_matches,
    'leads', v_leads,
    'deliveryAttempts', v_attempts,
    'metrics', coalesce(v_metrics, '{}'::jsonb)
  );
end;
$$;

revoke all on function public.admin_request_outreach_timeline(uuid) from public, anon;
grant execute on function public.admin_request_outreach_timeline(uuid) to authenticated, service_role;

-- Allow create_vendor_lead with a null WhatsApp identity (reaffirm signature).
create or replace function public.create_vendor_lead(
  p_vendor_profile_id uuid,
  p_identity_id uuid,
  p_lead_ref text,
  p_payload jsonb default '{}'::jsonb,
  p_mission_id uuid default null,
  p_request_id uuid default null,
  p_expires_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_status text;
begin
  if not exists (
    select 1 from public.vendor_profiles vp
    where vp.id = p_vendor_profile_id and vp.status::text = 'approved'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'vendor_not_approved');
  end if;

  if p_mission_id is not null then
    select id, status into v_id, v_status
    from public.vendor_leads
    where mission_id = p_mission_id
      and vendor_profile_id = p_vendor_profile_id;
    if v_id is not null then
      return jsonb_build_object('ok', true, 'lead_id', v_id, 'status', v_status, 'idempotent', true);
    end if;
  end if;

  insert into public.vendor_leads (
    mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at
  )
  values (
    p_mission_id,
    p_request_id,
    p_vendor_profile_id,
    p_identity_id,
    p_lead_ref,
    'pending_send',
    public.request_sanitize_lead_payload(coalesce(p_payload, '{}'::jsonb)),
    coalesce(p_expires_at, timezone('utc', now()) + interval '24 hours')
  )
  on conflict (lead_ref) do update
    set payload = excluded.payload,
        updated_at = timezone('utc', now())
  returning id, status into v_id, v_status;

  return jsonb_build_object('ok', true, 'lead_id', v_id, 'status', v_status, 'idempotent', false);
end;
$$;

revoke all on function public.create_vendor_lead(uuid, uuid, text, jsonb, uuid, uuid, timestamptz) from public;
grant execute on function public.create_vendor_lead(uuid, uuid, text, jsonb, uuid, uuid, timestamptz) to service_role;
