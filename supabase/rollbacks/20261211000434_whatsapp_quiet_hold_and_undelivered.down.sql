-- Rollback for 20261211000434_whatsapp_quiet_hold_and_undelivered.sql
drop function if exists public.admin_whatsapp_undelivered(integer);

CREATE OR REPLACE FUNCTION public.conversation_notify_relay_pre41(p_conversation_id uuid, p_message_id uuid, p_sender_role text, p_body text, p_filtered boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_kind text;
  v_request_id uuid;
  v_buyer_user uuid;
  v_vendor_user uuid;
  v_vendor_profile uuid;
  v_recipient_user uuid;
  v_title text;
  v_url text;
  v_peer_label text;
  v_notif_id uuid;
  v_wa_identity uuid;
  v_window_open boolean := false;
  v_window_only boolean := false;
  v_wa_ok boolean := false;
  v_wa_reason text := 'not_attempted';
  v_outbox_id uuid;
  v_quiet boolean := false;
  v_prefs jsonb;
  v_qh_start integer;
  v_qh_end integer;
  v_hour integer;
  -- 'photo' or 'voice note' while chat_media_deliver announces one; empty for a text.
  v_media text := nullif(current_setting('askalert.media_notice', true), '');
  v_key text := 'relay:' || case when nullif(current_setting('askalert.media_notice', true), '') is null then '' else 'media:' end || p_message_id::text;
begin
  select c.kind, c.request_id into v_kind, v_request_id
    from public.conversations c
   where c.id = p_conversation_id;
  if not found or v_kind is distinct from 'buyer_vendor' then
    return jsonb_build_object('ok', false, 'reason', 'not_buyer_vendor');
  end if;

  select cp.user_id into v_buyer_user
    from public.conversation_participants cp
   where cp.conversation_id = p_conversation_id and cp.role = 'buyer'
   limit 1;

  select cp.user_id, cp.vendor_profile_id into v_vendor_user, v_vendor_profile
    from public.conversation_participants cp
   where cp.conversation_id = p_conversation_id and cp.role = 'vendor'
   limit 1;

  if p_sender_role = 'vendor' then
    v_recipient_user := v_buyer_user;
    v_title := 'Vendor question';
    v_url := '/app/chat/open/?id=' || p_conversation_id::text;
    v_peer_label := coalesce(
      (
        select nullif(split_part(coalesce(vp.display_name, vp.business_name, ''), ' ', 1), '')
          from public.vendor_profiles vp where vp.id = v_vendor_profile
      ),
      'Vendor'
    );
  else
    v_recipient_user := v_vendor_user;
    v_title := 'Buyer reply';
    v_url := '/vendor/chat/open/?id=' || p_conversation_id::text;
    v_peer_label := coalesce(
      (
        select case
          when nullif(btrim(p.display_name), '') is null then 'Buyer'
          else 'Buyer · ' || left(split_part(p.display_name, ' ', 1), 24)
        end
          from public.profiles p where p.id = v_buyer_user
      ),
      'Buyer'
    );
  end if;

  -- Contact leakage → admin flag (type system; constrained enum).
  if coalesce(p_filtered, false) then
    insert into public.admin_notifications (
      type, severity, title, body, entity_type, entity_id, deep_link, dedupe_key, audience
    ) values (
      'system',
      'warn',
      'Contact details masked',
      left('A relayed chat message hid contact details.', 180),
      'conversation',
      p_conversation_id::text,
      '/admin/whatsapp/',
      'leak:' || p_message_id::text,
      'all'
    )
    on conflict (dedupe_key) do nothing;
  end if;

  if v_recipient_user is not null then
    select np.quiet_hours into v_prefs
      from public.notification_preferences np
     where np.user_id = v_recipient_user::text;
    if v_prefs is not null then
      v_qh_start := coalesce((v_prefs ->> 'startHour')::integer, 21);
      v_qh_end := coalesce((v_prefs ->> 'endHour')::integer, 7);
      v_hour := extract(hour from timezone('Africa/Lagos', timezone('utc', now())))::integer;
      if v_qh_start = v_qh_end then
        v_quiet := false;
      elsif v_qh_start > v_qh_end then
        v_quiet := v_hour >= v_qh_start or v_hour < v_qh_end;
      else
        v_quiet := v_hour >= v_qh_start and v_hour < v_qh_end;
      end if;
    end if;

    insert into public.notifications (user_id, event_type, title, body, url, data)
    values (
      v_recipient_user::text,
      'chat_message',
      v_title,
      left(v_peer_label || ': ' || coalesce(p_body, ''), 180),
      v_url,
      jsonb_build_object(
        'conversation_id', p_conversation_id,
        'message_id', p_message_id,
        'request_id', v_request_id,
        'sender_role', p_sender_role,
        'filtered', coalesce(p_filtered, false)
      )
    )
    returning id into v_notif_id;
  end if;

  -- Resolve recipient WhatsApp identity (buyer request identity or vendor linked phone).
  if p_sender_role = 'vendor' then
    select r.whatsapp_identity_id into v_wa_identity
      from public.requests r where r.id = v_request_id;
    if v_wa_identity is null and v_buyer_user is not null then
      select wi.id into v_wa_identity
        from public.whatsapp_identities wi
       where wi.user_id = v_buyer_user
       order by wi.last_inbound_at desc nulls last
       limit 1;
    end if;
  else
    select vwl.identity_id into v_wa_identity
      from public.vendor_whatsapp_links vwl
     where vwl.vendor_profile_id = v_vendor_profile
       and not coalesce(vwl.alerts_paused, false)
     limit 1;
    if v_wa_identity is null and v_vendor_user is not null then
      select wi.id into v_wa_identity
        from public.whatsapp_identities wi
       where wi.user_id = v_vendor_user
       order by wi.last_inbound_at desc nulls last
       limit 1;
    end if;
  end if;

  if v_wa_identity is not null and not v_quiet then
    select wi.last_inbound_at is not null
       and wi.last_inbound_at > timezone('utc', now()) - interval '23 hours 55 minutes'
       and wi.opted_out_at is null
       and not coalesce(wi.blocked, false)
       and not coalesce(wi.unreachable, false)
      into v_window_open
      from public.whatsapp_identities wi
     where wi.id = v_wa_identity;

    if coalesce(v_window_open, false) then
      begin
        -- Recipient WA send uses service-role metering against recipient when linked.
        v_window_only := p_sender_role = 'vendor' and v_recipient_user is not null
          and not public.buyer_has_whatsapp_chat(v_recipient_user);
        if v_recipient_user is not null and not v_window_only and v_media is null then
          perform public.consume_entitlement_or_raise(
            v_recipient_user,
            case when p_sender_role = 'vendor' then 'buyer' else 'vendor' end,
            'send_whatsapp_service',
            jsonb_build_object('conversation_id', p_conversation_id, 'relay', true),
            'relay_notify_wa:' || p_message_id::text
          );
        end if;

        insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)
        values (
          v_wa_identity,
          v_key,
          jsonb_build_object(
            'channel', 'whatsapp',
            'kind', 'text',
            'body', left(
              case
                when v_media is not null then
                  v_peer_label || ' sent a ' || v_media || '. Open the chat to ' || case v_media when 'photo' then 'view' else 'hear' end
                  || ' it.' || E'\n\nOpen chat: ' || v_url
                when p_sender_role = 'vendor' then
                  'Question from ' || v_peer_label || ':' || E'\n' || coalesce(p_body, '')
                  || E'\n\nReply here or open the app: ' || v_url
                else
                  'Reply from ' || v_peer_label || ':' || E'\n' || coalesce(p_body, '')
                  || E'\n\nOpen chat: ' || v_url
              end,
              900
            ),
            'conversationId', p_conversation_id,
            'messageId', p_message_id,
            'requestId', v_request_id
          ) || case when v_window_only then '{"serviceWindowOnly": true}'::jsonb else '{}'::jsonb end,
          'queued'
        )
        on conflict (idempotency_key) do nothing
        returning id into v_outbox_id;

        v_wa_ok := v_outbox_id is not null
          or exists (select 1 from public.whatsapp_outbox o where o.idempotency_key = v_key);
        v_wa_reason := case when v_wa_ok then 'queued' else 'duplicate_or_failed' end;
      exception when others then
        v_wa_ok := false;
        v_wa_reason := left(SQLERRM, 120);
      end;
    else
      v_wa_reason := 'window_closed_or_unavailable';
      if v_media is not null and public.chat_media_template(v_wa_identity, v_key, v_media, v_peer_label, v_url, p_conversation_id) then
        v_wa_ok := true;
        v_wa_reason := 'template';
      end if;
    end if;
  elsif v_quiet then
    v_wa_reason := 'quiet_hours';
  else
    v_wa_reason := 'no_whatsapp_identity';
  end if;

  -- Push is not queued here: the chat_message notice above goes through push_event_allowlist and the shared gate.

  return jsonb_build_object(
    'ok', true,
    'notification_id', v_notif_id,
    'whatsapp', jsonb_build_object('ok', v_wa_ok, 'reason', v_wa_reason, 'outbox_id', v_outbox_id),
    'quiet_hours', v_quiet
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.claim_whatsapp_outbox(p_limit integer DEFAULT 10, p_lease_seconds integer DEFAULT 60, p_worker_id text DEFAULT 'worker'::text)
 RETURNS TABLE(id uuid, identity_id uuid, thread_id uuid, message_id uuid, idempotency_key text, payload jsonb, status text, phone_e164 text, opted_out_at timestamp with time zone, blocked boolean, unreachable boolean, last_inbound_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return query
  with candidates as (
    select o.id
    from public.whatsapp_outbox o
    where o.status in ('queued', 'sending')
      and (o.lease_expires_at is null or o.lease_expires_at < timezone('utc', now()))
      and (o.not_before is null or o.not_before <= timezone('utc', now()))
    order by o.created_at asc
    for update skip locked
    limit greatest(p_limit, 1)
  ),
  claimed as (
    update public.whatsapp_outbox o
    set
      status = 'sending',
      lease_owner = p_worker_id,
      lease_expires_at = timezone('utc', now()) + make_interval(secs => greatest(p_lease_seconds, 5)),
      attempt_count = o.attempt_count + 1,
      updated_at = timezone('utc', now())
    from candidates c
    where o.id = c.id
    returning o.*
  )
  select
    c.id,
    c.identity_id,
    c.thread_id,
    c.message_id,
    c.idempotency_key,
    c.payload,
    c.status,
    i.phone_e164,
    i.opted_out_at,
    i.blocked,
    i.unreachable,
    i.last_inbound_at
  from claimed c
  join public.whatsapp_identities i on i.id = c.identity_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.health_rows()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s public.health_settings;
  v_now timestamptz := timezone('utc', now());
  v_day timestamptz := timezone('utc', now()) - interval '24 hours';
  v_stuck timestamptz;
  v_rows jsonb := '[]'::jsonb;
  v_queue text;
  v_pending jsonb := '[]'::jsonb;
  v_dead jsonb;
  v_beat timestamptz;
  n_stuck bigint := 0;
  n_dead bigint;
  n_a bigint;
  n_b bigint;
  n_c bigint;
  n_refunds bigint;
  v_good timestamptz;
  v_cron jsonb := '[]'::jsonb;
  v_mode text;
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role'
     and not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into s from public.health_settings where id = 'default';
  v_stuck := v_now - make_interval(mins => s.stuck_job_minutes);

  -- Background jobs.
  v_queue := case when to_regclass('pgmq.q_askalert_jobs') is not null then 'select message, enqueued_at from pgmq.q_askalert_jobs'
                  when to_regclass('pgmq.q') is not null then $q$select message, enqueued_at from pgmq.q where queue_name = 'askalert_jobs'$q$ end;
  if v_queue is not null then
    execute format($q$select coalesce(jsonb_agg(jsonb_build_object('name', t, 'waiting', n, 'stuck', k) order by t), '[]'::jsonb), coalesce(sum(k), 0)
        from (select coalesce(message->>'type', 'unknown') as t, count(*) as n, count(*) filter (where enqueued_at < %L) as k
                from (%s) j group by 1) g$q$, v_stuck, v_queue) into v_pending, n_stuck;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('name', t, 'failed', n) order by t), '[]'::jsonb), coalesce(sum(n), 0) into v_dead, n_dead
    from (select coalesce(payload->>'type', 'unknown') as t, count(*) as n from public.job_dead_letters
           where created_at > v_day group by 1) d;
  select last_ok_at into v_beat from public.ops_heartbeats where name = 'process-jobs';
  v_rows := v_rows || public.health_row('jobs', 'Background jobs',
    n_stuck::integer + (v_beat is not null and v_beat < v_stuck)::integer,
    n_dead::integer + (v_beat is null)::integer, v_beat,
    case when v_beat is null then 'The job worker has not reported yet. ' when v_beat < v_stuck then 'The job worker has stopped. ' else '' end
      || n_stuck || ' stuck, ' || n_dead || ' gave up in 24 hours', v_pending || v_dead);

  -- Scheduled jobs.
  n_a := 0; n_b := 0; v_good := null;
  if to_regclass('cron.job') is not null and to_regclass('cron.job_run_details') is not null then
    execute $q$
      with j as (
        select j.jobname,
               case when j.schedule ~ '^\* \* \* \* \*$' then 1
                    when j.schedule ~ '^\*/\d+ ' then substring(j.schedule from '^\*/(\d+)')::integer
                    when j.schedule ~ '^\d+ \* ' then 60 else 1440 end as every_min,
               (select max(d.end_time) from cron.job_run_details d where d.jobid = j.jobid and d.status = 'succeeded') as ok_at,
               (select d.status from cron.job_run_details d where d.jobid = j.jobid and d.status in ('succeeded', 'failed')
                 order by d.start_time desc limit 1) as last_status
          from cron.job j where j.jobname is not null)
      select coalesce(jsonb_agg(jsonb_build_object('name', jobname, 'last_good_at', ok_at,
                 'bad', coalesce(last_status = 'failed', false) or coalesce(ok_at < $1 - make_interval(mins => every_min * 3 + 5), false)) order by jobname), '[]'::jsonb),
             count(*) filter (where last_status = 'failed' or ok_at < $1 - make_interval(mins => every_min * 3 + 5)),
             count(*) filter (where ok_at is null and coalesce(last_status, '') <> 'failed'),
             min(ok_at)
        from j$q$ into v_cron, n_a, n_b, v_good using v_now;
    v_rows := v_rows || public.health_row('schedules', 'Scheduled jobs', n_a::integer, n_b::integer, v_good,
      n_a || ' failing or late, ' || n_b || ' not run yet', v_cron);
  else
    v_rows := v_rows || public.health_row('schedules', 'Scheduled jobs', 0, 1, null, 'The scheduler keeps no run history here');
  end if;

  -- Push, email, WhatsApp.
  select count(*) filter (where status = 'failed'), count(*) filter (where status in ('sent', 'failed')),
         max(updated_at) filter (where status = 'sent')
    into n_a, n_b, v_good
    from (select status, updated_at from public.push_event_deliveries where updated_at > v_day
          union all select status, updated_at from public.buyer_update_deliveries where channel = 'push' and updated_at > v_day) x;
  select count(*) into n_c from public.push_event_deliveries where status = 'queued' and coalesce(not_before, created_at) < v_stuck;
  v_rows := v_rows || public.health_sends('push', 'Push messages', n_a, n_b, n_c, v_good);

  select count(*) filter (where status = 'failed'), count(*) filter (where status in ('sent', 'failed')), max(at) filter (where status = 'sent')
    into n_a, n_b, v_good
    from (select status, coalesce(finished_at, created_at) as at from public.vendor_status_emails where coalesce(finished_at, created_at) > v_day
          union all select status, updated_at from public.buyer_update_deliveries where channel = 'email' and updated_at > v_day) x;
  select count(*) into n_c from public.vendor_status_emails where status = 'pending' and coalesce(not_before, created_at) < v_stuck;
  v_rows := v_rows || public.health_sends('email', 'Email', n_a, n_b, n_c, v_good);

  select count(*) filter (where status = 'failed'), count(*) filter (where status in ('sent', 'failed')), max(updated_at) filter (where status = 'sent')
    into n_a, n_b, v_good from public.whatsapp_outbox where updated_at > v_day;
  select count(*) into n_c from public.whatsapp_outbox where status in ('queued', 'sending') and coalesce(not_before, created_at) < v_stuck;
  v_rows := v_rows || public.health_sends('whatsapp', 'WhatsApp', n_a, n_b, n_c, v_good,
    (select coalesce(jsonb_agg(jsonb_build_object('name', 'templates ' || status, 'count', n) order by status), '[]'::jsonb)
       from (select status, count(*) as n from public.whatsapp_templates group by status) t));

  -- Payments.
  select max(received_at) into v_good from public.webhook_events where source = 'flutterwave';
  select count(*) into n_a from public.payments p
   where p.provider = 'flutterwave' and p.paid_at > coalesce(v_good, '-infinity') and p.paid_at > v_day
     and p.paid_at < v_now - make_interval(mins => s.webhook_grace_minutes);
  select count(*) into n_b from public.payments p
   where p.status not in ('paid', 'refunded', 'partially_refunded', 'fee_shortfall')
     and (exists (select 1 from public.ops_payment_mismatches m where m.payment_id = p.id)
          or exists (select 1 from public.webhook_events w
                      where w.source = 'flutterwave' and w.received_at < v_now - interval '10 minutes'
                        and w.received_at > v_now - interval '14 days'
                        and w.payload->>'event' = 'charge.completed' and lower(w.payload->'data'->>'status') = 'successful'
                        and (w.payload->'data'->>'tx_ref' = p.tx_ref
                             or exists (select 1 from public.payment_attempts a where a.payment_id = p.id and a.tx_ref = w.payload->'data'->>'tx_ref'))));
  select count(*) into n_c from public.payments p
   where p.status in ('pending', 'pending_payment', 'processing')
     and p.created_at < v_now - make_interval(mins => s.pending_payment_minutes)
     and exists (select 1 from public.payment_attempts a where a.payment_id = p.id);
  select count(*) into n_refunds from public.refunds where status = 'processing' and updated_at < v_day;
  v_rows := v_rows || public.health_row('webhooks', 'Payment provider messages', n_a::integer, 0, v_good,
    case when n_a > 0 then n_a || ' payments were taken and the provider has sent nothing since' else 'Arriving' end);
  v_rows := v_rows || public.health_row('payments', 'Payments', (n_b + n_refunds)::integer, n_c::integer,
    (select max(paid_at) from public.payments),
    n_b || ' paid at the provider but not here, ' || n_c || ' waiting longer than ' || s.pending_payment_minutes || ' minutes'
      || case when n_refunds > 0 then ', ' || n_refunds || ' refunds stuck for over a day' else '' end);

  -- Payouts.
  select count(*) into n_a from public.payouts o
   where o.status = 'processing' and o.carried_by is null and not public.payout_is_split(o.id)
     and o.released_at < v_now - make_interval(days => s.payout_unpaid_days);
  select count(*) into n_b from public.payouts o
   where o.status = 'pending' and o.eligible_at < v_now - make_interval(days => s.payout_settlement_days)
     and public.payout_awaits_settlement(o.payment_id);
  v_rows := v_rows || public.health_row('payouts', 'Payouts', (n_a + n_b)::integer, 0,
    (select max(paid_at) from public.payouts where status = 'paid'),
    n_a || ' released and not paid for over ' || s.payout_unpaid_days || ' days, ' || n_b || ' waiting for settlement over '
      || s.payout_settlement_days || ' days');

  -- Moderator.
  v_mode := coalesce(public.moderator_configured_mode(), 'off');
  select count(*) filter (where category = 'error'), max(created_at) filter (where category <> 'error')
    into n_a, v_good from public.moderation_verdicts where created_at > v_day;
  v_rows := v_rows || public.health_row('moderator', 'Message checker',
    case when n_a >= s.failure_red_count then n_a::integer else 0 end,
    case when n_a < s.failure_red_count then n_a::integer else 0 end, v_good,
    'Mode ' || case v_mode when 'off' then 'Off' when 'shadow' then 'Test' else 'On' end || '; ' || n_a || ' errors in 24 hours');

  -- Sign-in and sign-up email.
  select coalesce(sum(failed), 0), coalesce(sum(sent + failed), 0), max(hour) filter (where sent > 0)
    into n_a, n_b, v_good from public.ops_auth_email_hours where hour > v_day - interval '1 hour';
  v_rows := v_rows || public.health_sends('auth_email', 'Sign-in email', n_a, n_b, 0, v_good);

  return v_rows;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_loop_health()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_dead int;
  v_outbox_fail int := 0;
  v_outbox_sending int := 0;
  v_webhook_age_sec int;
  v_watchdog jsonb;
  v_payments_pending int;
  v_unpaid int;
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select count(*)::int into v_dead from public.job_dead_letters
   where created_at > timezone('utc', now()) - interval '24 hours';

  select count(*)::int into v_outbox_fail
    from public.whatsapp_outbox
   where status = 'failed'
     and updated_at > timezone('utc', now()) - interval '24 hours';
  select count(*)::int into v_outbox_sending
    from public.whatsapp_outbox
   where status = 'sending';

  select greatest(0, extract(epoch from (timezone('utc', now()) - max(received_at)))::int)
    into v_webhook_age_sec
    from public.webhook_events;

  select count(*)::int into v_payments_pending
    from public.payments where status = 'pending';
  select count(*)::int into v_unpaid
    from public.bookings where status = 'awaiting_payment';

  select summary into v_watchdog
    from public.watchdog_runs
   order by started_at desc
   limit 1;

  return jsonb_build_object(
    'ok', true,
    'checked_at', timezone('utc', now()),
    'dead_letters_24h', v_dead,
    'outbox_failed_24h', v_outbox_fail,
    'outbox_sending', v_outbox_sending,
    'webhook_age_seconds', v_webhook_age_sec,
    'payments_pending', v_payments_pending,
    'bookings_unpaid', v_unpaid,
    'last_watchdog', v_watchdog,
    'providers', jsonb_build_object(
      'flutterwave', 'configured_via_env',
      'whatsapp_graph', 'configured_via_env',
      'byt_id', 'sandbox_or_env',
      'speech_to_text', 'configured_via_env'
    ),
    'runbooks', jsonb_build_array(
      jsonb_build_object('title', 'WhatsApp desk', 'href', '/whatsapp/'),
      jsonb_build_object('title', 'Payments', 'href', '/payments/'),
      jsonb_build_object('title', 'Requests', 'href', '/requests/')
    )
  );
