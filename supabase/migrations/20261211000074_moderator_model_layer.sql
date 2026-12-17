-- =============================================================================
-- Moderator, second layer: a model checks each relayed chat message before the other side sees it.
-- Behind a switch, off by default:
--   off      today's behaviour (rules and the contact filter only)
--   shadow   the model runs and is recorded; delivery is decided by the rules, as today
--   enforce  a message between buyer and vendor is delivered only after the model says "allow"
-- Rules say "block" -> refused, as before (the model is not asked). Anything else that is not a clear "allow", including
-- every failure, goes to a person; nothing is released by a timer. If the model fails with no success for 5 minutes the
-- chat switches by itself to rules only and an admin is alerted; a probe switches it back when the model answers.
-- Review target: 15 minutes between 08:00 and 20:00 Lagos, then it is paged up the admin ladder.
-- Message text of a message that is waiting is kept out of public.messages (body is empty there) and in
-- moderation_reviews.held_body, which only the sender and admins can read. Logs and notifications carry ids and codes only.
-- Down: supabase/rollbacks/20261211000074_moderator_model_layer.down.sql
-- =============================================================================

-- 1. Settings: the switch and the outage state ---------------------------------------------------------------
insert into public.app_settings (key, value) values
  ('moderator.mode',  jsonb_build_object('mode', 'off')),
  ('moderator.state', jsonb_build_object('rules_only', false, 'first_failure_at', null, 'since', null, 'last_probe_at', null))
on conflict (key) do nothing;

create or replace function public.moderator_configured_mode()
returns text language sql stable security definer set search_path = public as $$
  select case when v in ('shadow', 'enforce') then v else 'off' end
    from (select coalesce((select value->>'mode' from public.app_settings where key = 'moderator.mode'), 'off') as v) s;
$$;

-- What actually applies right now: the switch, unless the outage rule has put the chat on rules only.
create or replace function public.moderator_effective_mode()
returns text language sql stable security definer set search_path = public as $$
  select case
    when public.moderator_configured_mode() = 'off' then 'off'
    when coalesce((select (value->>'rules_only')::boolean from public.app_settings where key = 'moderator.state'), false) then 'rules_only'
    else public.moderator_configured_mode()
  end;
$$;
revoke all on function public.moderator_configured_mode() from public, anon, authenticated;
revoke all on function public.moderator_effective_mode() from public, anon, authenticated;
grant execute on function public.moderator_configured_mode() to service_role;
grant execute on function public.moderator_effective_mode() to service_role;

-- A message that waits, or was stopped, has its own status.
alter table public.messages drop constraint if exists messages_status_check;
alter table public.messages add constraint messages_status_check check (status in (
  'received', 'queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'skipped', 'shadow', 'under_review', 'review_blocked'
));

