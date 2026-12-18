-- Replies on WhatsApp without the Reply button.
--   * Two pending kinds the code already sets were refused by the database ('relay_reply' from the Reply button and
--     'vendor_quote_input' from the Quote button), so those taps threw and got no answer. Both are allowed now, plus
--     'relay_chat_pick' for "Which chat is this for?".
--   * One active chat per phone: set when a counterpart message is queued for that phone, or when the person taps Reply,
--     swipes or picks. A plain typed message goes there while the counterpart's last message is under 72 hours old.
--   * If two or more chats had counterpart messages within 30 minutes of each other, the function asks which chat.
--   * A human-controlled thread no longer swallows an explicit target (a swipe-reply); other text is acknowledged.
--   * Every inbound message gets a recorded outcome. A job that goes to the dead letters raises an admin alert.
-- Down: supabase/rollbacks/20261211000089_whatsapp_active_chat.down.sql

-- 1. Pending kinds, and the age of a pending step.
alter table public.whatsapp_pending_actions drop constraint if exists whatsapp_pending_actions_kind_check;
alter table public.whatsapp_pending_actions
  add constraint whatsapp_pending_actions_kind_check
  check (kind in ('vendor_ask_prompt', 'vendor_lead_pick', 'buyer_ask_prompt', 'assist_edit_prompt',
                  'booking_input', 'bank_input', 'relay_reply', 'vendor_quote_input', 'relay_chat_pick'));

