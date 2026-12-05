-- Prompt 83: real vendor leads and quotes (quotes + quote_revisions, offer bridge, vendor/buyer RPCs).
-- Down: supabase/rollbacks/20260375000001_vendor_quotes_p83.down.sql

-- ---------------------------------------------------------------------------
-- 1. quotes + quote_revisions
-- ---------------------------------------------------------------------------
create table if not exists public.quotes (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete cascade,
  mission_id uuid not null references public.missions (id) on delete cascade,
  request_item_id uuid references public.request_items (id) on delete set null,
  lead_id uuid not null references public.vendor_leads (id) on delete cascade,
  vendor_profile_id uuid not null references public.vendor_profiles (id) on delete cascade,
  vendor_user_id uuid not null references public.profiles (id) on delete cascade,
  offer_id uuid references public.offers (id) on delete set null,
  kind text not null check (kind in ('instant', 'rate_card', 'custom', 'inspection_offer')),
  amount_minor integer not null check (amount_minor >= 0),
  currency text not null default 'NGN' check (currency = 'NGN'),
  breakdown jsonb not null default '{}'::jsonb,
  message text not null default '' check (char_length(message) <= 2000),
  valid_until timestamptz,
  status text not null default 'draft' check (
    status in (
      'draft', 'sent', 'viewed', 'countered', 'accepted',
      'declined', 'expired', 'withdrawn'
    )
  ),
  revision integer not null default 1 check (revision >= 1),
  created_by_channel text not null default 'app'
    check (created_by_channel in ('app', 'whatsapp', 'system')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint quotes_offer_unique unique (offer_id)
);

create unique index if not exists quotes_one_open_per_lead_idx
  on public.quotes (lead_id)
  where status not in ('withdrawn', 'declined', 'expired');

create index if not exists quotes_request_status_idx
  on public.quotes (request_id, status, created_at desc);

create index if not exists quotes_vendor_idx
  on public.quotes (vendor_profile_id, created_at desc);

create index if not exists quotes_valid_until_idx
  on public.quotes (valid_until)
  where status in ('sent', 'viewed', 'countered') and valid_until is not null;

drop trigger if exists quotes_set_updated_at on public.quotes;
create trigger quotes_set_updated_at
before update on public.quotes
for each row execute function public.set_updated_at();

create table if not exists public.quote_revisions (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references public.quotes (id) on delete cascade,
  revision integer not null check (revision >= 1),
  amount_minor integer not null check (amount_minor >= 0),
  breakdown jsonb not null default '{}'::jsonb,
  message text not null default '' check (char_length(message) <= 2000),
  created_by_channel text not null default 'app'
    check (created_by_channel in ('app', 'whatsapp', 'system')),
  created_at timestamptz not null default timezone('utc', now()),
  unique (quote_id, revision)
);

create index if not exists quote_revisions_quote_idx
  on public.quote_revisions (quote_id, revision desc);

alter table public.vendor_profiles
  add column if not exists outreach_metrics jsonb not null default '{}'::jsonb;

alter table public.quotes enable row level security;
alter table public.quote_revisions enable row level security;

drop policy if exists quotes_vendor_select on public.quotes;
create policy quotes_vendor_select on public.quotes
  for select to authenticated
  using (
    public.is_admin()
    or vendor_user_id = auth.uid()
    or exists (
      select 1 from public.requests r
      where r.id = quotes.request_id
        and r.buyer_user_id = auth.uid()
    )
  );

drop policy if exists quote_revisions_participant_select on public.quote_revisions;
create policy quote_revisions_participant_select on public.quote_revisions
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.quotes q
      where q.id = quote_revisions.quote_id
        and (
          q.vendor_user_id = auth.uid()
          or exists (
            select 1 from public.requests r
            where r.id = q.request_id and r.buyer_user_id = auth.uid()
          )
        )
    )
  );

drop policy if exists quotes_service_all on public.quotes;
create policy quotes_service_all on public.quotes
  for all to service_role using (true) with check (true);

drop policy if exists quote_revisions_service_all on public.quote_revisions;
create policy quote_revisions_service_all on public.quote_revisions
  for all to service_role using (true) with check (true);

