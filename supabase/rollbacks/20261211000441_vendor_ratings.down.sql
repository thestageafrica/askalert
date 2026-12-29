-- Down for 20261211000441_vendor_ratings.sql.
drop function public.admin_moderate_review(uuid, text, text);
drop function public.admin_list_reviews(text);
drop function public.vendor_my_reviews(timestamptz);
drop function public.vendor_reviews_json(uuid, integer, timestamptz);
drop function public.vendor_reply_review(uuid, text);
delete from public.notification_templates where event_key = 'review_reply';
drop function public.buyer_booking_review(uuid);
drop function public.buyer_edit_review(uuid, integer, text, text[]);
drop function public.buyer_submit_review(uuid, integer, text, uuid, text[]);
drop function public.vendor_rating(uuid);
drop policy reviews_own_select on public.reviews;
create policy reviews_auth_select on public.reviews for select to authenticated using (true);
drop index public.reviews_vendor_shown_idx;
alter table public.reviews drop column tags, drop column edited_at, drop column hidden_at, drop column hidden_by, drop column hidden_reason, drop column checked_at, drop column checked_by;
drop function public.review_tags_ok(text[]);
delete from public.price_settings where grp = 'ratings';

CREATE OR REPLACE FUNCTION public.buyer_submit_review(p_booking_id uuid, p_rating integer, p_comment text DEFAULT ''::text, p_inspection_booking_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_booking public.bookings;
  v_inspection public.inspection_bookings;
  v_vendor uuid;
  v_id uuid;
  v_comment text := coalesce(p_comment, '');
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'invalid_rating' using errcode = '22023';
  end if;
  if char_length(v_comment) > 1000 then
    raise exception 'comment_too_long' using errcode = '22023';
  end if;

  if p_booking_id is not null then
    select * into v_booking from public.bookings where id = p_booking_id for update;
    if not found or v_booking.buyer_user_id is distinct from v_uid then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
    if v_booking.status <> 'completed' then
      raise exception 'booking_not_completed' using errcode = '22023';
    end if;
    if exists (select 1 from public.reviews rv where rv.booking_id = p_booking_id) then
      raise exception 'review_exists' using errcode = '22023';
    end if;
    v_vendor := v_booking.vendor_profile_id;
  elsif p_inspection_booking_id is not null then
    select * into v_inspection from public.inspection_bookings where id = p_inspection_booking_id for update;
    if not found or v_inspection.buyer_user_id is distinct from v_uid then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
    if v_inspection.state not in ('COMPLETED', 'WARRANTY', 'CLOSED') then
      raise exception 'inspection_not_completed' using errcode = '22023';
    end if;
    if exists (select 1 from public.reviews rv where rv.inspection_booking_id = p_inspection_booking_id) then
      raise exception 'review_exists' using errcode = '22023';
    end if;
    v_vendor := v_inspection.vendor_profile_id;
  else
    raise exception 'target_required' using errcode = '22023';
  end if;

  insert into public.reviews (
    booking_id, inspection_booking_id, buyer_user_id, vendor_profile_id, rating, comment
  ) values (
    p_booking_id, p_inspection_booking_id, v_uid, v_vendor, p_rating, v_comment
  )
  returning id into v_id;

  return jsonb_build_object(
    'review_id', v_id,
    'booking_id', p_booking_id,
    'inspection_booking_id', p_inspection_booking_id,
    'rating', p_rating
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.buyer_get_request_base(p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
        'quote_id', b.quote_id,
        'vendor_profile_id', b.vendor_profile_id,
        'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
        'status', b.status::text,
        'total_minor', b.total_minor,
        'currency', b.currency,
        'scheduled_at', b.scheduled_at,
        'started_at', b.started_at,
        'completed_at', b.completed_at,
        'buyer_confirmed_at', b.buyer_confirmed_at,
        'warranty_ends_at', b.warranty_ends_at,
        'slot_label', b.slot_label,
        'has_review', exists (select 1 from public.reviews rv where rv.booking_id = b.id),
        'created_at', b.created_at
      )
      from public.bookings b
      join public.vendor_profiles vp on vp.id = b.vendor_profile_id
      where b.mission_id = m.id
      order by b.created_at desc
      limit 1
    ),
    'inspection_booking', (
      select jsonb_build_object(
        'id', ib.id,
        'quote_id', ib.quote_id,
        'state', ib.state,
        'fee_minor', ib.fee_minor,
        'check_in_code', ib.check_in_code,
        'scheduled_at', ib.scheduled_at,
        'fee_paid_at', ib.fee_paid_at,
        'has_review', exists (select 1 from public.reviews rv where rv.inspection_booking_id = ib.id)
      )
      from public.inspection_bookings ib
      where ib.request_id = r.id
      order by ib.created_at desc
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
$function$;

CREATE OR REPLACE FUNCTION public.claim_buyer_update_deliveries(p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
       -- Every milestone that queued a push, WhatsApp or email notice. The list that stood here held four of them, so
       -- vendors_contacted, payment_due, deal_agreed and booking_confirmed notices were queued and never claimed.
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
      'created_at', m.created_at,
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
$function$;
revoke all on function public.buyer_submit_review(uuid, integer, text, uuid) from public, anon;
grant execute on function public.buyer_submit_review(uuid, integer, text, uuid) to authenticated, service_role;
