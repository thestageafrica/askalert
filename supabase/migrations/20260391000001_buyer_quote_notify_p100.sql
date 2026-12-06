-- Prompt 100: drain buyer_update_deliveries, notifications RPC, honest quote fields.
-- Down: supabase/rollbacks/20260391000001_buyer_quote_notify_p100.down.sql

-- ---------------------------------------------------------------------------
-- 1. Delivery queue columns for claim / retry / quiet-hours hold
-- ---------------------------------------------------------------------------
alter table public.buyer_update_deliveries
  add column if not exists attempt_count integer not null default 0
    check (attempt_count >= 0),
  add column if not exists claimed_at timestamptz,
  add column if not exists not_before timestamptz,
  add column if not exists notification_id uuid references public.notifications (id) on delete set null;

create index if not exists buyer_update_deliveries_claim_idx
  on public.buyer_update_deliveries (status, channel, created_at)
  where status = 'queued';

create index if not exists buyer_update_deliveries_notif_idx
  on public.buyer_update_deliveries (notification_id)
  where notification_id is not null;

-- Production may already have duplicate queued rows; keep the oldest, skip the rest.
with ranked as (
  select id,
         row_number() over (
           partition by request_id, milestone, channel
           order by created_at asc, id asc
         ) as rn
    from public.buyer_update_deliveries
   where status = 'queued'
)
update public.buyer_update_deliveries d
   set status = 'skipped',
       reason = 'dedupe_queued',
       updated_at = timezone('utc', now())
  from ranked r
 where d.id = r.id
   and r.rn > 1;

-- Avoid duplicate active queue rows for the same milestone + channel.
create unique index if not exists buyer_update_deliveries_queued_uniq
  on public.buyer_update_deliveries (request_id, milestone, channel)
  where status = 'queued';

-- ---------------------------------------------------------------------------
-- 2. Fan-out: link in-app notification id + add email for quote milestones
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
  v_notification_id uuid;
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
    v_channels := array['in_app', 'push', 'email', 'whatsapp'];
  elsif p_milestone in ('payment_due', 'deal_agreed', 'booking_confirmed') then
    v_channels := array['in_app', 'push', 'email', 'whatsapp'];
  elsif p_milestone in ('first_quote', 'quotes_ready', 'vendors_contacted', 'negotiation_update') then
    v_channels := array['in_app', 'push', 'email', 'whatsapp'];
  elsif p_milestone = 'admin_update' then
    v_channels := array['in_app', 'admin'];
  end if;

  -- In-app notification first so push can reference it.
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
    )
    returning id into v_notification_id;
  end if;

  foreach v_channel in array v_channels loop
    if v_muted and v_channel <> 'in_app' then
      v_status := 'muted';
    else
      v_status := case when v_channel = 'in_app' then 'sent' else 'queued' end;
    end if;

    if v_status = 'queued' and exists (
      select 1 from public.buyer_update_deliveries d
       where d.request_id = p_request_id
         and d.milestone = p_milestone
         and d.channel = v_channel
         and d.status = 'queued'
    ) then
      continue;
    end if;

    insert into public.buyer_update_deliveries (
      request_id, buyer_user_id, milestone, channel, status, title, body, payload, reason,
      notification_id
    ) values (
      p_request_id,
      v_req.buyer_user_id,
      p_milestone,
      v_channel,
      v_status,
      v_title,
      v_body,
      coalesce(p_payload, '{}'::jsonb) || jsonb_build_object('url', v_url),
      case when v_status = 'muted' then 'request_muted' else null end,
      v_notification_id
    )
    returning id into v_id;

    v_ids := array_append(v_ids, v_id);
  end loop;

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
    'channels', to_jsonb(v_channels),
    'notification_id', v_notification_id
  );
end;
$$;