grant select on public.quotes to authenticated;
grant select on public.quote_revisions to authenticated;
grant select, insert, update, delete on public.quotes to service_role;
grant select, insert, update, delete on public.quote_revisions to service_role;

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------
create or replace function public.request_count_open_quotes(p_request_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select (
    select count(*)::int
      from public.quotes q
     where q.request_id = p_request_id
       and q.status in ('draft', 'sent', 'viewed', 'countered', 'accepted')
  ) + (
    select count(*)::int
      from public.offers o
      join public.missions m on m.id = o.mission_id
     where m.request_id = p_request_id
       and o.status in ('pending', 'accepted')
       and not exists (select 1 from public.quotes q2 where q2.offer_id = o.id)
  );
$$;

revoke all on function public.request_count_open_quotes(uuid) from public, anon;
grant execute on function public.request_count_open_quotes(uuid) to service_role;

create or replace function public.vendor_touch_outreach_metrics(
  p_vendor_profile_id uuid,
  p_event text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_metrics jsonb;
  v_leads integer;
  v_quoted integer;
  v_accepted integer;
begin
  select count(*)::int,
         count(*) filter (where status = 'quoted')::int
    into v_leads, v_quoted
    from public.vendor_leads
   where vendor_profile_id = p_vendor_profile_id;

  select count(*)::int into v_accepted
    from public.quotes
   where vendor_profile_id = p_vendor_profile_id
     and status = 'accepted';

  v_metrics := jsonb_build_object(
    'leads_total', v_leads,
    'quotes_sent', v_quoted,
    'quotes_accepted', v_accepted,
    'last_event', p_event,
    'updated_at', timezone('utc', now())
  );

  update public.vendor_profiles
     set outreach_metrics = coalesce(outreach_metrics, '{}'::jsonb) || v_metrics
   where id = p_vendor_profile_id;
end;
$$;

revoke all on function public.vendor_touch_outreach_metrics(uuid, text) from public, anon, authenticated;
grant execute on function public.vendor_touch_outreach_metrics(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 3. vendor_send_quote (internal + public)
-- ---------------------------------------------------------------------------
create or replace function public.vendor_send_quote_internal(
  p_lead_id uuid,
  p_kind text,
  p_amount_minor integer,
  p_breakdown jsonb default '{}'::jsonb,
  p_message text default '',
  p_request_item_id uuid default null,
  p_valid_hours integer default 48,
  p_channel text default 'app',
  p_vendor_user_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := coalesce(p_vendor_user_id, auth.uid());
  v_lead public.vendor_leads;
  v_vp public.vendor_profiles;
  v_quote_id uuid;
  v_offer_id uuid;
  v_valid_until timestamptz;
  v_msg text := left(btrim(coalesce(p_message, '')), 2000);
  v_breakdown jsonb := coalesce(p_breakdown, '{}'::jsonb);
  v_hours integer := greatest(coalesce(p_valid_hours, 48), 1);
  v_channel text := lower(coalesce(p_channel, 'app'));
begin
  if v_uid is null and p_channel <> 'system' then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  if p_kind not in ('instant', 'rate_card', 'custom', 'inspection_offer') then
    raise exception 'bad_quote_kind' using errcode = '22023';
  end if;
  if p_amount_minor is null or p_amount_minor < 0 then
    raise exception 'bad_amount' using errcode = '22023';
  end if;
  if v_channel not in ('app', 'whatsapp', 'system') then
    raise exception 'bad_channel' using errcode = '22023';
  end if;

  select * into v_lead from public.vendor_leads where id = p_lead_id for update;
  if not found then
    raise exception 'lead_not_found' using errcode = 'P0002';
  end if;
  if v_lead.status not in ('sent', 'viewed', 'quoted') then
    raise exception 'lead_not_open' using errcode = '22023';
  end if;

  select * into v_vp from public.vendor_profiles where id = v_lead.vendor_profile_id;
  if not found then
    raise exception 'vendor_not_found' using errcode = 'P0002';
  end if;
  if p_channel <> 'system' and v_vp.user_id <> v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  v_valid_until := timezone('utc', now()) + make_interval(hours => v_hours);

  insert into public.quotes (
    request_id, mission_id, request_item_id, lead_id,
    vendor_profile_id, vendor_user_id, kind,
    amount_minor, breakdown, message, valid_until,
    status, revision, created_by_channel
  )
  values (
    v_lead.request_id,
    v_lead.mission_id,
    p_request_item_id,
    v_lead.id,
    v_lead.vendor_profile_id,
    v_vp.user_id,
    p_kind,
    p_amount_minor,
    v_breakdown,
    v_msg,
    v_valid_until,
  case when p_kind = 'instant' and p_channel = 'system' then 'sent' else 'sent' end,
    1,
    v_channel
  )
  returning id into v_quote_id;

  insert into public.quote_revisions (
    quote_id, revision, amount_minor, breakdown, message, created_by_channel
  )
  values (v_quote_id, 1, p_amount_minor, v_breakdown, v_msg, v_channel);

  insert into public.offers (
    mission_id,
    vendor_profile_id,
    vendor_user_id,
    amount_minor,
    currency,
    message,
    status,
    rank_reason
  )
  values (
    v_lead.mission_id,
    v_lead.vendor_profile_id,
    v_vp.user_id,
    p_amount_minor,
    'NGN',
    v_msg,
    'pending',
    p_kind
  )
  returning id into v_offer_id;

  update public.quotes
     set offer_id = v_offer_id
   where id = v_quote_id;

  update public.vendor_leads
     set status = 'quoted',
         quoted_amount_minor = p_amount_minor,
         updated_at = timezone('utc', now())
   where id = v_lead.id;

  update public.mission_candidates
     set status = 'responded',
         responded_at = coalesce(responded_at, timezone('utc', now())),
         updated_at = timezone('utc', now())
   where mission_id = v_lead.mission_id
     and vendor_profile_id = v_lead.vendor_profile_id;

  update public.request_matches
     set status = 'responded', updated_at = timezone('utc', now())
   where request_id = v_lead.request_id
     and vendor_profile_id = v_lead.vendor_profile_id
     and status in ('contacted', 'nudged', 'selected');

  perform public.vendor_touch_outreach_metrics(v_lead.vendor_profile_id, 'quote_sent');
  perform public.request_record_event(
    v_lead.request_id, 'quote_received', v_channel, v_vp.user_id,
    jsonb_build_object(
      'quoteId', v_quote_id,
      'offerId', v_offer_id,
      'leadId', v_lead.id,
      'kind', p_kind,
      'amountMinor', p_amount_minor
    )
  );

  return jsonb_build_object(
    'quote_id', v_quote_id,
    'offer_id', v_offer_id,
    'status', 'sent',
    'valid_until', v_valid_until
  );
exception
  when unique_violation then
    raise exception 'quote_already_open' using errcode = '23505';
end;
$$;

create or replace function public.vendor_send_quote(
  p_lead_id uuid,
  p_kind text,
  p_amount_minor integer,
  p_breakdown jsonb default '{}'::jsonb,
  p_message text default '',
  p_request_item_id uuid default null,
  p_valid_hours integer default 48,
  p_channel text default 'app'
)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.vendor_send_quote_internal(
    p_lead_id, p_kind, p_amount_minor, p_breakdown, p_message,
    p_request_item_id, p_valid_hours, p_channel, auth.uid()
  );
$$;

revoke all on function public.vendor_send_quote_internal(uuid, text, integer, jsonb, text, uuid, integer, text, uuid) from public;
grant execute on function public.vendor_send_quote_internal(uuid, text, integer, jsonb, text, uuid, integer, text, uuid) to service_role;

revoke all on function public.vendor_send_quote(uuid, text, integer, jsonb, text, uuid, integer, text) from public, anon;
grant execute on function public.vendor_send_quote(uuid, text, integer, jsonb, text, uuid, integer, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Other vendor quote RPCs
-- ---------------------------------------------------------------------------
create or replace function public.vendor_decline_lead(
  p_lead_id uuid,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_lead public.vendor_leads;
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_lead from public.vendor_leads where id = p_lead_id for update;
  if not found then
    raise exception 'lead_not_found' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.vendor_profiles vp
    where vp.id = v_lead.vendor_profile_id and vp.user_id = v_uid
  ) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_lead.status in ('declined', 'expired', 'withdrawn') then
    return jsonb_build_object('lead_id', p_lead_id, 'status', v_lead.status, 'idempotent', true);
  end if;

  update public.vendor_leads
     set status = 'declined',
         decline_reason = v_reason,
         updated_at = timezone('utc', now())
   where id = p_lead_id;

  update public.request_matches
     set status = 'declined', updated_at = timezone('utc', now())
   where request_id = v_lead.request_id
     and vendor_profile_id = v_lead.vendor_profile_id
     and status not in ('declined', 'withdrawn');

  perform public.vendor_touch_outreach_metrics(v_lead.vendor_profile_id, 'lead_declined');

  return jsonb_build_object('lead_id', p_lead_id, 'status', 'declined');
end;
$$;

revoke all on function public.vendor_decline_lead(uuid, text) from public, anon;
grant execute on function public.vendor_decline_lead(uuid, text) to authenticated;

create or replace function public.vendor_withdraw_quote(p_quote_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_quote public.quotes;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_quote from public.quotes where id = p_quote_id for update;
  if not found then
    raise exception 'quote_not_found' using errcode = 'P0002';
  end if;
  if v_quote.vendor_user_id <> v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_quote.status = 'accepted' then
    raise exception 'quote_accepted' using errcode = '22023';
  end if;
  if v_quote.status in ('withdrawn', 'declined', 'expired') then
    return jsonb_build_object('quote_id', p_quote_id, 'status', v_quote.status, 'idempotent', true);
  end if;

  update public.quotes
     set status = 'withdrawn', updated_at = timezone('utc', now())
   where id = p_quote_id;

  if v_quote.offer_id is not null then
    update public.offers
       set status = 'declined'
     where id = v_quote.offer_id
       and status = 'pending';
  end if;

  update public.vendor_leads
     set status = 'viewed', updated_at = timezone('utc', now())
   where id = v_quote.lead_id
     and status = 'quoted';

  perform public.vendor_touch_outreach_metrics(v_quote.vendor_profile_id, 'quote_withdrawn');

  return jsonb_build_object('quote_id', p_quote_id, 'status', 'withdrawn');
end;
$$;

revoke all on function public.vendor_withdraw_quote(uuid) from public, anon;
grant execute on function public.vendor_withdraw_quote(uuid) to authenticated;

create or replace function public.vendor_revise_quote(
  p_quote_id uuid,
  p_amount_minor integer,
  p_breakdown jsonb default '{}'::jsonb,
  p_message text default '',
  p_channel text default 'app'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_quote public.quotes;
  v_revision integer;
  v_msg text := left(btrim(coalesce(p_message, '')), 2000);
  v_breakdown jsonb := coalesce(p_breakdown, '{}'::jsonb);
  v_channel text := lower(coalesce(p_channel, 'app'));
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_amount_minor is null or p_amount_minor < 0 then
    raise exception 'bad_amount' using errcode = '22023';
  end if;

  select * into v_quote from public.quotes where id = p_quote_id for update;
  if not found then
    raise exception 'quote_not_found' using errcode = 'P0002';
  end if;
  if v_quote.vendor_user_id <> v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_quote.status = 'accepted' then
    raise exception 'quote_accepted' using errcode = '22023';
  end if;
  if v_quote.status not in ('sent', 'viewed', 'countered') then
    raise exception 'quote_not_editable' using errcode = '22023';
  end if;

  v_revision := v_quote.revision + 1;

  insert into public.quote_revisions (
    quote_id, revision, amount_minor, breakdown, message, created_by_channel
  )
  values (v_quote.id, v_revision, p_amount_minor, v_breakdown, v_msg, v_channel);

  update public.quotes
     set amount_minor = p_amount_minor,
         breakdown = v_breakdown,
         message = v_msg,
         revision = v_revision,
         status = 'sent',
         updated_at = timezone('utc', now())
   where id = v_quote.id;

  if v_quote.offer_id is not null then
    update public.offers
       set amount_minor = p_amount_minor,
           message = v_msg,
           updated_at = timezone('utc', now())
     where id = v_quote.offer_id
       and status = 'pending';
  end if;

  return jsonb_build_object('quote_id', p_quote_id, 'revision', v_revision, 'status', 'sent');
end;
$$;

revoke all on function public.vendor_revise_quote(uuid, integer, jsonb, text, text) from public, anon;
grant execute on function public.vendor_revise_quote(uuid, integer, jsonb, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. buyer_accept_quote (race-safe)
-- ---------------------------------------------------------------------------
create or replace function public.buyer_accept_quote(p_quote_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_quote public.quotes;
  v_req public.requests;
  v_offer public.offers;
  v_booking_id uuid;
  v_inspection_id uuid;
  v_service text;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select * into v_quote from public.quotes where id = p_quote_id for update;
  if not found then
    raise exception 'quote_not_found' using errcode = 'P0002';
  end if;

  select * into v_req from public.requests where id = v_quote.request_id for update;
  if not found or v_req.buyer_user_id <> v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  if v_quote.status not in ('sent', 'viewed', 'countered') then
    raise exception 'quote_not_acceptable' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.bookings b
    where b.mission_id = v_quote.mission_id
  ) then
    raise exception 'already_booked' using errcode = '22023';
  end if;

  if v_req.lifecycle in ('BOOKED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'CANCELLED') then
    raise exception 'already_booked' using errcode = '22023';
  end if;

  if v_quote.offer_id is null then
    raise exception 'offer_missing' using errcode = '22023';
  end if;

  select * into v_offer from public.offers where id = v_quote.offer_id for update;
  if v_offer.status <> 'pending' then
    raise exception 'offer_not_pending' using errcode = '22023';
  end if;

  update public.quotes
     set status = 'accepted', updated_at = timezone('utc', now())
   where id = v_quote.id;

  update public.offers set status = 'accepted' where id = v_offer.id;

  update public.offers
     set status = 'declined'
   where mission_id = v_quote.mission_id
     and id <> v_offer.id
     and status = 'pending';

  if v_quote.kind = 'inspection_offer' then
    select ri.service_slug into v_service
      from public.request_items ri
     where ri.id = coalesce(
       v_quote.request_item_id,
       (select id from public.request_items where request_id = v_quote.request_id order by sort_order limit 1)
     );
    v_service := coalesce(v_service, 'inspection');

    insert into public.inspection_bookings (
      request_id, buyer_user_id, vendor_profile_id, service_slug, state, fee_minor, currency, quote
    )
    values (
      v_quote.request_id,
      v_uid,
      v_quote.vendor_profile_id,
      v_service,
      'INSPECTION_REQUESTED',
      v_quote.amount_minor,
      v_quote.currency,
      jsonb_build_object('quote_id', v_quote.id, 'kind', v_quote.kind)
    )
    returning id into v_inspection_id;
  else
    insert into public.bookings (
      mission_id, offer_id, buyer_user_id, vendor_profile_id, vendor_user_id,
      status, total_minor, currency
    )
    values (
      v_quote.mission_id,
      v_offer.id,
      v_uid,
      v_quote.vendor_profile_id,
      v_quote.vendor_user_id,
      'awaiting_payment',
      v_quote.amount_minor,
      v_quote.currency
    )
    returning id into v_booking_id;
  end if;

  update public.missions
     set status = 'BOOKED',
         state_entered_at = timezone('utc', now())
   where id = v_quote.mission_id
     and status is distinct from 'BOOKED';

  update public.quotes q
     set status = 'withdrawn', updated_at = timezone('utc', now())
   where q.request_id = v_quote.request_id
     and q.id <> v_quote.id
     and q.status in ('sent', 'viewed', 'countered', 'draft');

  update public.offers o
     set status = 'declined'
   where o.mission_id = v_quote.mission_id
     and o.id <> v_offer.id
     and o.status = 'pending';

  insert into public.notifications (user_id, event_type, title, body, url, data)
  select distinct q.vendor_user_id::text,
         'quote_closed',
         'Another quote was chosen',
         'The buyer accepted another vendor for this request. Thanks for quoting.',
         '/vendor/leads/',
         jsonb_build_object('request_id', v_quote.request_id)
    from public.quotes q
   where q.request_id = v_quote.request_id
     and q.id <> v_quote.id
     and q.status = 'withdrawn';

  insert into public.notifications (user_id, event_type, title, body, url, data)
  values (
    v_quote.vendor_user_id::text,
    'quote_accepted',
    'Your quote was accepted',
    'A buyer accepted your quote. Open bookings to confirm next steps.',
    '/vendor/bookings/',
    jsonb_build_object(
      'quote_id', v_quote.id,
      'request_id', v_quote.request_id,
      'booking_id', v_booking_id,
      'inspection_booking_id', v_inspection_id
    )
  );

  perform public.vendor_touch_outreach_metrics(v_quote.vendor_profile_id, 'quote_accepted');
  perform public.request_record_event(
    v_quote.request_id, 'booked', 'app', v_uid,
    jsonb_build_object('quoteId', v_quote.id, 'offerId', v_offer.id, 'bookingId', v_booking_id)
  );

  return jsonb_build_object(
    'quote_id', v_quote.id,
    'offer_id', v_offer.id,
    'booking_id', v_booking_id,
    'inspection_booking_id', v_inspection_id,
    'total_minor', v_quote.amount_minor,
    'currency', v_quote.currency
  );
end;
$$;

revoke all on function public.buyer_accept_quote(uuid) from public, anon;
grant execute on function public.buyer_accept_quote(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Vendor leads list/detail + bookings + dashboard + expiry
-- ---------------------------------------------------------------------------
create or replace function public.vendor_list_leads()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile uuid;
  v_rows jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select vp.id into v_profile
    from public.vendor_profiles vp
   where vp.user_id = v_uid
   order by vp.created_at desc
   limit 1;
  if v_profile is null then
    return '[]'::jsonb;
  end if;

  select coalesce(jsonb_agg(item order by created_at desc), '[]'::jsonb)
    into v_rows
  from (
    select
      l.created_at,
      jsonb_build_object(
        'id', l.id,
        'lead_ref', l.lead_ref,
        'status', l.status,
        'request_id', l.request_id,
        'mission_id', l.mission_id,
        'payload', l.payload,
        'expires_at', l.expires_at,
        'created_at', l.created_at,
        'updated_at', l.updated_at,
        'category_slug', r.category_slug,
        'area_slug', r.area_slug,
        'budget_min_minor', r.budget_min_minor,
        'budget_max_minor', r.budget_max_minor,
        'currency', r.currency,
        'active_quote', (
          select jsonb_build_object(
            'id', q.id,
            'status', q.status,
            'amount_minor', q.amount_minor,
            'kind', q.kind,
            'valid_until', q.valid_until
          )
          from public.quotes q
          where q.lead_id = l.id
            and q.status not in ('withdrawn', 'declined', 'expired')
          order by q.created_at desc
          limit 1
        )
      ) as item
    from public.vendor_leads l
    left join public.requests r on r.id = l.request_id
    where l.vendor_profile_id = v_profile
      and l.status not in ('pending_send', 'withdrawn')
  ) s;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

revoke all on function public.vendor_list_leads() from public, anon;
grant execute on function public.vendor_list_leads() to authenticated;

create or replace function public.vendor_get_lead(p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_lead public.vendor_leads;
  v_row jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_lead from public.vendor_leads where id = p_lead_id;
  if not found then
    raise exception 'lead_not_found' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.vendor_profiles vp
    where vp.id = v_lead.vendor_profile_id and vp.user_id = v_uid
  ) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  if v_lead.status = 'sent' then
    update public.vendor_leads
       set status = 'viewed', updated_at = timezone('utc', now())
     where id = v_lead.id;
    v_lead.status := 'viewed';
  end if;

  select jsonb_build_object(
    'id', l.id,
    'lead_ref', l.lead_ref,
    'status', l.status,
    'request_id', l.request_id,
    'mission_id', l.mission_id,
    'payload', l.payload,
    'expires_at', l.expires_at,
    'created_at', l.created_at,
    'updated_at', l.updated_at,
    'request', (
      select jsonb_build_object(
        'category_slug', r.category_slug,
        'area_slug', r.area_slug,
        'budget_min_minor', r.budget_min_minor,
        'budget_max_minor', r.budget_max_minor,
        'currency', r.currency,
        'need_payload', public.request_sanitize_lead_payload(r.need_payload)
      )
      from public.requests r where r.id = l.request_id
    ),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', ri.id,
        'service_slug', ri.service_slug,
        'quantity', ri.quantity,
        'attributes', ri.attributes
      ) order by ri.sort_order)
      from public.request_items ri
      where ri.request_id = l.request_id
    ), '[]'::jsonb),
    'quotes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id,
        'status', q.status,
        'kind', q.kind,
        'amount_minor', q.amount_minor,
        'breakdown', q.breakdown,
        'message', q.message,
        'revision', q.revision,
        'valid_until', q.valid_until,
        'created_by_channel', q.created_by_channel,
        'created_at', q.created_at,
        'revisions', coalesce((
          select jsonb_agg(jsonb_build_object(
            'revision', qr.revision,
            'amount_minor', qr.amount_minor,
            'breakdown', qr.breakdown,
            'message', qr.message,
            'created_by_channel', qr.created_by_channel,
            'created_at', qr.created_at
          ) order by qr.revision)
          from public.quote_revisions qr
          where qr.quote_id = q.id
        ), '[]'::jsonb)
      ) order by q.created_at desc)
      from public.quotes q
      where q.lead_id = l.id
    ), '[]'::jsonb)
  )
  into v_row
  from public.vendor_leads l
  where l.id = p_lead_id;

  return v_row;
end;
$$;

revoke all on function public.vendor_get_lead(uuid) from public, anon;
grant execute on function public.vendor_get_lead(uuid) to authenticated;

create or replace function public.vendor_list_bookings()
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
      b.created_at,
      jsonb_build_object(
        'id', b.id,
        'mission_id', b.mission_id,
        'offer_id', b.offer_id,
        'request_id', m.request_id,
        'status', b.status::text,
        'total_minor', b.total_minor,
        'currency', b.currency,
        'buyer_user_id', b.buyer_user_id,
        'created_at', b.created_at,
        'summary', coalesce(
          nullif(btrim(r.need_payload->>'summary'), ''),
          nullif(btrim(r.need_payload->>'title'), ''),
          r.category_slug
        )
      ) as item
    from public.bookings b
    join public.missions m on m.id = b.mission_id
    join public.requests r on r.id = m.request_id
    where b.vendor_user_id = v_uid
  ) s;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

revoke all on function public.vendor_list_bookings() from public, anon;
grant execute on function public.vendor_list_bookings() to authenticated;

create or replace function public.vendor_dashboard_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile uuid;
  v_open_leads integer := 0;
  v_quotes_sent integer := 0;
  v_bookings integer := 0;
  v_resp_rate numeric := 0;
  v_accept_rate numeric := 0;
  v_first_response_min numeric;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select vp.id into v_profile
    from public.vendor_profiles vp
   where vp.user_id = v_uid
   order by vp.created_at desc
   limit 1;
  if v_profile is null then
    return '{}'::jsonb;
  end if;

  select count(*)::int into v_open_leads
    from public.vendor_leads l
   where l.vendor_profile_id = v_profile
     and l.status in ('sent', 'viewed');

  select count(*)::int into v_quotes_sent
    from public.quotes q
   where q.vendor_profile_id = v_profile
     and q.status in ('sent', 'viewed', 'countered', 'accepted');

  select count(*)::int into v_bookings
    from public.bookings b
   where b.vendor_profile_id = v_profile;

  select case when count(*) = 0 then 0
              else round(count(*) filter (where status in ('viewed', 'quoted', 'declined'))::numeric / count(*)::numeric, 3)
         end
    into v_resp_rate
    from public.vendor_leads
   where vendor_profile_id = v_profile
     and status <> 'pending_send';

  select case when count(*) = 0 then 0
              else round(count(*) filter (where status = 'accepted')::numeric / count(*)::numeric, 3)
         end
    into v_accept_rate
    from public.quotes
   where vendor_profile_id = v_profile
     and status in ('sent', 'viewed', 'countered', 'accepted', 'withdrawn', 'declined', 'expired');

  select round(
    extract(epoch from (
      min(q.created_at) - min(l.created_at)
    )) / 60.0,
    2
  )
  into v_first_response_min
  from public.vendor_leads l
  join public.quotes q on q.lead_id = l.id
 where l.vendor_profile_id = v_profile;

  return jsonb_build_object(
    'open_leads', v_open_leads,
    'quotes_sent', v_quotes_sent,
    'bookings', v_bookings,
    'response_rate', coalesce(v_resp_rate, 0),
    'acceptance_rate', coalesce(v_accept_rate, 0),
    'time_to_first_quote_minutes', v_first_response_min,
    'outreach_metrics', (select outreach_metrics from public.vendor_profiles where id = v_profile)
  );
end;
$$;

revoke all on function public.vendor_dashboard_stats() from public, anon;
grant execute on function public.vendor_dashboard_stats() to authenticated;

create or replace function public.quote_expire_due()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
  r record;
begin
  for r in
    select q.id, q.offer_id
    from public.quotes q
    where q.status in ('sent', 'viewed', 'countered')
      and q.valid_until is not null
      and q.valid_until < timezone('utc', now())
    for update
  loop
    update public.quotes
       set status = 'expired', updated_at = timezone('utc', now())
     where id = r.id;
    if r.offer_id is not null then
      update public.offers
         set status = 'declined'
       where id = r.offer_id
         and status = 'pending';
    end if;
    v_count := v_count + 1;
  end loop;

  return jsonb_build_object('expired', v_count);
end;
$$;

revoke all on function public.quote_expire_due() from public, anon, authenticated;
grant execute on function public.quote_expire_due() to service_role;

-- ---------------------------------------------------------------------------
-- 7. buyer_get_request: include quotes array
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
    'quotes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id,
        'offer_id', q.offer_id,
        'vendor_profile_id', q.vendor_profile_id,
        'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
        'verification_tiers', to_jsonb(vp.verification_tiers),
        'kind', q.kind,
        'amount_minor', q.amount_minor,
        'currency', q.currency,
        'breakdown', q.breakdown,
        'message', coalesce(q.message, ''),
        'status', q.status,
        'revision', q.revision,
        'valid_until', q.valid_until,
        'created_by_channel', q.created_by_channel,
        'created_at', q.created_at
      ) order by q.created_at)
      from public.quotes q
      join public.vendor_profiles vp on vp.id = q.vendor_profile_id
      where q.request_id = r.id
        and q.status in ('sent', 'viewed', 'countered', 'accepted')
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

