-- Prompt 86: negotiation sessions, events, deals, settings, counter policy RPCs.
-- Down: supabase/rollbacks/20260379000001_negotiation_deal_p86.down.sql

alter table public.requests
  add column if not exists negotiation_settings jsonb not null default '{}'::jsonb;

create table if not exists public.negotiation_sessions (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete cascade,
  vendor_profile_id uuid not null references public.vendor_profiles (id) on delete cascade,
  quote_id uuid references public.quotes (id) on delete set null,
  conversation_id uuid references public.conversations (id) on delete set null,
  state text not null default 'OPENING'
    check (state in (
      'OPENING', 'COUNTERED', 'VENDOR_REVISED', 'STALLED', 'AGREED', 'WITHDRAWN', 'EXPIRED'
    )),
  round int not null default 0 check (round >= 0),
  rounds_without_movement int not null default 0 check (rounds_without_movement >= 0),
  last_buyer_amount_minor int,
  last_vendor_amount_minor int,
  currency text not null default 'NGN' check (currency = 'NGN'),
  opened_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  closed_at timestamptz,
  unique (request_id, vendor_profile_id)
);

create index if not exists negotiation_sessions_request_idx
  on public.negotiation_sessions (request_id, state);
create index if not exists negotiation_sessions_vendor_idx
  on public.negotiation_sessions (vendor_profile_id, state);

drop trigger if exists negotiation_sessions_set_updated_at on public.negotiation_sessions;
create trigger negotiation_sessions_set_updated_at
before update on public.negotiation_sessions
for each row execute function public.set_updated_at();