-- 2. The review table ---------------------------------------------------------------------------------------
create table if not exists public.moderation_reviews (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null unique references public.messages (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_role text not null check (sender_role in ('buyer', 'vendor')),
  mode_at_send text not null check (mode_at_send in ('shadow', 'enforce')),
  state text not null check (state in ('pending_model', 'needs_person', 'released', 'blocked', 'shadow_pending', 'shadow_done', 'shadow_failed')),
  -- the masked text as it would be delivered; emptied when the message is released
  held_body text,
  model_action text check (model_action in ('allow', 'block', 'review')),
  flags text[] not null default '{}',
  reason_code text,
  attempts integer not null default 0,
  claimed_at timestamptz,
  page_level integer not null default 0,
  due_at timestamptz,
  decided_by text check (decided_by in ('model', 'person', 'rules_only_outage')),
  decided_admin uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);
create index if not exists moderation_reviews_state_idx on public.moderation_reviews (state, created_at);
alter table public.moderation_reviews enable row level security;
revoke all on public.moderation_reviews from public, anon, authenticated;
grant select, insert, update on public.moderation_reviews to service_role;

-- 3. Who may see a message that is waiting: its sender and admins -----------------------------------------------
create or replace function public.moderation_can_see(p_conversation_id uuid, p_sender_role text, p_status text)
returns boolean
language sql stable security definer set search_path = public as $$
  select p_status not in ('under_review', 'review_blocked')
      or public.is_admin()
      or exists (
        select 1 from public.conversation_participants cp
          left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
         where cp.conversation_id = p_conversation_id
           and cp.role = p_sender_role
           and (cp.user_id = auth.uid() or vp.user_id = auth.uid())
      );
$$;
revoke all on function public.moderation_can_see(uuid, text, text) from public, anon;
grant execute on function public.moderation_can_see(uuid, text, text) to authenticated, service_role;

-- Plain wording for the sender (copy-lint: no "hold"/"held"). Outside 08:00-20:00 Lagos no time is promised.
create or replace function public.moderation_sender_notice(p_status text)
returns text
language sql stable set search_path = public as $$
  select case p_status
    when 'under_review' then
      case when extract(hour from timezone('Africa/Lagos', now())) >= 8 and extract(hour from timezone('Africa/Lagos', now())) < 20
           then 'Your message is being checked and will be delivered shortly.'
           else 'Your message is being checked.' end
    when 'review_blocked' then 'This message was not sent because it breaks the chat rules.'
    else null end;
$$;
grant execute on function public.moderation_sender_notice(text) to authenticated, service_role;

drop policy if exists messages_conversation_participant_select on public.messages;
create policy messages_conversation_participant_select on public.messages
  for select to authenticated
  using (
    conversation_id is not null
    and public.conversation_user_is_participant(conversation_id)
    and public.moderation_can_see(conversation_id, sender_role, status)
  );

-- 4. Reading the chat: a waiting message is shown to its sender (with a notice) and to nobody else -----------------
create or replace function public.conversation_get_messages(
  p_conversation_id uuid,
  p_after_seq bigint default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if not public.conversation_user_is_participant(p_conversation_id) then
    raise exception 'forbidden';
  end if;

  select coalesce(jsonb_agg(row_to_json(m)::jsonb order by m.seq asc), '[]'::jsonb)
  into v_rows
  from (
    select
      m.id,
      m.seq,
      m.sender_role,
      case when m.status in ('under_review', 'review_blocked')
           then coalesce((select r.held_body from public.moderation_reviews r where r.message_id = m.id), '')
           else m.body end as body,
      m.filtered,
      m.channel,
      m.flags,
      m.status,
      m.created_at,
      public.chat_message_photos(m.id) as photos,
      public.moderation_sender_notice(m.status) as notice
    from public.messages m
    where m.conversation_id = p_conversation_id
      and m.seq > coalesce(p_after_seq, 0)
      and public.moderation_can_see(m.conversation_id, m.sender_role, m.status)
    order by m.seq asc
  ) m;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;
revoke all on function public.conversation_get_messages(uuid, bigint) from public;
grant execute on function public.conversation_get_messages(uuid, bigint) to authenticated, service_role;

-- 5. Review timing: 15 minutes between 08:00 and 20:00 Lagos; outside those hours the clock starts at 08:00 ----------
create or replace function public.moderation_due_at(p_from timestamptz default timezone('utc', now()))
returns timestamptz
language plpgsql stable set search_path = public as $$
declare
  v_local timestamp := timezone('Africa/Lagos', p_from);
  v_h integer := extract(hour from v_local);
  v_open timestamp;
begin
  if v_h >= 8 and v_h < 20 then
    return p_from + interval '15 minutes';
  end if;
  v_open := date_trunc('day', v_local) + interval '8 hours' + case when v_h >= 20 then interval '1 day' else interval '0' end;
  return timezone('Africa/Lagos', v_open) + interval '15 minutes';
end;
$$;
grant execute on function public.moderation_due_at(timestamptz) to service_role;

-- 6. Side effects wait for the release: notifications and assistant turns skip a waiting message -------------------
alter function public.conversation_notify_relay(uuid, uuid, text, text, boolean) rename to conversation_notify_relay_pre74;
revoke all on function public.conversation_notify_relay_pre74(uuid, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.conversation_notify_relay_pre74(uuid, uuid, text, text, boolean) to service_role;
create or replace function public.conversation_notify_relay(
  p_conversation_id uuid, p_message_id uuid, p_sender_role text, p_body text, p_filtered boolean
)
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('askalert.review_pending', true), '') = 'on' then
    return jsonb_build_object('ok', true, 'skipped', 'under_review');
  end if;
  return public.conversation_notify_relay_pre74(p_conversation_id, p_message_id, p_sender_role, p_body, p_filtered);
end;
$$;
revoke all on function public.conversation_notify_relay(uuid, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.conversation_notify_relay(uuid, uuid, text, text, boolean) to service_role;

alter function public.agent_hub_assist_turn(uuid, text, uuid, text, int, text, int, int) rename to agent_hub_assist_turn_pre74;
revoke all on function public.agent_hub_assist_turn_pre74(uuid, text, uuid, text, int, text, int, int) from public, anon, authenticated;
grant execute on function public.agent_hub_assist_turn_pre74(uuid, text, uuid, text, int, text, int, int) to service_role;
create or replace function public.agent_hub_assist_turn(
  p_conversation_id uuid, p_vendor_message text, p_trigger_message_id uuid default null, p_draft_override text default null,
  p_amount_minor int default null, p_model text default 'rules', p_input_tokens int default 0, p_output_tokens int default 0
)
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('askalert.review_pending', true), '') = 'on' then
    return jsonb_build_object('ok', true, 'skipped', 'under_review');
  end if;
  return public.agent_hub_assist_turn_pre74(p_conversation_id, p_vendor_message, p_trigger_message_id, p_draft_override,
                                            p_amount_minor, p_model, p_input_tokens, p_output_tokens);
end;
$$;
revoke all on function public.agent_hub_assist_turn(uuid, text, uuid, text, int, text, int, int) from public;
grant execute on function public.agent_hub_assist_turn(uuid, text, uuid, text, int, text, int, int) to authenticated, service_role;

alter function public.agent_hub_autopilot_turn(uuid, text, uuid, text, int, text, int, int) rename to agent_hub_autopilot_turn_pre74;
revoke all on function public.agent_hub_autopilot_turn_pre74(uuid, text, uuid, text, int, text, int, int) from public, anon, authenticated;
grant execute on function public.agent_hub_autopilot_turn_pre74(uuid, text, uuid, text, int, text, int, int) to service_role;
create or replace function public.agent_hub_autopilot_turn(
  p_conversation_id uuid, p_vendor_message text, p_trigger_message_id uuid default null, p_draft_override text default null,
  p_amount_minor int default null, p_model text default 'rules', p_input_tokens int default 0, p_output_tokens int default 0
)
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('askalert.review_pending', true), '') = 'on' then
    return jsonb_build_object('ok', true, 'skipped', 'under_review');
  end if;
  return public.agent_hub_autopilot_turn_pre74(p_conversation_id, p_vendor_message, p_trigger_message_id, p_draft_override,
                                               p_amount_minor, p_model, p_input_tokens, p_output_tokens);
end;
$$;
revoke all on function public.agent_hub_autopilot_turn(uuid, text, uuid, text, int, text, int, int) from public, anon;
grant execute on function public.agent_hub_autopilot_turn(uuid, text, uuid, text, int, text, int, int) to authenticated, service_role;

-- 7. Kick the checker (a function call to the Edge Function, after the message commits) -------------------------
create or replace function public.moderation_kick(p_message_id uuid default null)
returns void
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_base text;
  v_secret text;
begin
  select value into v_base from public.app_runtime_config where key = 'functions_base_url';
  select value into v_secret from public.app_runtime_config where key = 'cron_shared_secret';
  if v_base is null or length(trim(v_base)) = 0 then
    return;
  end if;
  begin
    perform net.http_post(
      url := rtrim(v_base, '/') || '/moderate-message',
      headers := jsonb_build_object('content-type', 'application/json', 'x-askalert-cron-secret', coalesce(v_secret, '')),
      body := jsonb_build_object('message_id', p_message_id)
    );
  exception when others then
    null; -- the one-minute sweep picks it up
  end;
end;
$$;
revoke all on function public.moderation_kick(uuid) from public, anon, authenticated;
grant execute on function public.moderation_kick(uuid) to service_role;

-- 8. Triggers: a message sent through conversation_send between buyer and vendor is caught as it is stored -----------
create or replace function public.moderation_message_before_insert()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('askalert.mod_in_send', true), '') <> 'on'
     or new.conversation_id is null or new.sender_role not in ('buyer', 'vendor') then
    return new;
  end if;
  if not exists (select 1 from public.conversations c where c.id = new.conversation_id and c.kind = 'buyer_vendor') then
    return new;
  end if;
  if public.moderator_effective_mode() = 'enforce' then
    perform set_config('askalert.held_body', coalesce(new.body, ''), true);
    perform set_config('askalert.review_pending', 'on', true);
    new.status := 'under_review';
    new.body := '';
  end if;
  return new;