end;
$function$;
drop function if exists public.whatsapp_quiet_end(integer, timestamptz);
delete from public.price_settings where key = 'whatsapp_held_max_hours';

CREATE OR REPLACE FUNCTION public.whatsapp_relay_inbound(p_identity_id uuid, p_body text, p_context_wamid text DEFAULT NULL::text, p_conversation_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid;
  v_is_vendor boolean;
  v_conv uuid := p_conversation_id;
  v_source text := 'reply_tap';
  v_lead public.vendor_leads;
  v_ptr public.whatsapp_active_chat;
  v_opts jsonb;
  v_role text;
  v_sent jsonb;
  v_status text;
  v_delivery text;
  v_msg uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  select wi.user_id into v_user from public.whatsapp_identities wi where wi.id = p_identity_id;
  v_is_vendor := exists (select 1 from public.vendor_whatsapp_links l where l.identity_id = p_identity_id)
              or exists (select 1 from public.vendor_profiles vp where v_user is not null and vp.user_id = v_user);

  -- An explicit target always wins: the message they swiped to reply to.
  if v_conv is null and p_context_wamid is not null then
    select (o.payload->>'conversationId')::uuid into v_conv
      from public.whatsapp_outbox o
     where o.identity_id = p_identity_id and o.provider_wamid = p_context_wamid and o.idempotency_key like 'relay:%';
    if v_conv is not null then
      v_source := 'swipe';
    else
      -- Or a new-lead alert: that lead's chat, or a request for the caller to open one.
      select l.* into v_lead
        from public.whatsapp_outbox o
        join public.vendor_leads l on o.idempotency_key = 'vendor-lead:' || l.id::text
       where o.identity_id = p_identity_id and o.provider_wamid = p_context_wamid;
      if found then
        select c.id into v_conv
          from public.conversations c
          join public.conversation_participants cp
            on cp.conversation_id = c.id and cp.role = 'vendor' and cp.vendor_profile_id = v_lead.vendor_profile_id
         where c.request_id = v_lead.request_id and c.kind = 'buyer_vendor'
         limit 1;
        if v_conv is null then
          return jsonb_build_object('status', 'lead', 'role', 'vendor', 'is_vendor', true, 'lead_id', v_lead.id);
        end if;
        v_source := 'swipe';
      end if;
    end if;
  end if;

  -- A chat message between a buyer and a vendor is human to human: a thread a team member holds does not stop it.

  -- No explicit target. A buyer with more than one open vendor chat is always asked which one, never guessed.
  -- A chat is open on this phone while a message of it reached the phone, or it was chosen, in the last 72 hours.
  if v_conv is null then
    select coalesce(jsonb_agg(jsonb_build_object(
             'conversation_id', d.cid, 'role', public.whatsapp_chat_role(p_identity_id, d.cid),
             'title', public.whatsapp_chat_title(d.cid, public.whatsapp_chat_role(p_identity_id, d.cid))) order by d.at desc), '[]'::jsonb)
      into v_opts
      from (
        select x.cid, max(x.at) as at
          from (
            select (o.payload->>'conversationId')::uuid as cid, o.created_at as at
              from public.whatsapp_outbox o
             where o.identity_id = p_identity_id and o.idempotency_key like 'relay:%'
               and o.payload->>'conversationId' is not null
               and o.status not in ('failed', 'skipped')
               and o.created_at > timezone('utc', now()) - interval '72 hours'
            union all
            select a.conversation_id, a.counterpart_at
              from public.whatsapp_active_chat a
             where a.identity_id = p_identity_id
               and a.counterpart_at > timezone('utc', now()) - interval '72 hours'
          ) x
         group by x.cid
      ) d
     where public.whatsapp_chat_role(p_identity_id, d.cid) is not null;

    if exists (select 1 from jsonb_array_elements(v_opts) e where e->>'role' = 'buyer') then
      if jsonb_array_length(v_opts) > 1 then
        return jsonb_build_object('status', 'ask', 'is_vendor', v_is_vendor,
          'options', (select jsonb_agg(e - 'role') from (select e from jsonb_array_elements(v_opts) e limit 10) y));
      end if;
      v_conv := (v_opts->0->>'conversation_id')::uuid;
    end if;
  end if;

  -- A vendor's side keeps the active chat, and is asked only when two buyers wrote within 30 minutes.
  if v_conv is null then
    select * into v_ptr from public.whatsapp_active_chat a where a.identity_id = p_identity_id;
    if found and v_ptr.counterpart_at > timezone('utc', now()) - interval '72 hours'
       and public.whatsapp_chat_role(p_identity_id, v_ptr.conversation_id) is not null then
      v_conv := v_ptr.conversation_id;
      if v_ptr.source = 'delivered' then
        select coalesce(jsonb_agg(e - 'role'), '[]'::jsonb)
          into v_opts
          from jsonb_array_elements(v_opts) e
         where exists (
           select 1 from public.whatsapp_outbox o
            where o.identity_id = p_identity_id and o.idempotency_key like 'relay:%'
              and o.payload->>'conversationId' = e->>'conversation_id'
              and abs(extract(epoch from (o.created_at - v_ptr.counterpart_at))) <= 1800);
        if jsonb_array_length(v_opts) > 1 then
          return jsonb_build_object('status', 'ask', 'is_vendor', v_is_vendor,
            'options', (select jsonb_agg(e) from (select e from jsonb_array_elements(v_opts) e limit 10) y));
        end if;
      end if;
    end if;
  end if;

  if v_conv is null then
    return jsonb_build_object('status', 'none', 'is_vendor', v_is_vendor);
  end if;

  v_role := public.whatsapp_chat_role(p_identity_id, v_conv);
  if v_role is null then
    return jsonb_build_object('status', 'closed');
  end if;

  if coalesce(current_setting('askalert.route_only', true), '') = 'on' then
    return jsonb_build_object('status', 'target', 'role', v_role, 'is_vendor', v_is_vendor, 'conversation_id', v_conv);
  end if;
  -- A reply typed on WhatsApp is inside the sender's open 24-hour window and is not metered for a vendor (Vendor Free
  -- included), on the sending leg or the delivery leg. A plan can still refuse a buyer; the processor says so plainly.
  perform set_config('askalert.wa_reply_unmetered', 'on', true);
  begin
    v_sent := public.conversation_send(v_conv, p_body, 'whatsapp', v_role);
  exception when others then
    return jsonb_build_object('status', 'failed', 'role', v_role, 'conversation_id', v_conv, 'error', case
      when sqlerrm like '%plan_limit_reached%' then 'plan_limit_reached'
      when sqlerrm like '%rate_limited%' then 'rate_limited'
      else 'send_failed' end);
  end;
  if coalesce((v_sent->>'ok')::boolean, true) is not true then
    return jsonb_build_object('status', case when v_sent->>'error' = 'moderator_blocked' then 'refused' else 'failed' end,
      'role', v_role, 'conversation_id', v_conv, 'error', v_sent->>'error');
  end if;

  -- An explicit choice becomes the active chat.
  if p_conversation_id is not null or v_source = 'swipe' then
    perform public.whatsapp_set_active_chat(p_identity_id, v_conv, case when p_conversation_id is not null then 'pick' else 'swipe' end);
  end if;

  -- How it was delivered: on the counterpart's WhatsApp, in the app only (no open window), or still being checked.
  v_msg := nullif(v_sent->>'message_id', '')::uuid;
  select m.status into v_status from public.messages m where m.id = v_msg;
  v_delivery := case
    when v_status in ('under_review') then 'review'
    when coalesce((v_sent->'notify'->'whatsapp'->>'ok')::boolean, false) then 'whatsapp'
    else 'app' end;
  return jsonb_build_object('status', 'sent', 'role', v_role, 'conversation_id', v_conv, 'message_id', v_msg, 'delivery', v_delivery,
    'title', public.whatsapp_chat_title(v_conv, v_role),
    'filtered', coalesce((v_sent->>'filtered')::boolean, false));
end;
$function$;
