-- Migration 135: claim_buyer_update_deliveries also returns created_at.
--
-- The shared push gate skips a push that waited more than 12 hours (reason expired), so the drain needs the age of each row.
-- This is the migration 96 function with one more key in the answer ('created_at'); nothing else changed.
-- Down: supabase/rollbacks/20261211000135_claim_includes_created_at.down.sql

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
$$;