-- grants unchanged from P81

-- ---------------------------------------------------------------------------
-- 8. Cancel / edit: count quotes table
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

  select public.request_count_open_quotes(p_request_id) into v_quotes;

  if v_quotes > 0 and v_mission.id is not null then
    update public.offers
       set status = 'declined'
     where mission_id = v_mission.id and status = 'pending';
    update public.quotes
       set status = 'withdrawn', updated_at = timezone('utc', now())
     where request_id = p_request_id
       and status in ('draft', 'sent', 'viewed', 'countered');
    update public.vendor_leads
       set status = 'withdrawn'
     where request_id = p_request_id and status in ('pending_send', 'sent', 'viewed');
  end if;

  update public.requests
     set status = 'cancelled',
         need_payload = need_payload || jsonb_build_object('cancel_reason', v_reason)
   where id = p_request_id;

  if v_mission.id is not null then
    perform public.transition_mission(v_mission.id, 'CANCELLED'::public.mission_status, 'cancel:' || p_request_id::text);
    update public.missions
       set status = 'CANCELLED',
           state_entered_at = timezone('utc', now())
     where id = v_mission.id and status is distinct from 'CANCELLED';
  end if;

  update public.requests
     set lifecycle = 'CANCELLED'
   where id = p_request_id and lifecycle is distinct from 'CANCELLED';

  perform public.request_record_event(
    p_request_id, 'cancelled', p_channel, p_actor,
    jsonb_build_object('reason', v_reason, 'hadQuotes', v_quotes > 0)
  );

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
  select public.request_count_open_quotes(p_request_id) into v_quotes;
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

