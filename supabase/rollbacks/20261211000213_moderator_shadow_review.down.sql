-- Back to migrations 74/81. Verdicts and marks are dropped. The mode value is left as it is.
drop function if exists public.admin_confirm_moderation_eval(text);
drop function if exists public.admin_moderation_mark(uuid, text);
drop function if exists public.admin_moderation_review(integer);
drop function if exists public.admin_set_moderator_mode(text, text);
drop function if exists public.moderation_model_result(uuid, text, text[], text, numeric, text);
drop function if exists public.moderation_sweep();
alter function public.moderation_sweep_pre213() rename to moderation_sweep;
grant execute on function public.moderation_sweep() to service_role;
drop function if exists public.moderation_shadow_expire();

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

revoke all on function public.moderation_model_result(uuid, text, text[], text) from public, anon, authenticated;
grant execute on function public.moderation_model_result(uuid, text, text[], text) to service_role;
revoke all on function public.admin_set_moderator_mode(text) from public, anon;
grant execute on function public.admin_set_moderator_mode(text) to authenticated;

drop function if exists public.moderation_record_verdict(uuid, text, numeric, text, text, text);
drop function if exists public.moderation_category(text, text[]);
drop table if exists public.moderation_verdict_marks;
drop table if exists public.moderation_verdicts;