create table if not exists public.negotiation_events (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.negotiation_sessions (id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  actor text not null check (actor in ('buyer', 'vendor', 'agent', 'system', 'admin')),
  event text not null,
  from_state text,
  to_state text,
  amount_minor int,
  payload jsonb not null default '{}'::jsonb
);

create index if not exists negotiation_events_session_idx
  on public.negotiation_events (session_id, created_at);

create table if not exists public.deals (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete cascade,
  vendor_profile_id uuid not null references public.vendor_profiles (id),
  quote_id uuid not null references public.quotes (id),
  booking_id uuid references public.bookings (id) on delete set null,
  session_id uuid references public.negotiation_sessions (id) on delete set null,
  version int not null default 1 check (version >= 1),
  amount_minor int not null check (amount_minor > 0),
  currency text not null default 'NGN' check (currency = 'NGN'),
  scope jsonb not null default '{}'::jsonb,
  terms jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  unique (request_id, version)
);

create index if not exists deals_request_idx on public.deals (request_id);

alter table public.negotiation_sessions enable row level security;
alter table public.negotiation_events enable row level security;
alter table public.deals enable row level security;

drop policy if exists negotiation_sessions_service on public.negotiation_sessions;
create policy negotiation_sessions_service on public.negotiation_sessions
  for all to service_role using (true) with check (true);
drop policy if exists negotiation_sessions_buyer on public.negotiation_sessions;
create policy negotiation_sessions_buyer on public.negotiation_sessions
  for select to authenticated
  using (exists (
    select 1 from public.requests r
     where r.id = request_id and r.buyer_user_id = auth.uid()
  ));
drop policy if exists negotiation_sessions_vendor on public.negotiation_sessions;
create policy negotiation_sessions_vendor on public.negotiation_sessions
  for select to authenticated
  using (exists (
    select 1 from public.vendor_profiles vp
     where vp.id = vendor_profile_id and vp.user_id = auth.uid()
  ));
drop policy if exists negotiation_sessions_admin on public.negotiation_sessions;
create policy negotiation_sessions_admin on public.negotiation_sessions
  for select to authenticated using (public.is_admin());

drop policy if exists negotiation_events_service on public.negotiation_events;
create policy negotiation_events_service on public.negotiation_events
  for all to service_role using (true) with check (true);
drop policy if exists negotiation_events_participant on public.negotiation_events;
create policy negotiation_events_participant on public.negotiation_events
  for select to authenticated
  using (exists (
    select 1 from public.negotiation_sessions s
    join public.requests r on r.id = s.request_id
    left join public.vendor_profiles vp on vp.id = s.vendor_profile_id
    where s.id = session_id
      and (r.buyer_user_id = auth.uid() or vp.user_id = auth.uid() or public.is_admin())
  ));

drop policy if exists deals_service on public.deals;
create policy deals_service on public.deals
  for all to service_role using (true) with check (true);
drop policy if exists deals_buyer on public.deals;
create policy deals_buyer on public.deals
  for select to authenticated
  using (exists (
    select 1 from public.requests r where r.id = request_id and r.buyer_user_id = auth.uid()
  ));
drop policy if exists deals_vendor on public.deals;
create policy deals_vendor on public.deals
  for select to authenticated
  using (exists (
    select 1 from public.vendor_profiles vp where vp.id = vendor_profile_id and vp.user_id = auth.uid()
  ));
drop policy if exists deals_admin on public.deals;
create policy deals_admin on public.deals
  for select to authenticated using (public.is_admin());

grant select on table public.negotiation_sessions to authenticated;
grant select on table public.negotiation_events to authenticated;
grant select on table public.deals to authenticated;
grant select, insert, update, delete on table public.negotiation_sessions to service_role;
grant select, insert, update, delete on table public.negotiation_events to service_role;
grant select, insert, update, delete on table public.deals to service_role;

create or replace function public.negotiation_settings_for(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_req public.requests%rowtype;
  v_settings jsonb;
begin
  select * into v_req from public.requests where id = p_request_id;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;
  v_settings := coalesce(v_req.negotiation_settings, '{}'::jsonb);
  if v_settings->>'ceilingMinor' is null and v_req.budget_max_minor is not null then
    v_settings := v_settings || jsonb_build_object('ceilingMinor', v_req.budget_max_minor);
  end if;
  return v_settings || jsonb_build_object(
    'maxRounds', coalesce((v_settings->>'maxRounds')::int, 3),
    'vendorsMayLearnTarget', coalesce((v_settings->>'vendorsMayLearnTarget')::boolean, false),
    'concurrentVendorCap', coalesce((v_settings->>'concurrentVendorCap')::int, 3)
  );
end;
$$;

create or replace function public.buyer_upsert_negotiation_settings(
  p_request_id uuid,
  p_settings jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.requests%rowtype;
  v_clean jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_req from public.requests where id = p_request_id for update;
  if not found or v_req.buyer_user_id is distinct from v_uid then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_clean := jsonb_strip_nulls(jsonb_build_object(
    'ceilingMinor', coalesce((p_settings->>'ceilingMinor')::int, v_req.budget_max_minor),
    'targetMinor', (p_settings->>'targetMinor')::int,
    'priorities', coalesce(p_settings->'priorities', '["price","speed"]'::jsonb),
    'maxRounds', coalesce((p_settings->>'maxRounds')::int, 3),
    'allowDateFlexibility', coalesce((p_settings->>'allowDateFlexibility')::boolean, false),
    'vendorsMayLearnTarget', coalesce((p_settings->>'vendorsMayLearnTarget')::boolean, false),
    'concurrentVendorCap', coalesce((p_settings->>'concurrentVendorCap')::int, 3),
    'roundHours', coalesce((p_settings->>'roundHours')::int, 24)
  ));

  if (v_clean->>'ceilingMinor') is not null
     and (v_clean->>'targetMinor') is not null
     and (v_clean->>'targetMinor')::int > (v_clean->>'ceilingMinor')::int then
    raise exception 'target_above_ceiling' using errcode = '22023';
  end if;

  update public.requests
     set negotiation_settings = v_clean,
         budget_max_minor = coalesce((v_clean->>'ceilingMinor')::int, budget_max_minor),
         updated_at = timezone('utc', now())
   where id = p_request_id;

  return v_clean;
end;
$$;

create or replace function public.negotiation_ensure_session(
  p_request_id uuid,
  p_vendor_profile_id uuid,
  p_quote_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_open int;
  v_cap int;
  v_settings jsonb;
begin
  v_settings := public.negotiation_settings_for(p_request_id);
  v_cap := coalesce((v_settings->>'concurrentVendorCap')::int, 3);

  select id into v_id
    from public.negotiation_sessions
   where request_id = p_request_id and vendor_profile_id = p_vendor_profile_id;

  if v_id is not null then
    if p_quote_id is not null then
      update public.negotiation_sessions set quote_id = coalesce(quote_id, p_quote_id) where id = v_id;
    end if;
    return v_id;
  end if;

  select count(*)::int into v_open
    from public.negotiation_sessions
   where request_id = p_request_id
     and state in ('OPENING', 'COUNTERED', 'VENDOR_REVISED');
  if v_open >= v_cap then
    raise exception 'concurrent_cap' using errcode = '22023';
  end if;

  insert into public.negotiation_sessions (request_id, vendor_profile_id, quote_id, state)
  values (p_request_id, p_vendor_profile_id, p_quote_id, 'OPENING')
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.negotiation_propose_counter(
  p_request_id uuid,
  p_vendor_profile_id uuid,
  p_amount_minor int,
  p_message text,
  p_send boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.requests%rowtype;
  v_settings jsonb;
  v_ceiling int;
  v_session public.negotiation_sessions%rowtype;
  v_session_id uuid;
  v_from text;
  v_to text;
  v_quote public.quotes%rowtype;
  v_conv uuid;
  v_send jsonb;
  v_service boolean := coalesce(auth.role(), '') = 'service_role';
begin
  select * into v_req from public.requests where id = p_request_id for update;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;
  if not v_service and (v_uid is null or v_req.buyer_user_id is distinct from v_uid) and not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'bad_amount' using errcode = '22023';
  end if;

  v_settings := public.negotiation_settings_for(p_request_id);
  v_ceiling := (v_settings->>'ceilingMinor')::int;
  if v_ceiling is not null and p_amount_minor > v_ceiling then
    return jsonb_build_object('ok', false, 'code', 'above_ceiling', 'reason', 'Counter exceeds private walk-away limit.');
  end if;
  if p_message ~* '(\+?\d[\d\s-]{7,}\d)|(ceiling|walk-?away|max(?:imum)?\s*(?:price|budget))' then
    return jsonb_build_object('ok', false, 'code', 'leak', 'reason', 'Message blocked by policy.');
  end if;

  select * into v_quote
    from public.quotes
   where request_id = p_request_id
     and vendor_profile_id = p_vendor_profile_id
     and status in ('sent', 'viewed', 'countered')
   order by created_at desc
   limit 1;

  v_session_id := public.negotiation_ensure_session(p_request_id, p_vendor_profile_id, v_quote.id);
  select * into v_session from public.negotiation_sessions where id = v_session_id for update;

  if v_session.state in ('AGREED', 'WITHDRAWN', 'EXPIRED', 'STALLED') then
    return jsonb_build_object('ok', false, 'code', 'closed', 'reason', 'Negotiation is closed or stalled.');
  end if;
  if v_session.round + 1 > coalesce((v_settings->>'maxRounds')::int, 3) then
    return jsonb_build_object('ok', false, 'code', 'round_limit', 'reason', 'Round limit reached.');
  end if;
  if v_session.last_vendor_amount_minor is not null
     and p_amount_minor < greatest(500000, (v_session.last_vendor_amount_minor * 0.4)::int) then
    return jsonb_build_object('ok', false, 'code', 'below_floor', 'reason', 'Counter is unrealistically low.');
  end if;

  v_from := v_session.state;
  v_to := 'COUNTERED';

  update public.negotiation_sessions
     set state = v_to,
         round = round + 1,
         last_buyer_amount_minor = p_amount_minor,
         rounds_without_movement = case
           when last_vendor_amount_minor is not null
                and last_buyer_amount_minor is not null
                and last_buyer_amount_minor = p_amount_minor
             then rounds_without_movement + 1
           else 0
         end
   where id = v_session_id;

  insert into public.negotiation_events (
    session_id, actor, event, from_state, to_state, amount_minor, payload
  )
  values (
    v_session_id,
    case when v_service then 'agent' else 'buyer' end,
    'buyer_counter',
    v_from,
    v_to,
    p_amount_minor,
    jsonb_build_object('message', left(trim(p_message), 500))
  );

  if p_send then
    select c.id into v_conv
      from public.conversations c
     where c.request_id = p_request_id and c.kind = 'buyer_vendor'
       and exists (
         select 1 from public.conversation_participants cp
          where cp.conversation_id = c.id
            and cp.vendor_profile_id = p_vendor_profile_id
       )
     limit 1;
    if v_conv is not null and coalesce(auth.role(), '') = 'service_role' then
      v_send := public.conversation_send(v_conv, left(trim(p_message), 4096), 'in_app', 'agent');
    end if;
  end if;

  insert into public.agent_decisions (
    request_id, conversation_id, user_id, role, mode, outcome,
    model, input_tokens, output_tokens, flags, summary, metadata
  )
  values (
    p_request_id,
    v_conv,
    v_req.buyer_user_id,
    'negotiator',
    coalesce(v_req.need_payload->>'involvement', 'assist'),
    case when p_send then 'replied' else 'suggestion' end,
    'rules',
    0, 0, '[]'::jsonb,
    left(format('Counter %s kobo', p_amount_minor), 240),
    jsonb_build_object('session_id', v_session_id, 'amount_minor', p_amount_minor)
  );

  return jsonb_build_object(
    'ok', true,
    'session_id', v_session_id,
    'state', v_to,
    'amount_minor', p_amount_minor,
    'requires_approval', not p_send,
    'sent', v_send
  );
end;
$$;

create or replace function public.negotiation_record_vendor_revision(
  p_quote_id uuid,
  p_amount_minor int
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_quote public.quotes%rowtype;
  v_session_id uuid;
  v_session public.negotiation_sessions%rowtype;
  v_from text;
  v_to text;
  v_settings jsonb;
  v_target int;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_quote from public.quotes where id = p_quote_id;
  if not found then
    raise exception 'quote_not_found' using errcode = 'P0002';
  end if;

  v_session_id := public.negotiation_ensure_session(
    v_quote.request_id, v_quote.vendor_profile_id, v_quote.id
  );
  select * into v_session from public.negotiation_sessions where id = v_session_id for update;
  if v_session.state in ('AGREED', 'WITHDRAWN', 'EXPIRED') then
    return jsonb_build_object('ok', false, 'code', 'closed');
  end if;

  v_settings := public.negotiation_settings_for(v_quote.request_id);
  v_target := (v_settings->>'targetMinor')::int;
  v_from := v_session.state;
  v_to := case
    when v_target is not null and p_amount_minor <= v_target then 'AGREED'
    else 'VENDOR_REVISED'
  end;

  update public.negotiation_sessions
     set state = v_to,
         last_vendor_amount_minor = p_amount_minor,
         closed_at = case when v_to = 'AGREED' then timezone('utc', now()) else closed_at end
   where id = v_session_id;

  insert into public.negotiation_events (
    session_id, actor, event, from_state, to_state, amount_minor, payload
  )
  values (
    v_session_id, 'vendor', 'vendor_revise', v_from, v_to, p_amount_minor,
    jsonb_build_object('quote_id', p_quote_id)
  );

  return jsonb_build_object('ok', true, 'session_id', v_session_id, 'state', v_to);
end;
$$;

create or replace function public.negotiation_agree_deal(p_quote_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_quote public.quotes%rowtype;
  v_req public.requests%rowtype;
  v_settings jsonb;
  v_ceiling int;
  v_accept jsonb;
  v_session_id uuid;
  v_deal_id uuid;
  v_version int;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select * into v_quote from public.quotes where id = p_quote_id for update;
  if not found then
    raise exception 'quote_not_found' using errcode = 'P0002';
  end if;
  select * into v_req from public.requests where id = v_quote.request_id for update;
  if v_req.buyer_user_id is distinct from v_uid then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_settings := public.negotiation_settings_for(v_quote.request_id);
  v_ceiling := (v_settings->>'ceilingMinor')::int;
  if v_ceiling is not null and v_quote.amount_minor > v_ceiling then
    raise exception 'above_ceiling' using errcode = '22023';
  end if;

  v_accept := public.buyer_accept_quote(p_quote_id);

  v_session_id := public.negotiation_ensure_session(
    v_quote.request_id, v_quote.vendor_profile_id, v_quote.id
  );
  update public.negotiation_sessions
     set state = 'AGREED', closed_at = timezone('utc', now())
   where id = v_session_id;

  update public.negotiation_sessions
     set state = 'WITHDRAWN', closed_at = timezone('utc', now())
   where request_id = v_quote.request_id
     and id <> v_session_id
     and state in ('OPENING', 'COUNTERED', 'VENDOR_REVISED', 'STALLED');

  insert into public.negotiation_events (session_id, actor, event, from_state, to_state, amount_minor, payload)
  values (
    v_session_id, 'buyer', 'buyer_agree', 'VENDOR_REVISED', 'AGREED', v_quote.amount_minor,
    jsonb_build_object('quote_id', p_quote_id, 'booking_id', v_accept->>'booking_id')
  );

  select coalesce(max(version), 0) + 1 into v_version from public.deals where request_id = v_quote.request_id;
  insert into public.deals (
    request_id, vendor_profile_id, quote_id, booking_id, session_id,
    version, amount_minor, currency, scope, terms
  )
  values (
    v_quote.request_id,
    v_quote.vendor_profile_id,
    v_quote.id,
    nullif(v_accept->>'booking_id', '')::uuid,
    v_session_id,
    v_version,
    v_quote.amount_minor,
    v_quote.currency,
    coalesce(v_req.need_payload, '{}'::jsonb),
    jsonb_build_object('accepted_at', timezone('utc', now()), 'source', 'negotiation_agree_deal')
  )
  returning id into v_deal_id;

  return v_accept || jsonb_build_object('deal_id', v_deal_id, 'session_id', v_session_id, 'version', v_version);
end;
$$;

create or replace function public.negotiation_list_for_request(p_request_id uuid)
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
  if v_uid is null and not public.is_admin() then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not public.is_admin() and not exists (
    select 1 from public.requests r where r.id = p_request_id and r.buyer_user_id = v_uid
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.updated_at desc), '[]'::jsonb)
    into v_rows
    from (
      select s.*,
        (
          select coalesce(jsonb_agg(row_to_json(e)::jsonb order by e.created_at), '[]'::jsonb)
            from public.negotiation_events e
           where e.session_id = s.id
        ) as events
      from public.negotiation_sessions s
      where s.request_id = p_request_id
    ) t;

  return jsonb_build_object(
    'settings', public.negotiation_settings_for(p_request_id),
    'sessions', coalesce(v_rows, '[]'::jsonb)
  );
end;
$$;

create or replace function public.request_build_shortlist(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_settings jsonb;
  v_ceiling int;
  v_rows jsonb;
begin
  if v_uid is null and not public.is_admin() and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_admin() and not exists (
    select 1 from public.requests r where r.id = p_request_id and r.buyer_user_id = v_uid
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_settings := public.negotiation_settings_for(p_request_id);
  v_ceiling := (v_settings->>'ceilingMinor')::int;

  select coalesce(jsonb_agg(item order by sort_key), '[]'::jsonb)
    into v_rows
    from (
      select
        q.amount_minor::numeric / nullif(coalesce(v_ceiling, q.amount_minor * 2), 0) as sort_key,
        jsonb_build_object(
          'quote_id', q.id,
          'vendor_profile_id', q.vendor_profile_id,
          'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
          'amount_minor', q.amount_minor,
          'currency', q.currency,
          'reason', format(
            '%s · ₦%s',
            coalesce(nullif(vp.business_name, ''), vp.display_name, 'Vendor'),
            to_char(round(q.amount_minor / 100.0), 'FM999,999,999')
          ),
          'breakdown', jsonb_build_object(
            'price_minor', q.amount_minor,
            'inspection_credit_minor', 0,
            'total_minor', q.amount_minor
          )
        ) as item
      from public.quotes q
      join public.vendor_profiles vp on vp.id = q.vendor_profile_id
      where q.request_id = p_request_id
        and q.status in ('sent', 'viewed', 'countered')
        and (v_ceiling is null or q.amount_minor <= v_ceiling)
      order by q.amount_minor asc
      limit 3
    ) s;

  return jsonb_build_object('options', coalesce(v_rows, '[]'::jsonb), 'settings', v_settings);
end;
$$;

revoke all on function public.negotiation_settings_for(uuid) from public;
grant execute on function public.negotiation_settings_for(uuid) to authenticated, service_role;
revoke all on function public.buyer_upsert_negotiation_settings(uuid, jsonb) from public;
grant execute on function public.buyer_upsert_negotiation_settings(uuid, jsonb) to authenticated;
revoke all on function public.negotiation_ensure_session(uuid, uuid, uuid) from public;
grant execute on function public.negotiation_ensure_session(uuid, uuid, uuid) to authenticated, service_role;
revoke all on function public.negotiation_propose_counter(uuid, uuid, int, text, boolean) from public;
grant execute on function public.negotiation_propose_counter(uuid, uuid, int, text, boolean) to authenticated, service_role;
revoke all on function public.negotiation_record_vendor_revision(uuid, int) from public;
grant execute on function public.negotiation_record_vendor_revision(uuid, int) to service_role;
revoke all on function public.negotiation_agree_deal(uuid) from public;
grant execute on function public.negotiation_agree_deal(uuid) to authenticated;
revoke all on function public.negotiation_list_for_request(uuid) from public;
grant execute on function public.negotiation_list_for_request(uuid) to authenticated, service_role;
revoke all on function public.request_build_shortlist(uuid) from public;
grant execute on function public.request_build_shortlist(uuid) to authenticated, service_role;
