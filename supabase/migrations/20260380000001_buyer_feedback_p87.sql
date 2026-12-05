-- Prompt 87: buyer feedback loop — deliveries, timeline, mute/park, choose-by-rank, shortlist timers.
-- Down: supabase/rollbacks/20260380000001_buyer_feedback_p87.down.sql

-- ---------------------------------------------------------------------------
-- 1. requests.buyer_feedback + expand request_events kinds
-- ---------------------------------------------------------------------------
alter table public.requests
  add column if not exists buyer_feedback jsonb not null default '{}'::jsonb;

comment on column public.requests.buyer_feedback is
  'Prompt 87: muted, parked, shortlistReminders, lastNudgeAtByMilestone, quoteCardIds.';

alter table public.request_events drop constraint if exists request_events_kind_check;
alter table public.request_events
  add constraint request_events_kind_check check (kind in (
    'nudge', 'widen', 'narrow', 'add_vendor', 'message_buyer', 'cancel', 'reassign_inspection', 'close_unmet',
    'created', 'edited', 'matched', 'lead_sent', 'quote_received', 'widened', 'narrowed',
    'accepted', 'booked', 'cancelled', 'expired', 'closed', 'admin_action', 'state_changed',
    'shortlist_ready', 'shortlist_reminder', 'parked', 'reopened', 'muted', 'unmuted',
    'vendors_contacted', 'first_quote', 'nothing_yet', 'negotiation_update',
    'deal_agreed', 'inspection_scheduled', 'check_in_code', 'quote_ready_approve',
    'job_started', 'job_completed', 'payment_due', 'review_request', 'claim_update'
  ));