revoke all on function public.buyer_fanout_milestone(uuid, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.buyer_fanout_milestone(uuid, text, jsonb, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Claim / finish drain RPCs
-- ---------------------------------------------------------------------------
create or replace function public.claim_buyer_update_deliveries(p_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  with picked as (
    select d.id
      from public.buyer_update_deliveries d
     where d.status = 'queued'
       and d.channel in ('push', 'whatsapp', 'email')
       and d.milestone in ('first_quote', 'quotes_ready', 'shortlist_ready', 'negotiation_update')
       and (d.not_before is null or d.not_before <= timezone('utc', now()))
       and (d.claimed_at is null or d.claimed_at < timezone('utc', now()) - interval '5 minutes')
     order by d.created_at asc
     limit greatest(1, least(coalesce(p_limit, 20), 50))
     for update skip locked
  ),
  marked as (
    update public.buyer_update_deliveries d
       set claimed_at = timezone('utc', now()),
           attempt_count = d.attempt_count + 1,
           updated_at = timezone('utc', now())
      from picked
     where d.id = picked.id
     returning d.*
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'request_id', m.request_id,
      'buyer_user_id', m.buyer_user_id,
      'milestone', m.milestone,
      'channel', m.channel,
      'title', m.title,
      'body', m.body,
      'payload', m.payload,
      'notification_id', m.notification_id,
      'attempt_count', m.attempt_count,
      'buyer_phone', p.phone_e164,
      'buyer_name', coalesce(nullif(p.display_name, ''), split_part(coalesce(u.email, ''), '@', 1), 'there'),
      'buyer_email', u.email,
      'request_ref', r.request_ref,
      'whatsapp_identity_id', wi.id,
      'last_inbound_at', wi.last_inbound_at,
      'opted_out_at', wi.opted_out_at,
      'preferences', jsonb_build_object(
        'channels_by_event', np.channels_by_event,
        'quiet_hours', np.quiet_hours
      ),
      'quote_options', (
        select coalesce(jsonb_agg(opt order by opt->>'amount_minor'), '[]'::jsonb)
        from (
          select jsonb_build_object(
            'quoteId', q.id,
            'vendorFirstName', split_part(
              coalesce(nullif(vp.business_name, ''), vp.display_name, 'Vendor'),
              ' ',
              1
            ),
            'amountMinor', q.amount_minor,
            'currency', q.currency,
            'rating', (
              select round(avg(rv.rating)::numeric, 1)
                from public.reviews rv
               where rv.vendor_profile_id = vp.id
            ),
            'slotLabel', nullif(q.breakdown->>'slotLabel', ''),
            'reason', nullif(q.message, ''),
            'kind', q.kind,
            'validUntil', q.valid_until,
            'verificationTiers', to_jsonb(vp.verification_tiers)
          ) as opt
            from public.quotes q
            join public.vendor_profiles vp on vp.id = q.vendor_profile_id
           where q.request_id = m.request_id
             and q.status in ('sent', 'viewed', 'countered')
           order by q.amount_minor asc, q.created_at asc
           limit 3
        ) qopts
      ),
      'free_nudge_used', coalesce((r.buyer_feedback->>'freeWaNudgeUsed')::boolean, false)
    )
  ), '[]'::jsonb)
    into v_rows
    from marked m
    join public.requests r on r.id = m.request_id
    left join public.profiles p on p.id = m.buyer_user_id
    left join auth.users u on u.id = m.buyer_user_id
    left join public.notification_preferences np on np.user_id = m.buyer_user_id::text
    left join lateral (
      select wi2.*
        from public.whatsapp_identities wi2
       where wi2.user_id = m.buyer_user_id
          or wi2.id = r.whatsapp_identity_id
       order by case when wi2.user_id = m.buyer_user_id then 0 else 1 end,
                wi2.last_inbound_at desc nulls last
       limit 1
    ) wi on true;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

revoke all on function public.claim_buyer_update_deliveries(integer) from public, anon, authenticated;
grant execute on function public.claim_buyer_update_deliveries(integer) to service_role;

create or replace function public.finish_buyer_update_delivery(
  p_id uuid,
  p_status text,
  p_reason text default null,
  p_hold_minutes integer default null,
  p_extra jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.buyer_update_deliveries;
  v_safe_reason text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_status not in ('sent', 'failed', 'skipped', 'queued') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  v_safe_reason := nullif(left(regexp_replace(coalesce(p_reason, ''), '[^a-z0-9_]', '', 'gi'), 80), '');

  select * into v_row from public.buyer_update_deliveries where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  if p_status = 'queued' and p_hold_minutes is not null and p_hold_minutes > 0 then
    update public.buyer_update_deliveries
       set status = 'queued',
           claimed_at = null,
           not_before = timezone('utc', now()) + make_interval(mins => p_hold_minutes),
           reason = coalesce(v_safe_reason, reason),
           payload = coalesce(payload, '{}'::jsonb) || coalesce(p_extra, '{}'::jsonb),
           updated_at = timezone('utc', now())
     where id = p_id;
    return jsonb_build_object('ok', true, 'status', 'queued', 'held', true);
  end if;

  if p_status = 'failed' and v_row.attempt_count < 5 then
    update public.buyer_update_deliveries
       set status = 'queued',
           claimed_at = null,
           not_before = timezone('utc', now()) + interval '2 minutes' * greatest(v_row.attempt_count, 1),
           reason = coalesce(v_safe_reason, reason),
           payload = coalesce(payload, '{}'::jsonb) || coalesce(p_extra, '{}'::jsonb),
           updated_at = timezone('utc', now())
     where id = p_id;
    return jsonb_build_object('ok', true, 'status', 'queued', 'retry', true);
  end if;

  update public.buyer_update_deliveries
     set status = p_status,
         claimed_at = null,
         reason = coalesce(v_safe_reason, reason),
         payload = coalesce(payload, '{}'::jsonb) || coalesce(p_extra, '{}'::jsonb),
         updated_at = timezone('utc', now())
   where id = p_id;

  if p_status = 'sent'
     and coalesce(p_extra->>'free_nudge', '') = 'true'
     and v_row.request_id is not null then
    update public.requests
       set buyer_feedback = coalesce(buyer_feedback, '{}'::jsonb)
         || jsonb_build_object('freeWaNudgeUsed', true),
           updated_at = timezone('utc', now())
     where id = v_row.request_id;
  end if;

  if p_status = 'sent'
     and v_row.channel = 'whatsapp'
     and jsonb_typeof(p_extra->'quote_ids') = 'array' then
    perform public.service_set_quote_card_ids(
      v_row.request_id,
      array(select jsonb_array_elements_text(p_extra->'quote_ids')::uuid)
    );
  end if;

  return jsonb_build_object('ok', true, 'status', p_status);
end;
$$;

revoke all on function public.finish_buyer_update_delivery(uuid, text, text, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.finish_buyer_update_delivery(uuid, text, text, integer, jsonb)
  to service_role;

-- ---------------------------------------------------------------------------
-- 4. Buyer notifications list / mark-read RPCs
-- ---------------------------------------------------------------------------
create or replace function public.buyer_list_notifications(
  p_limit integer default 40,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_rows jsonb;
  v_unread int;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select count(*)::int into v_unread
    from public.notifications n
   where n.user_id = v_uid::text
     and n.read_at is null;

  select coalesce(jsonb_agg(row_to_json(x)::jsonb), '[]'::jsonb)
    into v_rows
    from (
      select
        n.id,
        n.event_type,
        n.title,
        n.body,
        n.url,
        n.read_at,
        n.created_at,
        n.data
      from public.notifications n
      where n.user_id = v_uid::text
      order by n.created_at desc
      limit greatest(1, least(coalesce(p_limit, 40), 100))
      offset greatest(coalesce(p_offset, 0), 0)
    ) x;

  return jsonb_build_object(
    'items', v_rows,
    'unread_count', v_unread
  );
end;
$$;

revoke all on function public.buyer_list_notifications(integer, integer) from public, anon;
grant execute on function public.buyer_list_notifications(integer, integer) to authenticated;

create or replace function public.buyer_mark_notification_read(p_id uuid)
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

  update public.notifications
     set read_at = coalesce(read_at, timezone('utc', now()))
   where id = p_id
     and user_id = v_uid::text;

  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object('ok', true, 'id', p_id);
end;
$$;

revoke all on function public.buyer_mark_notification_read(uuid) from public, anon;
grant execute on function public.buyer_mark_notification_read(uuid) to authenticated;

create or replace function public.buyer_mark_all_notifications_read()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_count int;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  update public.notifications
     set read_at = timezone('utc', now())
   where user_id = v_uid::text
     and read_at is null;

  get diagnostics v_count = row_count;
  return jsonb_build_object('ok', true, 'marked', v_count);
end;
$$;

revoke all on function public.buyer_mark_all_notifications_read() from public, anon;
grant execute on function public.buyer_mark_all_notifications_read() to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Honest buyer_get_request quote fields (rating, badges, response time)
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

  if not public.buyer_owns_request(p_request_id, v_uid) then
    raise exception 'not_found' using errcode = 'P0002';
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
        'badges', (
          select coalesce(jsonb_agg(t), '[]'::jsonb)
            from unnest(vp.verification_tiers) as t
        ),
        'kind', q.kind,
        'amount_minor', q.amount_minor,
        'currency', q.currency,
        'breakdown', q.breakdown,
        'message', coalesce(q.message, ''),
        'status', q.status,
        'revision', q.revision,
        'valid_until', q.valid_until,
        'created_by_channel', q.created_by_channel,
        'created_at', q.created_at,
        'rating', (
          select round(avg(rv.rating)::numeric, 1)
            from public.reviews rv
           where rv.vendor_profile_id = vp.id
        ),
        'rating_count', (
          select count(*)::int
            from public.reviews rv
           where rv.vendor_profile_id = vp.id
        ),
        'response_time_minutes', (
          select case
            when q.created_at >= vl.created_at
              then greatest(1, round(extract(epoch from (q.created_at - vl.created_at)) / 60.0)::int)
            else null
          end
          from public.vendor_leads vl
         where vl.request_id = q.request_id
           and vl.vendor_profile_id = q.vendor_profile_id
         order by vl.created_at desc
         limit 1
        ),
        'recommended', false,
        'slot_label', nullif(q.breakdown->>'slotLabel', '')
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
  where r.id = p_request_id;

  if v_row is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

-- grants unchanged