-- ---------------------------------------------------------------------------
-- 9. Instant quote on lead delivery (extends P82)
-- ---------------------------------------------------------------------------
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
  v_opt_in boolean := false;
  v_instant jsonb := null;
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

  select coalesce(vp.instant_quote_opt_in, false) into v_opt_in
    from public.vendor_profiles vp
   where vp.id = v_match.vendor_profile_id;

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

  if v_match.instant_quote_eligible
     and v_opt_in
     and v_match.instant_quote_amount_minor is not null then
    begin
      v_instant := public.vendor_send_quote_internal(
        v_lead_id,
        'instant',
        v_match.instant_quote_amount_minor,
        '{}'::jsonb,
        'Instant quote from your rate card',
        null,
        24,
        'system',
        v_match.vendor_user_id
      );
    exception when others then
      v_instant := jsonb_build_object('ok', false, 'error', sqlerrm);
    end;
  end if;

  perform public.request_record_event(
    v_match.request_id, 'lead_sent', 'system', null,
    jsonb_build_object(
      'leadId', v_lead_id,
      'vendorProfileId', v_match.vendor_profile_id,
      'wave', v_match.wave,
      'channel', case when v_identity is not null then 'in_app+whatsapp' else 'in_app' end,
      'instantQuote', v_instant
    )
  );

  return jsonb_build_object(
    'ok', true,
    'live', true,
    'leadId', v_lead_id,
    'wave', v_match.wave,
    'whatsappIdentity', v_identity,
    'instantQuote', v_instant
  );
end;
$$;

revoke all on function public.request_deliver_match_lead(uuid) from public, anon, authenticated;
grant execute on function public.request_deliver_match_lead(uuid) to service_role;