-- ---------------------------------------------------------------------------
-- 2. buyer_update_deliveries — what was sent to the buyer, where, status
-- ---------------------------------------------------------------------------
create table if not exists public.buyer_update_deliveries (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete cascade,
  buyer_user_id uuid references auth.users (id) on delete set null,
  milestone text not null,
  channel text not null check (channel in (
    'in_app', 'push', 'email', 'whatsapp', 'sms', 'admin'
  )),
  status text not null default 'queued' check (status in (
    'queued', 'sent', 'delivered', 'failed', 'skipped', 'muted'
  )),
  title text not null default '',
  body text not null default '',
  payload jsonb not null default '{}'::jsonb,
  reason text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists buyer_update_deliveries_request_idx
  on public.buyer_update_deliveries (request_id, created_at desc);
create index if not exists buyer_update_deliveries_milestone_idx
  on public.buyer_update_deliveries (request_id, milestone, channel, created_at desc);

drop trigger if exists buyer_update_deliveries_set_updated_at on public.buyer_update_deliveries;
create trigger buyer_update_deliveries_set_updated_at
before update on public.buyer_update_deliveries
for each row execute function public.set_updated_at();

alter table public.buyer_update_deliveries enable row level security;

drop policy if exists buyer_update_deliveries_service on public.buyer_update_deliveries;
create policy buyer_update_deliveries_service on public.buyer_update_deliveries
  for all to service_role using (true) with check (true);

drop policy if exists buyer_update_deliveries_buyer_select on public.buyer_update_deliveries;
create policy buyer_update_deliveries_buyer_select on public.buyer_update_deliveries
  for select to authenticated
  using (
    buyer_user_id = auth.uid()
    or exists (
      select 1 from public.requests r
      where r.id = buyer_update_deliveries.request_id
        and r.buyer_user_id = auth.uid()
    )
  );

drop policy if exists buyer_update_deliveries_admin_select on public.buyer_update_deliveries;
create policy buyer_update_deliveries_admin_select on public.buyer_update_deliveries
  for select to authenticated
  using (public.is_admin());

grant select on public.buyer_update_deliveries to authenticated;
grant select, insert, update, delete on public.buyer_update_deliveries to service_role;

-- ---------------------------------------------------------------------------
-- 3. Milestone copy helper (mirrors packages/core buyer-milestones)
-- ---------------------------------------------------------------------------
create or replace function public.buyer_milestone_copy(p_milestone text)
returns jsonb
language plpgsql
immutable
as $$
begin
  return case p_milestone
    when 'request_received' then jsonb_build_object(
      'title', 'We got your ask',
      'body', 'AskAlert is matching verified vendors near you.',
      'event_type', 'reminder')
    when 'vendors_contacted' then jsonb_build_object(
      'title', 'Vendors contacted',
      'body', 'We asked vendors for quotes. Names stay private until you choose.',
      'event_type', 'vendor_replied')
    when 'first_quote' then jsonb_build_object(
      'title', 'First quote in',
      'body', 'A vendor replied. More quotes may still arrive.',
      'event_type', 'quotes_ready')
    when 'quotes_ready' then jsonb_build_object(
      'title', 'Quotes ready',
      'body', 'Your shortlist is ready. Compare and pick one.',
      'event_type', 'quotes_ready')
    when 'nothing_yet' then jsonb_build_object(
      'title', 'Still waiting on vendors',
      'body', 'No quotes yet. You can widen the search, wait a bit longer, or edit your ask.',
      'event_type', 'reminder')
    when 'negotiation_update' then jsonb_build_object(
      'title', 'Negotiation update',
      'body', 'There is a new offer on your ask.',
      'event_type', 'vendor_replied')
    when 'shortlist_ready' then jsonb_build_object(
      'title', 'Your shortlist is ready',
      'body', 'Pick a vendor to book. Open the app to compare.',
      'event_type', 'quotes_ready')
    when 'deal_agreed' then jsonb_build_object(
      'title', 'Deal agreed',
      'body', 'You accepted a quote. Next step is payment.',
      'event_type', 'booking_confirmed')
    when 'booking_confirmed' then jsonb_build_object(
      'title', 'Booking confirmed',
      'body', 'Your booking is confirmed. We will keep you updated.',
      'event_type', 'booking_confirmed')
    when 'shortlist_reminder' then jsonb_build_object(
      'title', 'Still deciding?',
      'body', 'Your shortlist is waiting. Pick a vendor or reopen later.',
      'event_type', 'reminder')
    when 'parked' then jsonb_build_object(
      'title', 'Request parked',
      'body', 'We parked this ask after two reminders. Tap Reopen when you are ready.',
      'event_type', 'reminder')
    when 'reopened' then jsonb_build_object(
      'title', 'Request reopened',
      'body', 'Your ask is active again.',
      'event_type', 'reminder')
    when 'job_completed' then jsonb_build_object(
      'title', 'Job completed',
      'body', 'Confirm the job is done, then leave a quick review.',
      'event_type', 'reminder')
    when 'payment_due' then jsonb_build_object(
      'title', 'Payment due',
      'body', 'Finish payment to confirm your booking.',
      'event_type', 'payment_issue')
    when 'review_request' then jsonb_build_object(
      'title', 'How did it go?',
      'body', 'Tap to leave a rating. It helps the next buyer.',
      'event_type', 'tip')
    when 'admin_update' then jsonb_build_object(
      'title', 'Update from AskAlert',
      'body', 'There is a manual update on your request.',
      'event_type', 'reminder')
    else jsonb_build_object(
      'title', initcap(replace(p_milestone, '_', ' ')),
      'body', 'There is an update on your ask.',
      'event_type', 'reminder')
  end;
end;
$$;

create or replace function public.buyer_event_kind_to_milestone(p_kind text)
returns text
language sql
immutable
as $$
  select case p_kind
    when 'created' then 'request_received'
    when 'matched' then 'vendors_contacted'
    when 'lead_sent' then 'vendors_contacted'
    when 'quote_received' then 'first_quote'
    when 'shortlist_ready' then 'shortlist_ready'
    when 'shortlist_reminder' then 'shortlist_reminder'
    when 'parked' then 'parked'
    when 'reopened' then 'reopened'
    when 'accepted' then 'deal_agreed'
    when 'booked' then 'booking_confirmed'
    when 'negotiation_update' then 'negotiation_update'
    when 'nothing_yet' then 'nothing_yet'
    when 'inspection_scheduled' then 'inspection_scheduled'
    when 'check_in_code' then 'check_in_code'
    when 'quote_ready_approve' then 'quote_ready_approve'
    when 'job_started' then 'job_started'
    when 'job_completed' then 'job_completed'
    when 'payment_due' then 'payment_due'
    when 'review_request' then 'review_request'
    when 'claim_update' then 'claim_update'
    when 'message_buyer' then 'admin_update'
    else null
  end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Fan-out: write deliveries + in-app notification (respect mute + nudge gap)
-- ---------------------------------------------------------------------------
create or replace function public.buyer_fanout_milestone(
  p_request_id uuid,
  p_milestone text,
  p_payload jsonb default '{}'::jsonb,
  p_force boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.requests;
  v_copy jsonb;
  v_muted boolean;
  v_last timestamptz;
  v_interval interval;
  v_channels text[] := array['in_app'];
  v_channel text;
  v_status text;
  v_ids uuid[] := '{}';
  v_id uuid;
  v_title text;
  v_body text;
  v_event_type text;
  v_url text;
begin
  select * into v_req from public.requests where id = p_request_id for update;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;

  v_muted := coalesce((v_req.buyer_feedback->>'muted')::boolean, false);
  v_copy := public.buyer_milestone_copy(p_milestone);
  v_title := coalesce(p_payload->>'title', v_copy->>'title');
  v_body := coalesce(p_payload->>'body', v_copy->>'body');
  v_event_type := coalesce(v_copy->>'event_type', 'reminder');
  v_url := '/app/request/' || p_request_id::text;

  -- Nudge gap: shortlist_reminder / nothing_yet at most once per interval.
  if not p_force and p_milestone in ('shortlist_reminder', 'nothing_yet', 'shortlist_ready', 'quotes_ready') then
    v_interval := case p_milestone
      when 'shortlist_reminder' then interval '24 hours'
      when 'nothing_yet' then interval '2 hours'
      else interval '1 hour'
    end;
    v_last := nullif(v_req.buyer_feedback #>> array['lastNudgeAtByMilestone', p_milestone], '')::timestamptz;
    if v_last is not null and v_last > timezone('utc', now()) - v_interval then
      return jsonb_build_object('ok', false, 'reason', 'nudge_limited', 'milestone', p_milestone);
    end if;
  end if;

  if p_milestone = 'shortlist_ready' then
    v_channels := array['in_app', 'whatsapp'];
  elsif p_milestone in ('payment_due', 'deal_agreed', 'booking_confirmed') then
    v_channels := array['in_app', 'push', 'email', 'whatsapp'];
  elsif p_milestone in ('first_quote', 'quotes_ready', 'vendors_contacted', 'negotiation_update') then
    v_channels := array['in_app', 'push', 'whatsapp'];
  elsif p_milestone = 'admin_update' then
    v_channels := array['in_app', 'admin'];
  end if;

  foreach v_channel in array v_channels loop
    -- Mute always skips paid / push channels; p_force only bypasses the nudge gap.
    if v_muted and v_channel <> 'in_app' then
      v_status := 'muted';
    else
      v_status := case when v_channel = 'in_app' then 'sent' else 'queued' end;
    end if;

    insert into public.buyer_update_deliveries (
      request_id, buyer_user_id, milestone, channel, status, title, body, payload, reason
    ) values (
      p_request_id,
      v_req.buyer_user_id,
      p_milestone,
      v_channel,
      v_status,
      v_title,
      v_body,
      coalesce(p_payload, '{}'::jsonb) || jsonb_build_object('url', v_url),
      case when v_status = 'muted' then 'request_muted' else null end
    )
    returning id into v_id;
    v_ids := array_append(v_ids, v_id);
  end loop;

  -- In-app notification always lands so the timeline stays current; mute only skips other channels.
  if v_req.buyer_user_id is not null then
    insert into public.notifications (user_id, event_type, title, body, url, data)
    values (
      v_req.buyer_user_id::text,
      v_event_type,
      v_title,
      v_body,
      v_url,
      jsonb_build_object(
        'request_id', p_request_id,
        'milestone', p_milestone,
        'payload', coalesce(p_payload, '{}'::jsonb),
        'muted', v_muted
      )
    );
  end if;

  update public.requests
     set buyer_feedback = coalesce(buyer_feedback, '{}'::jsonb)
       || jsonb_build_object(
            'lastNudgeAtByMilestone',
            coalesce(buyer_feedback->'lastNudgeAtByMilestone', '{}'::jsonb)
              || jsonb_build_object(p_milestone, timezone('utc', now())::text)
          ),
         updated_at = timezone('utc', now())
   where id = p_request_id;

  return jsonb_build_object(
    'ok', true,
    'milestone', p_milestone,
    'delivery_ids', to_jsonb(v_ids),
    'muted', v_muted,
    'channels', to_jsonb(v_channels)
  );
end;
$$;

revoke all on function public.buyer_fanout_milestone(uuid, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.buyer_fanout_milestone(uuid, text, jsonb, boolean) to service_role;

-- Fire fan-out when a mapped request_event is appended.
create or replace function public.request_events_buyer_fanout()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_milestone text;
begin
  v_milestone := public.buyer_event_kind_to_milestone(new.kind);
  if v_milestone is null then
    return new;
  end if;
  -- first_quote only on the first quote_received for the request
  if new.kind = 'quote_received' then
    if (select count(*) from public.request_events e
         where e.request_id = new.request_id and e.kind = 'quote_received' and e.id <> new.id) > 0 then
      -- Later quotes: bump to quotes_ready when we hit 2+
      if (select count(*) from public.quotes q
           where q.request_id = new.request_id and q.status in ('sent', 'viewed', 'countered')) >= 2 then
        perform public.buyer_fanout_milestone(new.request_id, 'quotes_ready', new.data, false);
      end if;
      return new;
    end if;
  end if;
  perform public.buyer_fanout_milestone(new.request_id, v_milestone, new.data, false);
  return new;
end;
$$;

drop trigger if exists request_events_buyer_fanout on public.request_events;
create trigger request_events_buyer_fanout
after insert on public.request_events
for each row execute function public.request_events_buyer_fanout();

-- ---------------------------------------------------------------------------
-- 5. Timeline + now summary for the buyer app
-- ---------------------------------------------------------------------------
create or replace function public.buyer_list_request_timeline(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.requests;
  v_events jsonb;
  v_summary jsonb;
  v_quotes int;
  v_contacted int;
  v_parked boolean;
  v_muted boolean;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select * into v_req from public.requests where id = p_request_id;
  if not found or v_req.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', e.id,
      'kind', e.kind,
      'channel', e.channel,
      'created_at', e.created_at,
      'data', e.data,
      'label', case e.kind
        when 'created' then 'Request received'
        when 'matched' then 'Vendors matched'
        when 'lead_sent' then 'Vendors contacted'
        when 'quote_received' then 'Quote received'
        when 'shortlist_ready' then 'Shortlist ready'
        when 'shortlist_reminder' then 'Shortlist reminder'
        when 'parked' then 'Parked'
        when 'reopened' then 'Reopened'
        when 'accepted' then 'Deal agreed'
        when 'booked' then 'Booked'
        when 'message_buyer' then 'Update from AskAlert'
        else initcap(replace(e.kind, '_', ' '))
      end
    ) order by e.created_at asc
  ), '[]'::jsonb)
    into v_events
    from public.request_events e
   where e.request_id = p_request_id;

  select count(*)::int into v_quotes
    from public.quotes q
   where q.request_id = p_request_id
     and q.status in ('sent', 'viewed', 'countered', 'accepted');

  select count(*)::int into v_contacted
    from public.vendor_leads vl
   where vl.request_id = p_request_id;

  v_parked := coalesce((v_req.buyer_feedback->>'parked')::boolean, false);
  v_muted := coalesce((v_req.buyer_feedback->>'muted')::boolean, false);

  v_summary := case
    when v_muted then jsonb_build_object(
      'headline', 'Updates muted on this ask',
      'expectation', 'You will not get pings until you unmute.',
      'next_action', 'Unmute to hear from AskAlert again',
      'next_action_kind', 'none')
    when v_parked then jsonb_build_object(
      'headline', 'This ask is parked',
      'expectation', 'Nothing happens until you reopen.',
      'next_action', 'Reopen this request',
      'next_action_kind', 'reopen')
    when v_req.lifecycle = 'BOOKED' then jsonb_build_object(
      'headline', 'Booked — payment next',
      'expectation', 'Pay to lock in the vendor.',
      'next_action', 'Complete payment',
      'next_action_kind', 'pay')
    when v_req.lifecycle = 'COMPLETED' then jsonb_build_object(
      'headline', 'Job completed',
      'expectation', 'A quick review helps the next buyer.',
      'next_action', 'Leave a rating',
      'next_action_kind', 'review')
    -- Quotes ready (or shortlist marked) beats early lifecycle labels.
    when v_quotes > 0
      or exists (
        select 1 from public.request_events e
         where e.request_id = p_request_id and e.kind = 'shortlist_ready'
      )
      or v_req.lifecycle in ('SHORTLISTED', 'AWAITING_BUYER', 'NEGOTIATING')
    then jsonb_build_object(
      'headline', case when v_quotes > 0
        then v_quotes::text || ' quotes ready'
        else 'Waiting for your pick' end,
      'expectation', 'Vendors hold prices for a limited time.',
      'next_action', 'Compare and choose a vendor',
      'next_action_kind', 'compare')
    when v_req.lifecycle in ('SUBMITTED', 'MATCHING') then jsonb_build_object(
      'headline', 'Finding vendors',
      'expectation', 'Usually 1 to 2 hours in Lekki.',
      'next_action', 'Wait — we will ping you when quotes land',
      'next_action_kind', 'wait')
    when v_req.lifecycle in ('OUTREACH', 'COLLECTING') then jsonb_build_object(
      'headline', case when v_contacted > 0
        then 'Asked ' || v_contacted::text || ' vendors'
        else 'Asking vendors' end,
      'expectation', 'Usually 1 to 2 hours for first replies.',
      'next_action', 'Wait, or widen the search if it takes too long',
      'next_action_kind', 'widen')
    else jsonb_build_object(
      'headline', lower(replace(v_req.lifecycle::text, '_', ' ')),
      'expectation', 'AskAlert will update you on the next step.',
      'next_action', 'Open this request for details',
      'next_action_kind', 'none')
  end;

  return jsonb_build_object(
    'request_id', p_request_id,
    'lifecycle', v_req.lifecycle,
    'parked', v_parked,
    'muted', v_muted,
    'events', v_events,
    'now', v_summary
  );
end;
$$;

revoke all on function public.buyer_list_request_timeline(uuid) from public, anon;
grant execute on function public.buyer_list_request_timeline(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Mute / park / reopen
-- ---------------------------------------------------------------------------
create or replace function public.buyer_mute_request(p_request_id uuid, p_muted boolean)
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
  select * into v_req from public.requests where id = p_request_id for update;
  if not found or v_req.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  update public.requests
     set buyer_feedback = coalesce(buyer_feedback, '{}'::jsonb)
       || jsonb_build_object('muted', p_muted),
         updated_at = timezone('utc', now())
   where id = p_request_id;

  perform public.request_record_event(
    p_request_id,
    case when p_muted then 'muted' else 'unmuted' end,
    'app',
    v_uid,
    jsonb_build_object('muted', p_muted)
  );

  return jsonb_build_object('ok', true, 'muted', p_muted);
end;
$$;

revoke all on function public.buyer_mute_request(uuid, boolean) from public, anon;
grant execute on function public.buyer_mute_request(uuid, boolean) to authenticated;

create or replace function public.buyer_reopen_request(p_request_id uuid)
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
  select * into v_req from public.requests where id = p_request_id for update;
  if not found or v_req.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if not coalesce((v_req.buyer_feedback->>'parked')::boolean, false) then
    return jsonb_build_object('ok', true, 'parked', false, 'already', true);
  end if;

  update public.requests
     set buyer_feedback = coalesce(buyer_feedback, '{}'::jsonb)
       || jsonb_build_object(
            'parked', false,
            'parkedAt', null,
            'shortlistReminders', 0
          ),
         updated_at = timezone('utc', now())
   where id = p_request_id;

  perform public.request_record_event(
    p_request_id, 'reopened', 'app', v_uid, '{}'::jsonb
  );

  return jsonb_build_object('ok', true, 'parked', false);
end;
$$;

revoke all on function public.buyer_reopen_request(uuid) from public, anon;
grant execute on function public.buyer_reopen_request(uuid) to authenticated;

create or replace function public.service_park_request(p_request_id uuid, p_reason text default 'silent_buyer')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.requests;
begin
  select * into v_req from public.requests where id = p_request_id for update;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;

  update public.requests
     set buyer_feedback = coalesce(buyer_feedback, '{}'::jsonb)
       || jsonb_build_object(
            'parked', true,
            'parkedAt', timezone('utc', now())::text,
            'parkReason', p_reason
          ),
         updated_at = timezone('utc', now())
   where id = p_request_id;

  perform public.request_record_event(
    p_request_id, 'parked', 'system', null,
    jsonb_build_object('reason', p_reason)
  );

  return jsonb_build_object('ok', true, 'parked', true);
end;
$$;

revoke all on function public.service_park_request(uuid, text) from public, anon, authenticated;
grant execute on function public.service_park_request(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Accept by shortlist choice (app + WhatsApp Choose N)
-- ---------------------------------------------------------------------------
create or replace function public.buyer_accept_quote_choice(
  p_request_id uuid,
  p_choice int
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.requests;
  v_quote_id uuid;
  v_card_ids jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_choice < 1 or p_choice > 3 then
    raise exception 'invalid_choice' using errcode = '22023';
  end if;

  select * into v_req from public.requests where id = p_request_id for update;
  if not found or v_req.buyer_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  v_card_ids := v_req.buyer_feedback->'quoteCardIds';
  if v_card_ids is not null and jsonb_typeof(v_card_ids) = 'array'
     and jsonb_array_length(v_card_ids) >= p_choice then
    v_quote_id := (v_card_ids ->> (p_choice - 1))::uuid;
  else
    select q.id into v_quote_id
      from public.quotes q
     where q.request_id = p_request_id
       and q.status in ('sent', 'viewed', 'countered')
     order by q.amount_minor asc, q.created_at asc
     offset (p_choice - 1)
     limit 1;
  end if;

  if v_quote_id is null then
    raise exception 'quote_not_found' using errcode = 'P0002';
  end if;

  return public.buyer_accept_quote(v_quote_id);
end;
$$;

revoke all on function public.buyer_accept_quote_choice(uuid, int) from public, anon;
grant execute on function public.buyer_accept_quote_choice(uuid, int) to authenticated;

-- Service path for WhatsApp (identity already linked to buyer).
create or replace function public.service_buyer_accept_quote_choice(
  p_request_id uuid,
  p_choice int,
  p_buyer_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.requests;
  v_quote_id uuid;
  v_card_ids jsonb;
  v_quote public.quotes;
  v_offer public.offers;
  v_booking_id uuid;
  v_inspection_id uuid;
  v_service text;
begin
  if p_choice < 1 or p_choice > 3 then
    raise exception 'invalid_choice' using errcode = '22023';
  end if;

  select * into v_req from public.requests where id = p_request_id for update;
  if not found or v_req.buyer_user_id is distinct from p_buyer_user_id then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  v_card_ids := v_req.buyer_feedback->'quoteCardIds';
  if v_card_ids is not null and jsonb_typeof(v_card_ids) = 'array'
     and jsonb_array_length(v_card_ids) >= p_choice then
    v_quote_id := (v_card_ids ->> (p_choice - 1))::uuid;
  else
    select q.id into v_quote_id
      from public.quotes q
     where q.request_id = p_request_id
       and q.status in ('sent', 'viewed', 'countered')
     order by q.amount_minor asc, q.created_at asc
     offset (p_choice - 1)
     limit 1;
  end if;

  if v_quote_id is null then
    raise exception 'quote_not_found' using errcode = 'P0002';
  end if;

  select * into v_quote from public.quotes where id = v_quote_id for update;
  if v_quote.status not in ('sent', 'viewed', 'countered') then
    raise exception 'quote_not_acceptable' using errcode = '22023';
  end if;
  if exists (select 1 from public.bookings b where b.mission_id = v_quote.mission_id) then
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
   where mission_id = v_quote.mission_id and id <> v_offer.id and status = 'pending';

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
    ) values (
      v_quote.request_id, p_buyer_user_id, v_quote.vendor_profile_id, v_service,
      'INSPECTION_REQUESTED', v_quote.amount_minor, v_quote.currency,
      jsonb_build_object('quote_id', v_quote.id, 'kind', v_quote.kind, 'source', 'whatsapp_choose')
    )
    returning id into v_inspection_id;
  else
    insert into public.bookings (
      mission_id, offer_id, buyer_user_id, vendor_profile_id, vendor_user_id,
      status, total_minor, currency
    ) values (
      v_quote.mission_id, v_offer.id, p_buyer_user_id, v_quote.vendor_profile_id,
      v_quote.vendor_user_id, 'awaiting_payment', v_quote.amount_minor, v_quote.currency
    )
    returning id into v_booking_id;
  end if;

  update public.missions
     set status = 'BOOKED', state_entered_at = timezone('utc', now())
   where id = v_quote.mission_id and status is distinct from 'BOOKED';

  update public.quotes q
     set status = 'withdrawn', updated_at = timezone('utc', now())
   where q.request_id = v_quote.request_id
     and q.id <> v_quote.id
     and q.status in ('sent', 'viewed', 'countered', 'draft');

  perform public.request_record_event(
    v_quote.request_id, 'booked', 'whatsapp', p_buyer_user_id,
    jsonb_build_object(
      'quoteId', v_quote.id,
      'choice', p_choice,
      'bookingId', v_booking_id,
      'source', 'whatsapp_choose'
    )
  );

  return jsonb_build_object(
    'quote_id', v_quote.id,
    'offer_id', v_offer.id,
    'booking_id', v_booking_id,
    'inspection_booking_id', v_inspection_id,
    'total_minor', v_quote.amount_minor,
    'currency', v_quote.currency,
    'choice', p_choice
  );
end;
$$;

revoke all on function public.service_buyer_accept_quote_choice(uuid, int, uuid)
  from public, anon, authenticated;
grant execute on function public.service_buyer_accept_quote_choice(uuid, int, uuid) to service_role;

-- Persist the quote card ordering used for Choose N.
create or replace function public.service_set_quote_card_ids(
  p_request_id uuid,
  p_quote_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.requests
     set buyer_feedback = coalesce(buyer_feedback, '{}'::jsonb)
       || jsonb_build_object('quoteCardIds', to_jsonb(p_quote_ids[1:3])),
         updated_at = timezone('utc', now())
   where id = p_request_id;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('ok', true, 'quote_ids', to_jsonb(p_quote_ids[1:3]));
end;
$$;

revoke all on function public.service_set_quote_card_ids(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.service_set_quote_card_ids(uuid, uuid[]) to service_role;

-- ---------------------------------------------------------------------------
-- 8. Shortlist ready + reminder / park timer (service)
-- ---------------------------------------------------------------------------
create or replace function public.service_mark_shortlist_ready(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[];
begin
  select array_agg(q.id order by q.amount_minor asc, q.created_at asc)
    into v_ids
    from (
      select id, amount_minor, created_at
        from public.quotes
       where request_id = p_request_id
         and status in ('sent', 'viewed', 'countered')
       order by amount_minor asc, created_at asc
       limit 3
    ) q;

  if v_ids is null or array_length(v_ids, 1) is null then
    return jsonb_build_object('ok', false, 'reason', 'no_quotes');
  end if;

  perform public.service_set_quote_card_ids(p_request_id, v_ids);
  -- request_events trigger fans out shortlist_ready to the buyer channels.
  perform public.request_record_event(
    p_request_id, 'shortlist_ready', 'system', null,
    jsonb_build_object('quoteIds', to_jsonb(v_ids))
  );

  return jsonb_build_object('ok', true, 'quote_ids', to_jsonb(v_ids));
end;
$$;

revoke all on function public.service_mark_shortlist_ready(uuid) from public, anon, authenticated;
grant execute on function public.service_mark_shortlist_ready(uuid) to service_role;

create or replace function public.request_run_shortlist_reminders(
  p_reminder_after interval default interval '24 hours'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_count int;
  v_last timestamptz;
  v_reminded int := 0;
  v_parked int := 0;
  v_action text;
begin
  for r in
    select req.id, req.buyer_feedback, req.lifecycle, req.updated_at
      from public.requests req
     where req.lifecycle not in (
             'BOOKED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'CANCELLED', 'EXPIRED'
           )
       and coalesce((req.buyer_feedback->>'parked')::boolean, false) is not true
       and coalesce((req.buyer_feedback->>'muted')::boolean, false) is not true
       and exists (
         select 1 from public.request_events e
          where e.request_id = req.id and e.kind = 'shortlist_ready'
       )
  loop
    v_count := coalesce((r.buyer_feedback->>'shortlistReminders')::int, 0);
    v_last := nullif(r.buyer_feedback #>> array['lastNudgeAtByMilestone', 'shortlist_reminder'], '')::timestamptz;
    if v_last is null then
      select max(e.created_at) into v_last
        from public.request_events e
       where e.request_id = r.id and e.kind = 'shortlist_ready';
    end if;
    if v_last is null or v_last > timezone('utc', now()) - p_reminder_after then
      continue;
    end if;

    if v_count < 2 then
      v_action := 'remind';
    elsif v_count = 2 then
      v_action := 'park';
    else
      continue;
    end if;

    if v_action = 'remind' then
      update public.requests
         set buyer_feedback = coalesce(buyer_feedback, '{}'::jsonb)
           || jsonb_build_object('shortlistReminders', v_count + 1),
             updated_at = timezone('utc', now())
       where id = r.id;
      perform public.request_record_event(
        r.id, 'shortlist_reminder', 'system', null,
        jsonb_build_object('reminder', v_count + 1)
      );
      v_reminded := v_reminded + 1;
    else
      perform public.service_park_request(r.id, 'silent_buyer_two_reminders');
      v_parked := v_parked + 1;
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'reminded', v_reminded, 'parked', v_parked);
end;
$$;

revoke all on function public.request_run_shortlist_reminders(interval) from public, anon, authenticated;
grant execute on function public.request_run_shortlist_reminders(interval) to service_role;

-- ---------------------------------------------------------------------------
-- 9. Admin delivery log + record Update the buyer into deliveries
-- ---------------------------------------------------------------------------
create or replace function public.admin_list_buyer_deliveries(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', d.id,
      'milestone', d.milestone,
      'channel', d.channel,
      'status', d.status,
      'title', d.title,
      'body', d.body,
      'reason', d.reason,
      'created_at', d.created_at,
      'payload', d.payload
    ) order by d.created_at desc
  ), '[]'::jsonb)
    into v_rows
    from public.buyer_update_deliveries d
   where d.request_id = p_request_id;

  return jsonb_build_object('request_id', p_request_id, 'deliveries', v_rows);
end;
$$;

revoke all on function public.admin_list_buyer_deliveries(uuid) from public, anon;
grant execute on function public.admin_list_buyer_deliveries(uuid) to authenticated;

-- Update the buyer: same RPC as before, plus a delivery log row.
create or replace function public.admin_message_request_buyer(p_request_id uuid, p_message text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.requests;
  v_message text := trim(coalesce(p_message, ''));
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if length(v_message) < 5 then
    raise exception 'message_required' using errcode = '22023';
  end if;
  if length(v_message) > 1000 then
    raise exception 'text_too_long' using errcode = '22023';
  end if;
  if public.redact_contact_text(v_message) <> v_message then
    raise exception 'message_has_contact_details' using errcode = '22023';
  end if;

  select * into v_r from public.requests where id = p_request_id;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  if v_r.buyer_user_id is null or v_r.request_source = 'whatsapp' then
    raise exception 'use_desk' using errcode = '22023';
  end if;

  insert into public.notifications (user_id, event_type, title, body, url, data)
  values (
    v_r.buyer_user_id::text,
    'admin_message',
    'A message about your request',
    v_message,
    '/app/request/' || p_request_id::text,
    jsonb_build_object('request_id', p_request_id)
  );

  insert into public.buyer_update_deliveries (
    request_id, buyer_user_id, milestone, channel, status, title, body, payload
  ) values (
    p_request_id,
    v_r.buyer_user_id,
    'admin_update',
    'admin',
    'sent',
    'Update from AskAlert',
    v_message,
    jsonb_build_object('source', 'admin_message')
  );

  perform public.request_admin_record(p_request_id, 'message_buyer', 'done', '',
    jsonb_build_object('channel', 'in_app', 'length', length(v_message)));
  return jsonb_build_object('ok', true, 'channel', 'in_app');
end;
$$;

revoke all on function public.admin_message_request_buyer(uuid, text) from public, anon;
grant execute on function public.admin_message_request_buyer(uuid, text) to authenticated;