end;
$$;

create or replace function public.moderation_message_after_insert()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_mode text;
begin
  if coalesce(current_setting('askalert.mod_in_send', true), '') <> 'on'
     or new.conversation_id is null or new.sender_role not in ('buyer', 'vendor') then
    return new;
  end if;
  if not exists (select 1 from public.conversations c where c.id = new.conversation_id and c.kind = 'buyer_vendor') then
    return new;
  end if;
  v_mode := public.moderator_effective_mode();
  if v_mode = 'enforce' and new.status = 'under_review' then
    insert into public.moderation_reviews (message_id, conversation_id, sender_role, mode_at_send, state, held_body)
    values (new.id, new.conversation_id, new.sender_role, 'enforce', 'pending_model', coalesce(current_setting('askalert.held_body', true), ''));
    perform set_config('askalert.held_body', '', true);
    perform public.moderation_kick(new.id);
  elsif v_mode = 'shadow' then
    insert into public.moderation_reviews (message_id, conversation_id, sender_role, mode_at_send, state, held_body)
    values (new.id, new.conversation_id, new.sender_role, 'shadow', 'shadow_pending', new.body);
    perform public.moderation_kick(new.id);
  end if;
  return new;
end;
$$;
revoke all on function public.moderation_message_before_insert() from public, anon, authenticated;
revoke all on function public.moderation_message_after_insert() from public, anon, authenticated;

