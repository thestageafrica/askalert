-- Buyer notices were queued and never sent, and two scheduled job types died as unknown_job_type.
--   * claim_buyer_update_deliveries only claimed four milestones, while buyer_fanout_milestone queues push, WhatsApp and
--     email notices for more of them. Those rows stayed queued for ever. It now claims every queued notice.
--   * ops_raise_job_alert: an immediate admin alert for a queue or drain failure (queue name and error code only).
--   * ops_requeue_buyer_deliveries and ops_requeue_unknown_type_dead_letters: counts-only, dry run by default.
-- Down: supabase/rollbacks/20261211000096_notification_delivery_repair.down.sql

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

create or replace function public.ops_raise_job_alert(p_queue text, p_code text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_queue text := left(regexp_replace(coalesce(p_queue, ''), '[^a-z0-9_]', '', 'gi'), 60);
  v_code text := left(regexp_replace(coalesce(p_code, ''), '[^a-z0-9_]', '', 'gi'), 80);
  v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  if v_queue = '' or v_code = '' then
    return false;
  end if;
  -- One alert per queue and code per hour: the first failure is shown at once, a repeat does not flood.
  insert into public.admin_notifications (type, severity, title, body, entity_type, entity_id, deep_link, dedupe_key, audience)
  values (
    'system', 'critical', 'Background job problem',
    'Queue ' || v_queue || ' reported ' || v_code || '.',
    'queue', v_queue, '/admin/',
    'job-alert:' || v_queue || ':' || v_code || ':' || to_char(timezone('utc', now()), 'YYYYMMDDHH24'),
    'all'
  )
  on conflict (dedupe_key) do nothing
  returning id into v_id;
  return v_id is not null;
end;
$$;
revoke all on function public.ops_raise_job_alert(text, text) from public, anon, authenticated;
grant execute on function public.ops_raise_job_alert(text, text) to service_role;

-- Put stuck buyer notices back in the queue. Only rows from the last 7 days that are still queued, or failed with
-- drain_error. A notice older than 24 hours is never sent to a buyer whose WhatsApp window is closed: it is marked
-- skipped with reason expired. A failed row that would collide with a queued one for the same request, milestone and
-- channel is skipped as dedupe_queued. The WhatsApp outbox keys are per delivery row, so nothing is sent twice.
-- Returns counts only. p_dry_run defaults to true.
create or replace function public.ops_requeue_buyer_deliveries(p_dry_run boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expired integer;
  v_deduped integer;
  v_requeued integer;
  v_considered integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied';
  end if;

  create temporary table if not exists _requeue_plan (id uuid primary key, action text not null) on commit drop;
  truncate _requeue_plan;

  insert into _requeue_plan (id, action)
  select c.id,
         case
           when c.created_at < timezone('utc', now()) - interval '24 hours' and not c.window_open then 'expired'
           when c.status = 'failed' and (c.has_queued or c.rn > 1) then 'deduped'
           else 'requeue'
         end
    from (
      select d.id, d.status, d.created_at,
             coalesce(w.open, false) as window_open,
             exists (
               select 1 from public.buyer_update_deliveries q
                where q.request_id = d.request_id and q.milestone = d.milestone and q.channel = d.channel and q.status = 'queued' and q.id <> d.id
             ) as has_queued,
             row_number() over (partition by d.request_id, d.milestone, d.channel, d.status order by d.created_at desc, d.id) as rn
        from public.buyer_update_deliveries d
        join public.requests r on r.id = d.request_id
        left join lateral (
          select wi.last_inbound_at is not null
                 and wi.last_inbound_at > timezone('utc', now()) - interval '23 hours 55 minutes'
                 and wi.opted_out_at is null as open
            from public.whatsapp_identities wi
           where wi.user_id = d.buyer_user_id or wi.id = r.whatsapp_identity_id
           order by case when wi.user_id = d.buyer_user_id then 0 else 1 end, wi.last_inbound_at desc nulls last
           limit 1
        ) w on true
       where d.channel in ('push', 'whatsapp', 'email')
         and d.created_at > timezone('utc', now()) - interval '7 days'
         and (d.status = 'queued' or (d.status = 'failed' and d.reason = 'drain_error'))
    ) c;

  select count(*) into v_considered from _requeue_plan;
  select count(*) into v_expired from _requeue_plan where action = 'expired';
  select count(*) into v_deduped from _requeue_plan where action = 'deduped';
  select count(*) into v_requeued from _requeue_plan where action = 'requeue';

  if not coalesce(p_dry_run, true) then
    update public.buyer_update_deliveries d
       set status = 'skipped', reason = 'expired', claimed_at = null, updated_at = timezone('utc', now())
      from _requeue_plan p where p.id = d.id and p.action = 'expired';
    update public.buyer_update_deliveries d
       set status = 'skipped', reason = 'dedupe_queued', claimed_at = null, updated_at = timezone('utc', now())
      from _requeue_plan p where p.id = d.id and p.action = 'deduped';
    update public.buyer_update_deliveries d
       set status = 'queued', claimed_at = null,
           reason = case when d.status = 'failed' then 'requeued' else d.reason end,
           updated_at = timezone('utc', now())
      from _requeue_plan p where p.id = d.id and p.action = 'requeue';
  end if;

  return jsonb_build_object('dry_run', coalesce(p_dry_run, true), 'considered', v_considered,
                            'requeued', v_requeued, 'expired', v_expired, 'deduped', v_deduped);
end;
$$;
revoke all on function public.ops_requeue_buyer_deliveries(boolean) from public, anon, authenticated;
grant execute on function public.ops_requeue_buyer_deliveries(boolean) to service_role, authenticated;

-- Replay askalert_jobs dead letters that died as unknown_job_type, for the listed job types only. Each replay goes through
-- service_replay_dead_letter_job, which enqueues the payload again and deletes the dead letter, so a second call finds
-- nothing to do. Run it after the process-jobs that handles the type is deployed. Returns counts per type only.
create or replace function public.ops_requeue_unknown_type_dead_letters(
  p_types text[] default array['request_nudge', 'request_escalate'],
  p_dry_run boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
  v_counts jsonb := '{}'::jsonb;
  v_total integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied';
  end if;
  for v_row in
    select d.id, d.payload->>'type' as job_type
      from public.job_dead_letters d
     where d.queue_name = 'askalert_jobs'
       and d.error_code = 'unknown_job_type'
       and d.payload->>'type' = any (coalesce(p_types, '{}'::text[]))
     order by d.created_at
  loop
    if not coalesce(p_dry_run, true) then
      perform public.service_replay_dead_letter_job(v_row.id);
    end if;
    v_total := v_total + 1;
    v_counts := jsonb_set(v_counts, array[v_row.job_type], to_jsonb(coalesce((v_counts->>v_row.job_type)::integer, 0) + 1));
  end loop;
  return jsonb_build_object('dry_run', coalesce(p_dry_run, true), 'total', v_total, 'by_type', v_counts);
end;
$$;
revoke all on function public.ops_requeue_unknown_type_dead_letters(text[], boolean) from public, anon, authenticated;
grant execute on function public.ops_requeue_unknown_type_dead_letters(text[], boolean) to service_role, authenticated;