create or replace function public.whatsapp_pending_set(
  p_identity_id uuid,
  p_kind text,
  p_payload jsonb default '{}'::jsonb,
  p_ttl_minutes integer default 30
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  if p_kind not in ('vendor_ask_prompt', 'vendor_lead_pick', 'buyer_ask_prompt', 'assist_edit_prompt',
                    'booking_input', 'bank_input', 'relay_reply', 'vendor_quote_input', 'relay_chat_pick') then
    raise exception 'invalid_pending_kind';
  end if;
  insert into public.whatsapp_pending_actions (identity_id, kind, payload, expires_at, updated_at)
  values (
    p_identity_id,
    p_kind,
    coalesce(p_payload, '{}'::jsonb),
    timezone('utc', now()) + make_interval(mins => greatest(coalesce(p_ttl_minutes, 30), 1)),
    timezone('utc', now())
  )
  on conflict (identity_id) do update
    set kind = excluded.kind,
        payload = excluded.payload,
        expires_at = excluded.expires_at,
        updated_at = excluded.updated_at;
  return jsonb_build_object('ok', true, 'kind', p_kind);
end;
$$;

create or replace function public.whatsapp_pending_get(p_identity_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.whatsapp_pending_actions%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  select * into v_row from public.whatsapp_pending_actions where identity_id = p_identity_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'none');
  end if;
  if v_row.expires_at <= timezone('utc', now()) then
    delete from public.whatsapp_pending_actions where identity_id = p_identity_id;
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;
  return jsonb_build_object('ok', true, 'kind', v_row.kind, 'payload', v_row.payload,
    'expires_at', v_row.expires_at, 'updated_at', v_row.updated_at);
end;
$$;

-- 2. The active chat of a phone.
create table if not exists public.whatsapp_active_chat (
  identity_id     uuid primary key references public.whatsapp_identities (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  counterpart_at  timestamptz not null,
  source          text not null check (source in ('delivered', 'reply_tap', 'swipe', 'pick')),
  updated_at      timestamptz not null default timezone('utc', now())
);
alter table public.whatsapp_active_chat enable row level security;
revoke all on table public.whatsapp_active_chat from public, anon, authenticated;

create or replace function public.whatsapp_active_chat_on_delivery()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.idempotency_key like 'relay:%' and new.payload->>'conversationId' is not null then
    insert into public.whatsapp_active_chat (identity_id, conversation_id, counterpart_at, source, updated_at)
    values (new.identity_id, (new.payload->>'conversationId')::uuid, new.created_at, 'delivered', timezone('utc', now()))
    on conflict (identity_id) do update
      set conversation_id = excluded.conversation_id, counterpart_at = excluded.counterpart_at,
          source = 'delivered', updated_at = excluded.updated_at;
  end if;
  return new;
exception when foreign_key_violation then
  return new;
end;
$$;
drop trigger if exists whatsapp_active_chat_on_delivery on public.whatsapp_outbox;
create trigger whatsapp_active_chat_on_delivery
  after insert on public.whatsapp_outbox
  for each row execute function public.whatsapp_active_chat_on_delivery();

-- Phones that already have a relayed message in the last 72 hours.
insert into public.whatsapp_active_chat (identity_id, conversation_id, counterpart_at, source)
select distinct on (o.identity_id) o.identity_id, (o.payload->>'conversationId')::uuid, o.created_at, 'delivered'
  from public.whatsapp_outbox o
  join public.conversations c on c.id = (o.payload->>'conversationId')::uuid
 where o.idempotency_key like 'relay:%' and o.payload->>'conversationId' is not null
   and o.created_at > timezone('utc', now()) - interval '72 hours'
 order by o.identity_id, o.created_at desc
on conflict (identity_id) do nothing;

-- 3. Which side of a chat a phone is, and the request's title as that side may read it.
create or replace function public.whatsapp_chat_role(p_identity_id uuid, p_conversation_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select cp.role
    from public.whatsapp_identities wi
    join public.conversation_participants cp on cp.conversation_id = p_conversation_id
    join public.conversations c on c.id = cp.conversation_id and c.kind = 'buyer_vendor'
    left join public.requests r on r.id = c.request_id
   where wi.id = p_identity_id
     and ((cp.role = 'vendor' and (
             exists (select 1 from public.vendor_whatsapp_links l where l.identity_id = wi.id and l.vendor_profile_id = cp.vendor_profile_id)
          or exists (select 1 from public.vendor_profiles vp where vp.id = cp.vendor_profile_id and vp.user_id = wi.user_id)))
       or (cp.role = 'buyer' and (cp.user_id = wi.user_id or cp.whatsapp_identity_id = wi.id or r.whatsapp_identity_id = wi.id)))
   order by case cp.role when 'buyer' then 1 else 2 end
   limit 1;
$$;

create or replace function public.whatsapp_chat_title(p_conversation_id uuid, p_role text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select left(
    case when p_role = 'vendor'
      then public.budget_figure_hide_text(public.vendor_safe_text(t.title), public.budget_figures(t.request_id))
      else t.title end, 60)
    from (
      select r.id as request_id,
             coalesce(nullif(btrim(r.need_payload->>'title'), ''),
                      nullif(btrim(split_part(coalesce(r.need_payload->>'summary', ''), E'\n', 1)), ''),
                      nullif(initcap(replace(coalesce(r.category_slug, ''), '-', ' ')), ''),
                      'your request') as title
        from public.conversations c join public.requests r on r.id = c.request_id
       where c.id = p_conversation_id
    ) t;
$$;

create or replace function public.whatsapp_set_active_chat(p_identity_id uuid, p_conversation_id uuid, p_source text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  if p_source not in ('reply_tap', 'swipe', 'pick') or public.whatsapp_chat_role(p_identity_id, p_conversation_id) is null then
    return false;
  end if;
  insert into public.whatsapp_active_chat (identity_id, conversation_id, counterpart_at, source, updated_at)
  values (p_identity_id, p_conversation_id,
    coalesce((select max(m.created_at) from public.messages m
               where m.conversation_id = p_conversation_id and m.sender_role in ('buyer', 'vendor')
                 and m.sender_role <> public.whatsapp_chat_role(p_identity_id, p_conversation_id)), timezone('utc', now())),
    p_source, timezone('utc', now()))
  on conflict (identity_id) do update
    set conversation_id = excluded.conversation_id,
        counterpart_at = case when public.whatsapp_active_chat.conversation_id = excluded.conversation_id
                              then public.whatsapp_active_chat.counterpart_at else excluded.counterpart_at end,
        source = excluded.source, updated_at = excluded.updated_at;
  return true;
end;
$$;

-- 4. The relay itself. Same signature as before.
create or replace function public.whatsapp_relay_inbound(
  p_identity_id uuid,
  p_body text,
  p_context_wamid text default null,
  p_conversation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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

  -- No explicit target: the active chat, while the counterpart's last message is under 72 hours old.
  if v_conv is null then
    select * into v_ptr from public.whatsapp_active_chat a where a.identity_id = p_identity_id;
    if found and v_ptr.counterpart_at > timezone('utc', now()) - interval '72 hours'
       and public.whatsapp_chat_role(p_identity_id, v_ptr.conversation_id) is not null then
      v_conv := v_ptr.conversation_id;
      -- Two or more chats heard from within 30 minutes of each other: do not guess.
      if v_ptr.source = 'delivered' then
        select coalesce(jsonb_agg(jsonb_build_object(
                 'conversation_id', d.cid,
                 'title', public.whatsapp_chat_title(d.cid, public.whatsapp_chat_role(p_identity_id, d.cid))) order by d.at desc), '[]'::jsonb)
          into v_opts
          from (
            select (o.payload->>'conversationId')::uuid as cid, max(o.created_at) as at
              from public.whatsapp_outbox o
             where o.identity_id = p_identity_id and o.idempotency_key like 'relay:%'
               and o.payload->>'conversationId' is not null
               and o.status not in ('failed', 'skipped')
               and o.created_at > timezone('utc', now()) - interval '72 hours'
             group by 1
          ) d
         where public.whatsapp_chat_role(p_identity_id, d.cid) is not null
           and abs(extract(epoch from (d.at - v_ptr.counterpart_at))) <= 1800;
        if jsonb_array_length(v_opts) > 1 then
          return jsonb_build_object('status', 'ask', 'is_vendor', v_is_vendor,
            'options', (select jsonb_agg(e) from (select e from jsonb_array_elements(v_opts) e limit 10) x));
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
  return jsonb_build_object('status', 'sent', 'role', v_role, 'conversation_id', v_conv, 'delivery', v_delivery,
    'title', public.whatsapp_chat_title(v_conv, v_role),
    'filtered', coalesce((v_sent->>'filtered')::boolean, false));
end;
$$;
revoke all on function public.whatsapp_relay_inbound(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_relay_inbound(uuid, text, text, uuid) to service_role;
revoke all on function public.whatsapp_chat_role(uuid, uuid) from public, anon, authenticated;
revoke all on function public.whatsapp_chat_title(uuid, text) from public, anon, authenticated;
revoke all on function public.whatsapp_set_active_chat(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.whatsapp_set_active_chat(uuid, uuid, text) to service_role;

-- 5. What happened to each inbound message.
create table if not exists public.whatsapp_inbound_outcomes (
  id              uuid primary key default gen_random_uuid(),
  identity_id     uuid references public.whatsapp_identities (id) on delete cascade,
  message_id      uuid,
  outcome         text not null check (outcome in ('answered', 'routed', 'refused', 'ambiguous', 'human_handoff',
                                                    'rate_limited', 'blocked', 'duplicate', 'error', 'fallback', 'failed')),
  route           text,
  conversation_id uuid,
  error_code      text,
  created_at      timestamptz not null default timezone('utc', now())
);
create index if not exists whatsapp_inbound_outcomes_created_idx on public.whatsapp_inbound_outcomes (created_at desc);
alter table public.whatsapp_inbound_outcomes enable row level security;
revoke all on table public.whatsapp_inbound_outcomes from public, anon, authenticated;

create or replace function public.whatsapp_record_inbound_outcome(
  p_identity_id uuid, p_message_id uuid, p_outcome text, p_route text default null,
  p_conversation_id uuid default null, p_error_code text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  insert into public.whatsapp_inbound_outcomes (identity_id, message_id, outcome, route, conversation_id, error_code)
  values (p_identity_id, p_message_id, p_outcome, left(p_route, 40), p_conversation_id, left(p_error_code, 80));
  return true;
end;
$$;
revoke all on function public.whatsapp_record_inbound_outcome(uuid, uuid, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.whatsapp_record_inbound_outcome(uuid, uuid, text, text, uuid, text) to service_role;

-- 6. A job that goes to the dead letters tells the admins (ids and the error code only, never the payload).
alter function public.dead_letter_askalert_job(bigint, jsonb, text, integer) rename to dead_letter_askalert_job_pre89;
revoke all on function public.dead_letter_askalert_job_pre89(bigint, jsonb, text, integer) from public, anon, authenticated;
create function public.dead_letter_askalert_job(p_msg_id bigint, p_payload jsonb, p_error_code text, p_attempts integer)
returns uuid
language plpgsql
security definer
set search_path = public, pgmq
as $$
declare
  v_id uuid := public.dead_letter_askalert_job_pre89(p_msg_id, p_payload, p_error_code, p_attempts);
begin
  begin
    perform public.notify_admins(
      p_type => 'dead_letter_alert',
      p_title => 'A background job needs attention',
      p_body => 'Error ' || left(coalesce(p_error_code, 'unknown'), 40) || '. Check the operations queue.',
      p_entity_type => 'job_dead_letter',
      p_entity_id => v_id::text,
      p_deep_link => '/audit',
      p_dedupe_key => 'dead_letter:' || v_id::text,
      p_audience => 'all',
      p_severity => 'critical'
    );
  exception when others then
    null; -- the alert must never stop a job from being dead-lettered
  end;
  return v_id;
end;
$$;
revoke all on function public.dead_letter_askalert_job(bigint, jsonb, text, integer) from public, anon, authenticated;
grant execute on function public.dead_letter_askalert_job(bigint, jsonb, text, integer) to service_role;

-- 7. A flow (an unfinished draft, a typed step) keeps priority only while its last question is fresh. Once that question is
--    over 10 minutes old and a counterpart message has been delivered since, the counterpart message wins.
create or replace function public.whatsapp_flow_yields(p_identity_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ptr public.whatsapp_active_chat;
  v_q timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  select * into v_ptr from public.whatsapp_active_chat a where a.identity_id = p_identity_id;
  if not found or v_ptr.source <> 'delivered' or v_ptr.counterpart_at < timezone('utc', now()) - interval '72 hours' then
    return false;
  end if;
  select max(o.created_at) into v_q
    from public.whatsapp_outbox o
   where o.identity_id = p_identity_id and o.idempotency_key not like 'relay%'
     and o.status in ('queued', 'sending', 'sent', 'shadow');
  return v_q is not null and v_q < timezone('utc', now()) - interval '10 minutes' and v_ptr.counterpart_at > v_q;
end;
$$;
revoke all on function public.whatsapp_flow_yields(uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_flow_yields(uuid) to service_role;

-- 8. A relayed message that did not reach the recipient's WhatsApp: tell the sender, on WhatsApp, that it waits in the app.
create or replace function public.whatsapp_relay_skipped_notice(p_idempotency_key text, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_o public.whatsapp_outbox;
  v_msg public.messages;
  v_msg_id uuid;
  v_conv uuid;
  v_sender_identity uuid;
  v_title text;
  v_recipient_role text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  if p_idempotency_key !~ '^relay:[0-9a-f-]{36}$' then
    return false;
  end if;
  v_msg_id := substr(p_idempotency_key, 7)::uuid;
  select * into v_msg from public.messages m where m.id = v_msg_id;
  if not found or v_msg.channel <> 'whatsapp' then
    return false; -- written in the app: the sender sees its status there
  end if;
  select * into v_o from public.whatsapp_outbox o where o.idempotency_key = p_idempotency_key;
  v_conv := v_msg.conversation_id;
  select case v_msg.sender_role
           when 'vendor' then (select l.identity_id from public.conversation_participants cp
                                join public.vendor_whatsapp_links l on l.vendor_profile_id = cp.vendor_profile_id
                               where cp.conversation_id = v_conv and cp.role = 'vendor' limit 1)
           else (select coalesce(cp.whatsapp_identity_id, r.whatsapp_identity_id,
                                 (select wi.id from public.whatsapp_identities wi where wi.user_id = cp.user_id limit 1))
                   from public.conversation_participants cp
                   join public.conversations c on c.id = cp.conversation_id
                   left join public.requests r on r.id = c.request_id
                  where cp.conversation_id = v_conv and cp.role = 'buyer' limit 1)
         end into v_sender_identity;
  if v_sender_identity is null then
    return false;
  end if;
  v_recipient_role := case v_msg.sender_role when 'vendor' then 'buyer' else 'vendor' end;
  v_title := coalesce(public.whatsapp_chat_title(v_conv, v_msg.sender_role), 'your request');
  insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)
  values (v_sender_identity, 'relay-skip:' || v_msg_id::text,
    jsonb_build_object('channel', 'whatsapp', 'kind', 'text',
      'body', 'Your message for ' || v_title || ' is saved in the app chat. The ' || v_recipient_role ||
              ' cannot get it on WhatsApp right now, so they will see it in the app.'),
    'queued')
  on conflict (idempotency_key) do nothing;
  return true;
end;
$$;
revoke all on function public.whatsapp_relay_skipped_notice(text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_relay_skipped_notice(text, text) to service_role;

-- 9. Vendor relay replies are not metered inside the open window (the switch is set only by whatsapp_relay_inbound).
alter function public.consume_entitlement_or_raise(uuid, text, text, jsonb, text) rename to consume_entitlement_or_raise_pre89;
revoke all on function public.consume_entitlement_or_raise_pre89(uuid, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.consume_entitlement_or_raise_pre89(uuid, text, text, jsonb, text) to service_role;
create function public.consume_entitlement_or_raise(
  p_user_id uuid, p_mode text, p_action text, p_context jsonb default '{}'::jsonb, p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Two exemptions, both for a vendor and both for a chat message between a buyer and a vendor. Everything else goes to
  -- the original function, unchanged.
  -- (a) the vendor's own reply typed on WhatsApp: service role, inside whatsapp_relay_inbound, switch set there.
  if p_mode = 'vendor'
     and p_action in ('relay_message', 'send_whatsapp_service')
     and coalesce(auth.role(), '') = 'service_role'
     and coalesce(current_setting('askalert.wa_reply_unmetered', true), '') = 'on' then
    return jsonb_build_object('outcome', 'allow', 'unmetered', true, 'action', p_action);
  end if;
  -- (b) delivering a buyer's message to the vendor's WhatsApp, which conversation_notify_relay only does inside the
  --     vendor's open 24-hour window. Its own key and context mark it.
  if p_mode = 'vendor'
     and p_action = 'send_whatsapp_service'
     and coalesce(p_idempotency_key, '') like 'relay_notify_wa:%'
     and coalesce(p_context->>'relay', '') = 'true' then
    return jsonb_build_object('outcome', 'allow', 'unmetered', true, 'action', p_action);
  end if;
  return public.consume_entitlement_or_raise_pre89(p_user_id, p_mode, p_action, p_context, p_idempotency_key);
end;
$$;
revoke all on function public.consume_entitlement_or_raise(uuid, text, text, jsonb, text) from public, anon;
grant execute on function public.consume_entitlement_or_raise(uuid, text, text, jsonb, text) to authenticated, service_role;

-- 10. The request title as this phone may read it, for the confirmation line.
create or replace function public.whatsapp_chat_title_for(p_identity_id uuid, p_conversation_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  v_role := public.whatsapp_chat_role(p_identity_id, p_conversation_id);
  if v_role is null then
    return null;
  end if;
  return public.whatsapp_chat_title(p_conversation_id, v_role);
end;
$$;
revoke all on function public.whatsapp_chat_title_for(uuid, uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_chat_title_for(uuid, uuid) to service_role;
