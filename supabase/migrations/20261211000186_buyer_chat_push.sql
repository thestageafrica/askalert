-- =============================================================================
-- Buyer push for a vendor's chat message, through the one shared gate. The words are fixed in
-- _shared/push-events.ts. The chat_relay_push rows in channel_outbox had no consumer and are no longer written.
-- WhatsApp relay, including its hold in the recipient's quiet hours, is unchanged.
-- Down: supabase/rollbacks/20261211000186_buyer_chat_push.down.sql
-- =============================================================================

insert into public.push_event_allowlist (event_type, mode, key, throttle_minutes) values
  ('chat_message', 'buyer', 'buyer_vendor_message', 5)
on conflict (event_type, mode) do update set key = excluded.key, throttle_minutes = excluded.throttle_minutes;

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
        if v_recipient_user is not null and not v_window_only then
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
          'relay:' || p_message_id::text,
          jsonb_build_object(
            'channel', 'whatsapp',
            'kind', 'text',
            'body', left(
              case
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
          or exists (select 1 from public.whatsapp_outbox o where o.idempotency_key = 'relay:' || p_message_id::text);
        v_wa_reason := case when v_wa_ok then 'queued' else 'duplicate_or_failed' end;
      exception when others then
        v_wa_ok := false;
        v_wa_reason := left(SQLERRM, 120);
      end;
    else
      v_wa_reason := 'window_closed_or_unavailable';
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
