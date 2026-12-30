-- 1. The pull-up sends its own message with a one-time code, so it can never be taken for a chat message.
-- 2. A message typed on WhatsApp for another person's WhatsApp waits a few seconds, so its Cancel button can work.
-- Nothing in the app waits, and system notices never wait. A worker that does not know this keeps sending as before.
-- Down: supabase/rollbacks/20261211000521_window_code_and_relay_undo.down.sql

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label, app_reads) values
  ('relay_undo_seconds', 10, 0, 30, 'chat', 'seconds', 'Time to cancel a WhatsApp message before it goes (0: none)', false)
on conflict (key) do nothing;

-- ── 1. The code ──────────────────────────────────────────────────────────────

-- One row for each person and side: a new code takes the place of the old one, so the table does not grow.
create table public.whatsapp_window_codes (
  user_id uuid not null references auth.users (id) on delete cascade,
  side text not null check (side in ('buyer', 'vendor')),
  code text not null check (code ~ '^[2-9A-HJKMNP-Z]{5}$'),
  expires_at timestamptz not null,
  used_wamid text,
  used_at timestamptz,
  primary key (user_id, side)
);
alter table public.whatsapp_window_codes enable row level security;
create policy whatsapp_window_codes_service on public.whatsapp_window_codes for all to service_role using (true) with check (true);
revoke all on public.whatsapp_window_codes from public, anon, authenticated;
grant all on public.whatsapp_window_codes to service_role;

alter table public.whatsapp_window_taps drop constraint whatsapp_window_taps_action_check;
alter table public.whatsapp_window_taps add constraint whatsapp_window_taps_action_check check (action in ('dismissed', 'opened', 'confirmed'));