drop trigger if exists messages_zz_moderation_before on public.messages;
create trigger messages_zz_moderation_before before insert on public.messages
  for each row execute function public.moderation_message_before_insert();
drop trigger if exists messages_zz_moderation_after on public.messages;
create trigger messages_zz_moderation_after after insert on public.messages
  for each row execute function public.moderation_message_after_insert();

-- The send: the same function as before, with the switch around it.
alter function public.conversation_send(uuid, text, text, text) rename to conversation_send_pre74;
revoke all on function public.conversation_send_pre74(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_send_pre74(uuid, text, text, text) to service_role;

create or replace function public.conversation_send(
  p_conversation_id uuid,
  p_body text,
  p_channel text default 'in_app',
  p_sender_role text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res jsonb;
  v_state text;
begin
  if public.moderator_effective_mode() in ('off', 'rules_only') then
    return public.conversation_send_pre74(p_conversation_id, p_body, p_channel, p_sender_role);
  end if;
  perform set_config('askalert.mod_in_send', 'on', true);
  perform set_config('askalert.review_pending', 'off', true);
  v_res := public.conversation_send_pre74(p_conversation_id, p_body, p_channel, p_sender_role);
  perform set_config('askalert.mod_in_send', 'off', true);
  perform set_config('askalert.review_pending', 'off', true);
  if coalesce((v_res->>'ok')::boolean, false) and v_res ? 'message_id' then
    select r.state into v_state from public.moderation_reviews r where r.message_id = (v_res->>'message_id')::uuid;
    if v_state = 'pending_model' then
      v_res := v_res || jsonb_build_object('under_review', true, 'notice', public.moderation_sender_notice('under_review'));
    end if;
  end if;
  return v_res;
end;
$$;
revoke all on function public.conversation_send(uuid, text, text, text) from public, anon;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;

-- 9. Release and block -----------------------------------------------------------------------------------------
-- Release: the text goes into the message, and the delivery that was skipped runs now (notice to the other side, WhatsApp, assistant).
create or replace function public.moderation_release(p_review_id uuid, p_by text, p_admin uuid default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r public.moderation_reviews;
  m public.messages;
  v_involvement text;
  v_req uuid;
  v_notify jsonb;
begin
  select * into r from public.moderation_reviews where id = p_review_id for update;
  if r.id is null or r.state not in ('pending_model', 'needs_person') then
    return jsonb_build_object('ok', false, 'error', 'not_waiting');
  end if;
  perform set_config('askalert.review_pending', 'off', true);
  update public.messages set body = r.held_body, status = 'received' where id = r.message_id returning * into m;
  update public.moderation_reviews
     set state = 'released', held_body = null, decided_by = p_by, decided_admin = p_admin, decided_at = timezone('utc', now())
   where id = r.id;
  -- The payment-request flag looks at the text when a message is stored; it could not see this one then.
  if public.looks_like_payment_request(m.body) then
    begin
      insert into public.chat_payment_flags (conversation_id, message_id) values (m.conversation_id, m.id) on conflict (message_id) do nothing;
    exception when others then null;
    end;
  end if;
  v_notify := public.conversation_notify_relay(m.conversation_id, m.id, m.sender_role, m.body, coalesce(m.filtered, false));
  if m.sender_role = 'vendor' then
    select c.request_id into v_req from public.conversations c where c.id = m.conversation_id;
    if v_req is not null then
      select lower(coalesce(q.need_payload->>'involvement', 'relay')) into v_involvement from public.requests q where q.id = v_req;
      begin
        if v_involvement = 'assist' then
          perform public.agent_hub_assist_turn(m.conversation_id, m.body, m.id, null, null, 'rules', 0, 0);
        elsif v_involvement = 'autopilot' then
          perform public.agent_hub_autopilot_turn(m.conversation_id, m.body, m.id, null, null, 'rules', 0, 0);
        end if;
      exception when others then null;
      end;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'message_id', m.id, 'notify', v_notify);
end;
$$;
revoke all on function public.moderation_release(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.moderation_release(uuid, text, uuid) to service_role;

create or replace function public.moderation_block(p_review_id uuid, p_by text, p_admin uuid default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r public.moderation_reviews;
begin
  select * into r from public.moderation_reviews where id = p_review_id for update;
  if r.id is null or r.state not in ('pending_model', 'needs_person') then
    return jsonb_build_object('ok', false, 'error', 'not_waiting');
  end if;
  update public.messages set status = 'review_blocked' where id = r.message_id;
  update public.moderation_reviews
     set state = 'blocked', decided_by = p_by, decided_admin = p_admin, decided_at = timezone('utc', now())
   where id = r.id;
  return jsonb_build_object('ok', true, 'message_id', r.message_id);
end;
$$;
revoke all on function public.moderation_block(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.moderation_block(uuid, text, uuid) to service_role;

-- To a person: queued with a due time, and the first page goes out.
create or replace function public.moderation_to_person(p_review_id uuid, p_code text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  r public.moderation_reviews;
begin
  update public.moderation_reviews
     set state = 'needs_person', reason_code = left(p_code, 60), due_at = public.moderation_due_at(), page_level = 0
   where id = p_review_id and state = 'pending_model'
  returning * into r;
  if r.id is null then
    return;
  end if;
  begin
    perform public.notify_admins('system', 'A chat message needs a check',
      'A message is waiting for a person to release or block it. Open Messages under review.',
      'moderation_review', r.id::text, '/messages-review/', 'mod_review:' || r.id::text || ':0', 'role', 'warn', 'admin_support');
  exception when others then null;
  end;
end;
$$;
revoke all on function public.moderation_to_person(uuid, text) from public, anon, authenticated;
grant execute on function public.moderation_to_person(uuid, text) to service_role;

-- 10. The checker's calls --------------------------------------------------------------------------------------
-- Take waiting messages to check (a claim lasts a minute, so two runs do not check the same one).
create or replace function public.moderation_claim_pending(p_message_id uuid default null, p_limit integer default 20)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_out jsonb;
begin
  with picked as (
    select r.id from public.moderation_reviews r
     where r.state in ('pending_model', 'shadow_pending')
       and (r.claimed_at is null or r.claimed_at < timezone('utc', now()) - interval '60 seconds')
       and (p_message_id is null or r.message_id = p_message_id)
     order by r.created_at
     limit greatest(1, least(coalesce(p_limit, 20), 50))
     for update skip locked
  ), upd as (
    update public.moderation_reviews r
       set claimed_at = timezone('utc', now()), attempts = r.attempts + 1
      from picked where r.id = picked.id
    returning r.id, r.message_id, r.conversation_id, r.sender_role, r.held_body, r.attempts, r.mode_at_send
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'review_id', id, 'message_id', message_id, 'conversation_id', conversation_id, 'sender_role', sender_role,
           'body', coalesce(held_body, ''), 'attempts', attempts, 'mode', mode_at_send)), '[]'::jsonb)
    into v_out from upd;
  return v_out;
end;
$$;
revoke all on function public.moderation_claim_pending(uuid, integer) from public, anon, authenticated;
grant execute on function public.moderation_claim_pending(uuid, integer) to service_role;

-- The model answered. action: allow | block | review. Enforce mode acts on it; shadow mode only records it.
create or replace function public.moderation_model_result(p_review_id uuid, p_action text, p_flags text[], p_code text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r public.moderation_reviews;
  v_res jsonb := jsonb_build_object('ok', true);
begin
  if p_action not in ('allow', 'block', 'review') then
    raise exception 'invalid_action';
  end if;
  select * into r from public.moderation_reviews where id = p_review_id for update;
  if r.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  update public.moderation_reviews set model_action = p_action, flags = coalesce(p_flags, '{}'), reason_code = left(p_code, 60) where id = r.id;

  if r.state = 'shadow_pending' then
    update public.moderation_reviews set state = 'shadow_done', held_body = null, decided_at = timezone('utc', now()) where id = r.id;
    if p_action <> 'allow' then
      -- The rules let it through but the model would not have: worth a look while measuring.
      begin
        perform public.notify_admins('system', 'Message checker disagreed with the rules',
          'In test mode the checker would not have delivered a message the rules delivered. Review the counts in Messages under review.',
          'moderation_review', r.id::text, '/messages-review/', 'mod_shadow:' || to_char(timezone('utc', now()), 'YYYYMMDDHH24'), 'role', 'info', 'admin_operations');
      exception when others then null;
      end;
    end if;
    return v_res;
  end if;

  if r.state <> 'pending_model' then
    return jsonb_build_object('ok', false, 'error', 'not_waiting');
  end if;
  if p_action = 'allow' and coalesce(array_length(p_flags, 1), 0) = 0 then
    return public.moderation_release(r.id, 'model');
  elsif p_action = 'block' then
    v_res := public.moderation_block(r.id, 'model');
    begin
      perform public.notify_admins('system', 'A chat message was stopped',
        'The checker stopped a message for breaking the chat rules (' || array_to_string(coalesce(p_flags, '{}'), ', ') || ').',
        'moderation_review', r.id::text, '/messages-review/', 'mod_block:' || r.id::text, 'role', 'warn', 'admin_support');
    exception when others then null;
    end;
    return v_res;
  end if;
  perform public.moderation_to_person(r.id, coalesce(p_code, 'model_review'));
  return jsonb_build_object('ok', true, 'state', 'needs_person');
end;
$$;
revoke all on function public.moderation_model_result(uuid, text, text[], text) from public, anon, authenticated;
grant execute on function public.moderation_model_result(uuid, text, text[], text) to service_role;

-- The model could not answer. A provider failure is tried again (up to 3 attempts); a policy denial (kill switch, cap, role off),
-- a bad answer, or the third failure puts the message in front of a person. It is never delivered by default.
create or replace function public.moderation_model_failed(p_review_id uuid, p_code text, p_retry boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare
  r public.moderation_reviews;
begin
  select * into r from public.moderation_reviews where id = p_review_id for update;
  if r.id is null then
    return;
  end if;
  if r.state = 'shadow_pending' then
    if not p_retry or r.attempts >= 3 then
      update public.moderation_reviews set state = 'shadow_failed', held_body = null, reason_code = left(p_code, 60), decided_at = timezone('utc', now()) where id = r.id;
    end if;
    return;
  end if;
  if r.state <> 'pending_model' then
    return;
  end if;
  if p_retry and r.attempts < 3 then
    update public.moderation_reviews set reason_code = left(p_code, 60) where id = r.id;
    return;
  end if;
  perform public.moderation_to_person(r.id, p_code);
end;
$$;
revoke all on function public.moderation_model_failed(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.moderation_model_failed(uuid, text, boolean) to service_role;

-- Outage rule. p_ok = the model answered (or a probe did). Failing with no success for 5 minutes puts the chat on rules only
-- and alerts admins; the next success switches it back. Messages already waiting stay with a person.
create or replace function public.moderation_report_health(p_ok boolean)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s jsonb;
  v_first timestamptz;
  v_rules_only boolean;
  v_now timestamptz := timezone('utc', now());
begin
  select value into s from public.app_settings where key = 'moderator.state' for update;
  s := coalesce(s, '{}'::jsonb);
  v_rules_only := coalesce((s->>'rules_only')::boolean, false);
  v_first := nullif(s->>'first_failure_at', '')::timestamptz;

  if p_ok then
    if v_rules_only then
      s := jsonb_build_object('rules_only', false, 'first_failure_at', null, 'since', null, 'last_probe_at', s->'last_probe_at');
      begin
        perform public.notify_admins('system', 'Message checking is back',
          'The message checker answered again, so chat messages are being checked again.',
          'moderator', null, '/messages-review/', 'mod_back:' || to_char(v_now, 'YYYYMMDDHH24MI'), 'role', 'info', 'admin_operations');
      exception when others then null;
      end;
    else
      s := s || jsonb_build_object('first_failure_at', null);
    end if;
  else
    if v_first is null then
      s := s || jsonb_build_object('first_failure_at', v_now);
    elsif not v_rules_only and v_now - v_first >= interval '5 minutes' then
      s := s || jsonb_build_object('rules_only', true, 'since', v_now);
      begin
        perform public.notify_admins('system', 'Message checker is down: rules only',
          'The message checker has failed for 5 minutes. Chat messages now go through the rules only. Waiting messages are with a person.',
          'moderator', null, '/messages-review/', 'mod_outage:' || to_char(v_now, 'YYYYMMDDHH24MI'), 'role', 'critical', 'admin_super');
        perform public.notify_admins('system', 'Message checker is down: rules only',
          'The message checker has failed for 5 minutes. Chat messages now go through the rules only.',
          'moderator', null, '/messages-review/', 'mod_outage_ops:' || to_char(v_now, 'YYYYMMDDHH24MI'), 'role', 'critical', 'admin_operations');
      exception when others then null;
      end;
      -- Nothing is released by the outage: what was waiting for the model waits for a person.
      perform public.moderation_to_person(id, 'outage') from public.moderation_reviews where state = 'pending_model';
    end if;
  end if;
  update public.app_settings set value = s where key = 'moderator.state';
  return jsonb_build_object('rules_only', coalesce((s->>'rules_only')::boolean, false), 'first_failure_at', s->'first_failure_at');
end;
$$;
revoke all on function public.moderation_report_health(boolean) from public, anon, authenticated;
grant execute on function public.moderation_report_health(boolean) to service_role;

-- Probe while on rules only: true when the checker should try a harmless call (about once a minute).
create or replace function public.moderation_probe_due()
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  s jsonb;
  v_last timestamptz;
begin
  select value into s from public.app_settings where key = 'moderator.state' for update;
  if not coalesce((s->>'rules_only')::boolean, false) then
    return false;
  end if;
  v_last := nullif(s->>'last_probe_at', '')::timestamptz;
  if v_last is not null and v_last > timezone('utc', now()) - interval '55 seconds' then
    return false;
  end if;
  update public.app_settings set value = s || jsonb_build_object('last_probe_at', timezone('utc', now())) where key = 'moderator.state';
  return true;
end;
$$;
revoke all on function public.moderation_probe_due() from public, anon, authenticated;
grant execute on function public.moderation_probe_due() to service_role;

-- 11. The ladder: every minute, page up the admin roles for what is overdue. Nothing here releases anything. ------------
create or replace function public.moderation_sweep()
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r public.moderation_reviews;
  v_paged integer := 0;
  v_role text;
  v_type text;
  v_sev text;
  v_waiting integer;
begin
  for r in
    select * from public.moderation_reviews
     where state = 'needs_person' and due_at is not null and due_at <= timezone('utc', now()) and page_level < 3
     order by due_at limit 50 for update skip locked
  loop
    v_role := case r.page_level when 0 then 'admin_operations' else 'admin_super' end;
    v_type := case r.page_level when 0 then 'sla_warning' else 'sla_breach' end;
    v_sev  := case r.page_level when 0 then 'warn' else 'critical' end;
    begin
      perform public.notify_admins(v_type, 'A chat message is overdue for a check',
        'A message has been waiting longer than 15 minutes in the review hours. Open Messages under review.',
        'moderation_review', r.id::text, '/messages-review/', 'mod_review:' || r.id::text || ':' || (r.page_level + 1)::text, 'role', v_sev, v_role);
    exception when others then null;
    end;
    update public.moderation_reviews
       set page_level = r.page_level + 1, due_at = public.moderation_due_at()
     where id = r.id;
    v_paged := v_paged + 1;
  end loop;
  select count(*)::int into v_waiting from public.moderation_reviews where state in ('pending_model', 'shadow_pending');
  if v_waiting > 0 or public.moderator_effective_mode() = 'rules_only' then
    perform public.moderation_kick(null);
  end if;
  return jsonb_build_object('paged', v_paged, 'waiting_for_model', v_waiting);
end;
$$;
revoke all on function public.moderation_sweep() from public, anon, authenticated;
grant execute on function public.moderation_sweep() to service_role;

do $outer$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'askalert-moderation-sweep';
exception when others then null;
end;
$outer$;
do $outer$
begin
  perform cron.schedule('askalert-moderation-sweep', '* * * * *', $job$select public.moderation_sweep();$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end;
$outer$;

-- 12. Admin: the queue, the decision, the switch ----------------------------------------------------------------
create or replace function public.admin_moderation_queue()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'mode', public.moderator_configured_mode(),
    'effective_mode', public.moderator_effective_mode(),
    'since', (select value->>'since' from public.app_settings where key = 'moderator.state'),
    'counts', jsonb_build_object(
      'waiting_for_model', (select count(*) from public.moderation_reviews where state = 'pending_model'),
      'needs_person', (select count(*) from public.moderation_reviews where state = 'needs_person'),
      'overdue', (select count(*) from public.moderation_reviews where state = 'needs_person' and due_at <= timezone('utc', now())),
      'shadow_checked', (select count(*) from public.moderation_reviews where state = 'shadow_done'),
      'shadow_would_stop', (select count(*) from public.moderation_reviews where state = 'shadow_done' and model_action <> 'allow')),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'conversation_id', r.conversation_id, 'sender_role', r.sender_role, 'state', r.state,
        'body', left(coalesce(r.held_body, ''), 1000), 'flags', to_jsonb(r.flags), 'reason_code', r.reason_code,
        'created_at', r.created_at, 'due_at', r.due_at, 'page_level', r.page_level,
        'overdue', r.state = 'needs_person' and r.due_at <= timezone('utc', now())) order by r.created_at)
        from public.moderation_reviews r where r.state in ('pending_model', 'needs_person')), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(x) from (
        select jsonb_build_object('id', r.id, 'state', r.state, 'decided_by', r.decided_by, 'flags', to_jsonb(r.flags),
                                  'reason_code', r.reason_code, 'decided_at', r.decided_at) as x
          from public.moderation_reviews r where r.state in ('released', 'blocked') order by r.decided_at desc nulls last limit 20) q), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_moderation_queue() from public, anon;
grant execute on function public.admin_moderation_queue() to authenticated;

create or replace function public.admin_moderation_decide(p_review_id uuid, p_action text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_res jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_action = 'release' then
    v_res := public.moderation_release(p_review_id, 'person', auth.uid());
  elsif p_action = 'block' then
    v_res := public.moderation_block(p_review_id, 'person', auth.uid());
  else
    raise exception 'invalid_action';
  end if;
  if coalesce((v_res->>'ok')::boolean, false) then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, 'moderation_' || p_action, 'moderation_reviews', p_review_id, jsonb_build_object('action', p_action));
  end if;
  return v_res - 'notify';
end;
$$;
revoke all on function public.admin_moderation_decide(uuid, text) from public, anon;
grant execute on function public.admin_moderation_decide(uuid, text) to authenticated;

create or replace function public.admin_set_moderator_mode(p_mode text)
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_mode not in ('off', 'shadow', 'enforce') then
    raise exception 'invalid_mode';
  end if;
  update public.app_settings set value = jsonb_build_object('mode', p_mode) where key = 'moderator.mode';
  update public.app_settings
     set value = jsonb_build_object('rules_only', false, 'first_failure_at', null, 'since', null, 'last_probe_at', null)
   where key = 'moderator.state';
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'moderator_mode', 'app_settings', null, jsonb_build_object('mode', p_mode));
  return jsonb_build_object('ok', true, 'mode', p_mode);
end;
$$;
revoke all on function public.admin_set_moderator_mode(text) from public, anon;
grant execute on function public.admin_set_moderator_mode(text) to authenticated;