-- The caller's code for one side of the app. The same one comes back while it has more than five minutes left.
create function public.whatsapp_window_code(p_side text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_row public.whatsapp_window_codes;
  v_abc constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  v_bytes bytea;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_side is null or p_side not in ('buyer', 'vendor') then raise exception 'invalid_mode' using errcode = '22023'; end if;
  if not public.feature_on('window_prompt_enabled') then return null; end if;
  select * into v_row from public.whatsapp_window_codes c where c.user_id = v_uid and c.side = p_side for update;
  if not found or v_row.used_at is not null or v_row.expires_at < now() + interval '5 minutes' then
    v_bytes := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    insert into public.whatsapp_window_codes as c (user_id, side, code, expires_at)
    -- The first six bytes of a random UUID are all random.
    select v_uid, p_side, string_agg(substr(v_abc, 1 + get_byte(v_bytes, g) % length(v_abc), 1), '' order by g), now() + interval '30 minutes'
      from generate_series(0, 4) g
    on conflict (user_id, side) do update set code = excluded.code, expires_at = excluded.expires_at, used_at = null, used_wamid = null
    returning * into v_row;
  end if;
  return jsonb_build_object('code', v_row.code, 'expires_at', v_row.expires_at, 'server_now', now());
end;
$$;
revoke all on function public.whatsapp_window_code(text) from public, anon;
grant execute on function public.whatsapp_window_code(text) to authenticated;

-- A code that came in on WhatsApp. 'opened' with the answer to send; 'expired' for a used, old, wrong or other person's code: the sender
-- never learns which; 'again' for the same message delivered twice.
create function public.whatsapp_window_code_use(p_identity_id uuid, p_code text, p_wamid text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  i public.whatsapp_identities;
  c public.whatsapp_window_codes;
  v_user uuid;
  v_body text;
  v_line text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'not_authorised' using errcode = '42501'; end if;
  select * into i from public.whatsapp_identities where id = p_identity_id;
  -- The number has to be the verified number of the person who asked for the code.
  select v.user_id into v_user from public.verified_phones v where v.phone_e164 = i.phone_e164 and v.released_at is null and v.user_id = i.user_id;
  if v_user is null then return jsonb_build_object('outcome', 'expired'); end if;
  select * into c from public.whatsapp_window_codes x where x.user_id = v_user and x.code = upper(p_code) for update;
  if not found then return jsonb_build_object('outcome', 'expired'); end if;
  if c.used_wamid = p_wamid then return jsonb_build_object('outcome', 'again'); end if;
  if c.used_at is not null or c.expires_at <= now()
     -- A vendor's code needs an approved vendor whose alerts go to this number.
     or c.side = 'vendor' and not exists (select 1 from public.vendor_profiles v join public.vendor_whatsapp_links l on l.vendor_profile_id = v.id
                                           where v.user_id = v_user and v.status::text = 'approved' and l.identity_id = i.id) then
    return jsonb_build_object('outcome', 'expired');
  end if;
  update public.whatsapp_window_codes set used_at = now(), used_wamid = p_wamid where user_id = c.user_id and side = c.side;
  -- Dated as the message, so it never counts as a "Not now" for the next pull-up.
  insert into public.whatsapp_window_taps (user_id, side, action, created_at) values (v_user, c.side, 'confirmed', least(now(), coalesce(i.last_inbound_at, now())));

  if c.side = 'buyer' then
    select 'Your open request: ' || t.title || coalesce(' (' || t.ref || ')', '') || '.' into v_line from (
      select left(coalesce(nullif(btrim(r.need_payload->>'title'), ''), initcap(replace(nullif(r.category_slug, ''), '-', ' ')), 'your request'), 60) as title, r.request_ref as ref
        from public.requests r
       where r.buyer_user_id = v_user and r.status::text not in ('cancelled', 'closed', 'expired', 'draft')
         and r.lifecycle::text not in ('DRAFT', 'COMPLETED', 'CLOSED', 'EXPIRED', 'CANCELLED')
       order by r.created_at desc limit 1) t;
  else
    select 'Your open lead: ' || left(public.vendor_safe_text(coalesce(nullif(btrim(r.need_payload->>'title'), ''), initcap(replace(nullif(r.category_slug, ''), '-', ' ')), 'a request')), 60) || '.' into v_line
      from public.vendor_leads l join public.vendor_profiles v on v.id = l.vendor_profile_id and v.user_id = v_user join public.requests r on r.id = l.request_id
     where l.status::text in ('pending_send', 'sent', 'viewed', 'questioned') and r.status::text not in ('cancelled', 'closed', 'expired')
     order by l.created_at desc limit 1;
  end if;
  v_body := coalesce((select nullif(btrim(s.value->>'window_set_body'), '') from public.app_settings s where s.key = 'whatsapp.first_contact_texts'),
    'You''re all set ✓ AskAlert can message you here for the next 24 hours.');
  return jsonb_build_object('outcome', 'opened', 'side', c.side, 'body', left(v_body, 600) || coalesce(E'\n' || v_line, ''));
end;
$$;
revoke all on function public.whatsapp_window_code_use(uuid, text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_window_code_use(uuid, text, text) to service_role;

-- The answer to the pull-up also goes while staff hold the chat.
select public.migration_patch('521', 'public.whatsapp_takeover_class(text, jsonb)', array[
  $a$when p_key like 'booking:%'$a$, $b$when p_key like 'window-set:%' or p_key like 'booking:%'$b$]);

-- ── 2. The time to cancel ────────────────────────────────────────────────────

-- Holds what is about to leave the app for one message: the other side's WhatsApp message and the push. In the app it shows at once.
--   'held'  waiting; it can be cancelled      'app'  no WhatsApp message is about to go      'off'  the time is 0
create function public.whatsapp_relay_hold(p_message_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_secs integer := least(greatest(public.usage_setting('relay_undo_seconds', 10), 0), 30);
  v_until timestamptz := now() + make_interval(secs => v_secs + 5);
begin
  if v_secs = 0 then return jsonb_build_object('state', 'off'); end if;
  -- Five seconds more than shown. The clock starts again when the message with the Cancel button has gone (whatsapp_relay_undo_clock).
  update public.whatsapp_outbox o set not_before = v_until
   where o.idempotency_key = 'relay:' || p_message_id::text and o.status = 'queued' and (o.not_before is null or o.not_before <= now());
  if not found then return jsonb_build_object('state', 'app'); end if;
  update public.push_event_deliveries d set not_before = v_until
    from public.messages m
    join public.conversation_participants p on p.conversation_id = m.conversation_id and p.role <> m.sender_role and p.user_id is not null
    join public.notifications n on n.user_id = p.user_id::text and n.created_at > now() - interval '5 minutes' and n.data->>'message_id' = m.id::text
   where m.id = p_message_id and d.notification_id = n.id and d.user_id = p.user_id and d.status = 'queued' and d.not_before is null;
  return jsonb_build_object('state', 'held', 'seconds', v_secs);
end;
$$;
revoke all on function public.whatsapp_relay_hold(uuid) from public, anon, authenticated;

-- The three ways a WhatsApp message goes to another person, each with the hold in the same transaction: no worker can send it in between.
create function public.whatsapp_relay_with_undo(p_way text, p_args jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
  v_id text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service_role_only'; end if;
  case p_way
    when 'reply' then
      r := public.whatsapp_relay_inbound((p_args->>'identity_id')::uuid, p_args->>'body', p_args->>'context_wamid', (p_args->>'conversation_id')::uuid);
      v_id := case when r->>'status' = 'sent' and r->>'delivery' is distinct from 'review' then r->>'message_id' end;
    when 'ask' then
      r := public.service_relay_ask_message((p_args->>'request_id')::uuid, (p_args->>'vendor_profile_id')::uuid, p_args->>'body', p_args->>'sender_role', 'whatsapp');
      v_id := r->'send'->>'message_id';
    when 'lead' then
      r := public.conversation_route_vendor_inbound((p_args->>'identity_id')::uuid, p_args->>'body', coalesce(p_args->'context', '{}'::jsonb));
      v_id := r->'message'->'send'->>'message_id';
    else raise exception 'invalid_value' using errcode = '22023';
  end case;
  return r || case when v_id is null then '{}'::jsonb else jsonb_build_object('undo', public.whatsapp_relay_hold(v_id::uuid), 'undo_message_id', v_id) end;
end;
$$;
revoke all on function public.whatsapp_relay_with_undo(text, jsonb) from public, anon, authenticated;
grant execute on function public.whatsapp_relay_with_undo(text, jsonb) to service_role;

-- The message with the Cancel button has gone: the seconds count from now. The relay has gone: its sender reads "Sent".
create function public.whatsapp_relay_undo_clock()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_relay uuid;
begin
  if new.payload ? 'undoFor' then
    update public.whatsapp_outbox o set not_before = now() + make_interval(secs => least(greatest((new.payload->>'undoSeconds')::integer, 0), 30))
     where o.idempotency_key = 'relay:' || (new.payload->>'undoFor') and o.status = 'queued' and not o.payload ? 'quietHeld';
  else
    v_relay := substr(new.idempotency_key, 7)::uuid;
    insert into public.whatsapp_outbox (identity_id, thread_id, idempotency_key, payload, status)
    select c.identity_id, c.thread_id, 'relay-sent:' || v_relay, jsonb_build_object('channel', 'whatsapp', 'kind', 'text', 'body', c.payload->>'sentLine', 'serviceWindowOnly', true, 'replyToInbound', true), 'queued'
      from public.messages m join public.whatsapp_outbox c on c.idempotency_key = m.flags->>'undo_key' and c.status = 'sent' and c.payload ? 'sentLine'
     where m.id = v_relay
    on conflict (idempotency_key) do nothing;
  end if;
  return null;
exception when others then
  -- The message itself has gone or will go; only the extra line is lost.
  perform public.ops_alert('whatsapp_relay_undo_clock', sqlstate);
  return null;
end;
$$;
revoke all on function public.whatsapp_relay_undo_clock() from public, anon, authenticated;
create trigger whatsapp_relay_undo_clock after update of status on public.whatsapp_outbox for each row
  when (new.status = 'sent' and old.status is distinct from 'sent' and (new.payload ? 'undoFor' or new.idempotency_key ~ '^relay:[0-9a-f-]{36}$'))
  execute function public.whatsapp_relay_undo_clock();

-- Remembers which confirmation belongs to a message, so "Sent" is found by key and never by a scan.
create function public.whatsapp_relay_undo_note()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.messages set flags = coalesce(flags, '{}'::jsonb) || jsonb_build_object('undo_key', new.idempotency_key) where id = (new.payload->>'undoFor')::uuid;
  return null;
exception when others then
  perform public.ops_alert('whatsapp_relay_undo_note', sqlstate);
  return null;
end;
$$;
revoke all on function public.whatsapp_relay_undo_note() from public, anon, authenticated;
create trigger whatsapp_relay_undo_note after insert on public.whatsapp_outbox for each row
  when (new.payload ? 'undoFor' and new.status = 'queued') execute function public.whatsapp_relay_undo_note();

-- How long until the next held message may go, in milliseconds. Null when none is due within 40 seconds. The worker waits for it.
create function public.whatsapp_relay_next_due()
returns integer language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'not_authorised' using errcode = '42501'; end if;
  -- greatest() skips a null, so nothing waiting must stay null here.
  return (select case when min(o.not_before) is not null then greatest(0, ceil(extract(epoch from min(o.not_before) - now()) * 1000))::integer end from public.whatsapp_outbox o
           where o.status = 'queued' and o.not_before between now() - interval '5 minutes' and now() + interval '40 seconds'
             and o.idempotency_key like 'relay:%');
end;
$$;
revoke all on function public.whatsapp_relay_next_due() from public, anon, authenticated;
grant execute on function public.whatsapp_relay_next_due() to service_role;

-- Cancel: also takes back the notice and the push. 'cancelled' means nothing left the app; 'withdrawn' means it stood in the app chat and was taken out.
select public.migration_patch('521', 'public.whatsapp_relay_cancel(uuid, uuid)', array[
  $a$  v_out public.whatsapp_outbox;
begin$a$, $b$  v_out public.whatsapp_outbox;
  v_answer text := 'withdrawn';
begin$b$,
  $a$    update public.whatsapp_outbox set status = 'skipped', error_code = 'sender_cancelled' where id = v_out.id;
  end if;$a$, $b$    if v_out.status = 'queued' then v_answer := 'cancelled'; end if;
    update public.whatsapp_outbox set status = 'skipped', error_code = 'sender_cancelled' where id = v_out.id;
  end if;
  with gone as (
    delete from public.notifications n using public.conversation_participants p
     where p.conversation_id = v_msg.conversation_id and p.role <> v_msg.sender_role and n.user_id = p.user_id::text
       and n.created_at > now() - interval '10 minutes' and n.data->>'message_id' = v_msg.id::text
    returning n.id, p.user_id
  )
  update public.push_event_deliveries d set status = 'skipped', reason = 'sender_cancelled' from gone g
   where d.notification_id = g.id and d.user_id = g.user_id and d.status = 'queued';$b$,
  $a$  return 'cancelled';$a$, $b$  return v_answer;$b$]);
