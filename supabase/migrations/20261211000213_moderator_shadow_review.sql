-- =============================================================================
-- Moderator test (shadow) mode for the pilot.
--  * Test mode changes nothing about delivery: it can never fail a send, and it keeps no copy of the text.
--  * moderation_verdicts holds category, score, mode, reason code, model name and the message id. Nothing else.
--  * A checker error or no answer in 30 minutes is recorded with a reason code; the message was already delivered.
--  * Staff mark verdicts Correct, Wrong or Missed; admin_super changes the mode with a reason.
-- Down: supabase/rollbacks/20261211000213_moderator_shadow_review.down.sql
-- =============================================================================

create table if not exists public.moderation_verdicts (
  message_id uuid primary key references public.messages (id) on delete cascade,
  category text not null check (category in ('none', 'contact_leak', 'scam', 'abuse', 'prompt_injection', 'off_platform_pay', 'anger', 'unsure', 'error')),
  score numeric(4, 3) check (score between 0 and 1),
  mode text not null check (mode in ('shadow', 'enforce')),
  reason_code text,
  model text,
  created_at timestamptz not null default timezone('utc', now())
);
create index if not exists moderation_verdicts_created_idx on public.moderation_verdicts (created_at desc);
alter table public.moderation_verdicts enable row level security;
revoke all on public.moderation_verdicts from public, anon, authenticated;
grant select, insert, update on public.moderation_verdicts to service_role;
drop policy if exists moderation_verdicts_no_client on public.moderation_verdicts;
create policy moderation_verdicts_no_client on public.moderation_verdicts for all to anon, authenticated using (false) with check (false);

create table if not exists public.moderation_verdict_marks (
  message_id uuid primary key references public.messages (id) on delete cascade,
  mark text not null check (mark in ('correct', 'wrong', 'missed')),
  reviewer uuid not null,
  marked_at timestamptz not null default timezone('utc', now())
);
alter table public.moderation_verdict_marks enable row level security;
revoke all on public.moderation_verdict_marks from public, anon, authenticated;
grant select on public.moderation_verdict_marks to service_role;
drop policy if exists moderation_verdict_marks_no_client on public.moderation_verdict_marks;
create policy moderation_verdict_marks_no_client on public.moderation_verdict_marks for all to anon, authenticated using (false) with check (false);

-- One category per verdict: the most serious flag.
create or replace function public.moderation_category(p_action text, p_flags text[])
returns text language sql immutable set search_path = public as $$
  select coalesce(
    (select f.flag from unnest(array['prompt_injection', 'off_platform_pay', 'scam', 'contact_leak', 'abuse', 'anger']) with ordinality f(flag, ord)
      where f.flag = any (coalesce(p_flags, '{}')) order by f.ord limit 1),
    case when p_action = 'allow' then 'none' else 'unsure' end);
$$;
revoke all on function public.moderation_category(text, text[]) from public, anon, authenticated;

create or replace function public.moderation_record_verdict(
  p_message_id uuid, p_category text, p_score numeric, p_mode text, p_code text, p_model text
)
returns void language sql security definer set search_path = public as $$
  insert into public.moderation_verdicts (message_id, category, score, mode, reason_code, model)
  values (p_message_id, p_category, case when p_score between 0 and 1 then p_score end, p_mode, left(p_code, 60), left(p_model, 60))
  on conflict (message_id) do update
    set category = excluded.category, score = excluded.score, mode = excluded.mode,
        reason_code = excluded.reason_code, model = excluded.model;
$$;
revoke all on function public.moderation_record_verdict(uuid, text, numeric, text, text, text) from public, anon, authenticated;

-- Test-mode rows written before this kept a copy of the text. Remove it.
update public.moderation_reviews set held_body = null where mode_at_send = 'shadow';

-- Enforce: as before. Test mode: every buyer or vendor message in a buyer-vendor chat, by any path, and nothing here
-- may ever stop the message being stored.
create or replace function public.moderation_message_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.conversation_id is null or new.sender_role not in ('buyer', 'vendor') then
    return new;
  end if;
  if not exists (select 1 from public.conversations c where c.id = new.conversation_id and c.kind = 'buyer_vendor') then
    return new;
  end if;

  if coalesce(current_setting('askalert.mod_in_send', true), '') = 'on'
     and public.moderator_effective_mode() = 'enforce' and new.status = 'under_review' then
    insert into public.moderation_reviews (message_id, conversation_id, sender_role, mode_at_send, state, held_body)
    values (new.id, new.conversation_id, new.sender_role, 'enforce', 'pending_model', coalesce(current_setting('askalert.held_body', true), ''));
    perform set_config('askalert.held_body', '', true);
    perform public.moderation_kick(new.id);
    return new;
  end if;

  if public.moderator_configured_mode() = 'shadow' and btrim(coalesce(new.body, '')) <> '' then
    begin
      if public.moderator_effective_mode() = 'rules_only' then
        perform public.moderation_record_verdict(new.id, 'error', null, 'shadow', 'checker_down', null);
      else
        insert into public.moderation_reviews (message_id, conversation_id, sender_role, mode_at_send, state)
        values (new.id, new.conversation_id, new.sender_role, 'shadow', 'shadow_pending');
        perform public.moderation_kick(new.id);
      end if;
    exception when others then
      raise warning 'moderation shadow record failed: %', sqlstate;
    end;
  end if;
  return new;
end;
$$;
revoke all on function public.moderation_message_after_insert() from public, anon, authenticated;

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
    returning r.id, r.message_id, r.conversation_id, r.sender_role,
      -- Test mode keeps no copy: the text is read from the message itself.
      coalesce(r.held_body, (select m.body from public.messages m where m.id = r.message_id)) as held_body,
      r.attempts, r.mode_at_send
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'review_id', id, 'message_id', message_id, 'conversation_id', conversation_id, 'sender_role', sender_role,
           'body', coalesce(held_body, ''), 'attempts', attempts, 'mode', mode_at_send)), '[]'::jsonb)
    into v_out from upd;
  return v_out;
end;
$$;

drop function if exists public.moderation_model_result(uuid, text, text[], text);
create or replace function public.moderation_model_result(p_review_id uuid, p_action text, p_flags text[], p_code text, p_score numeric default null, p_model text default null)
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
  if r.state in ('pending_model', 'shadow_pending') then
    perform public.moderation_record_verdict(r.message_id, public.moderation_category(p_action, p_flags), p_score, r.mode_at_send, p_code, p_model);
  end if;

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
revoke all on function public.moderation_model_result(uuid, text, text[], text, numeric, text) from public, anon, authenticated;
grant execute on function public.moderation_model_result(uuid, text, text[], text, numeric, text) to service_role;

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
      perform public.moderation_record_verdict(r.message_id, 'error', null, 'shadow', p_code, null);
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
  perform public.moderation_record_verdict(r.message_id, 'error', null, 'enforce', p_code, null);
  perform public.moderation_to_person(r.id, p_code);
end;
$$;

-- A test-mode check nobody answered (function not deployed, no secret, stuck) is closed with a reason.
create or replace function public.moderation_shadow_expire()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  with old as (
    update public.moderation_reviews
       set state = 'shadow_failed', reason_code = coalesce(reason_code, 'not_checked'), decided_at = timezone('utc', now())
     where state = 'shadow_pending' and created_at < timezone('utc', now()) - interval '30 minutes'
    returning message_id, reason_code
  )
  select count(public.moderation_record_verdict(message_id, 'error', null, 'shadow', reason_code, null))::int into v_n from old;
  return v_n;
end;
$$;
revoke all on function public.moderation_shadow_expire() from public, anon, authenticated;
grant execute on function public.moderation_shadow_expire() to service_role;

alter function public.moderation_sweep() rename to moderation_sweep_pre213;
revoke all on function public.moderation_sweep_pre213() from public, anon, authenticated;
create or replace function public.moderation_sweep()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expired integer;
begin
  v_expired := public.moderation_shadow_expire();
  return public.moderation_sweep_pre213() || jsonb_build_object('expired', v_expired);
end;
$$;
revoke all on function public.moderation_sweep() from public, anon, authenticated;
grant execute on function public.moderation_sweep() to service_role;

-- The switch now needs a reason.
drop function if exists public.admin_set_moderator_mode(text);
create or replace function public.admin_set_moderator_mode(p_mode text, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_mode is null or p_mode not in ('off', 'shadow', 'enforce') then
    raise exception 'invalid_mode';
  end if;
  v_reason := public.admin_reason_clean(p_reason, true);
  update public.app_settings set value = jsonb_build_object('mode', p_mode) where key = 'moderator.mode';
  update public.app_settings
     set value = jsonb_build_object('rules_only', false, 'first_failure_at', null, 'since', null, 'last_probe_at', null)
   where key = 'moderator.state';
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'moderator_mode', 'app_settings', null, jsonb_build_object('mode', p_mode, 'reason', v_reason));
  return jsonb_build_object('ok', true, 'mode', p_mode);
end;
$$;
revoke all on function public.admin_set_moderator_mode(text, text) from public, anon;
grant execute on function public.admin_set_moderator_mode(text, text) to authenticated;

-- The review screen: counts by day and category, the flagged verdicts, the marks and the facts behind "ready to enforce".
-- Ids, categories and numbers only.
create or replace function public.admin_moderation_review(p_days integer default 14)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_since timestamptz := timezone('utc', now()) - make_interval(days => greatest(1, least(coalesce(p_days, 14), 90)));
begin
  if not public.has_admin_role(array['admin_super', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'mode', public.moderator_configured_mode(),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'category', d.category, 'count', d.n) order by d.day desc, d.category)
        from (select to_char(timezone('Africa/Lagos', created_at), 'YYYY-MM-DD') as day, category, count(*)::int as n
                from public.moderation_verdicts where created_at >= v_since group by 1, 2) d), '[]'::jsonb),
    'flagged', coalesce((
      select jsonb_agg(row_to_json(f)::jsonb order by f.created_at desc)
        from (select v.message_id, m.conversation_id, v.category, v.score, v.mode, v.reason_code, v.created_at, k.mark
                from public.moderation_verdicts v
                join public.messages m on m.id = v.message_id
                left join public.moderation_verdict_marks k on k.message_id = v.message_id
               where v.created_at >= v_since and v.category not in ('none', 'error')
               order by v.created_at desc limit 200) f), '[]'::jsonb),
    'totals', (
      select jsonb_build_object(
               'days_reviewed', count(distinct to_char(timezone('Africa/Lagos', v.created_at), 'YYYY-MM-DD')),
               'checked', count(*) filter (where v.category <> 'error'),
               'errors', count(*) filter (where v.category = 'error'),
               'unmarked_flags', count(*) filter (where v.category not in ('none', 'error') and k.mark is null),
               'missed_last_7_days', (select count(*) from public.moderation_verdict_marks
                                       where mark = 'missed' and marked_at >= timezone('utc', now()) - interval '7 days'))
        from public.moderation_verdicts v
        left join public.moderation_verdict_marks k on k.message_id = v.message_id),
    'rates', coalesce((
      select jsonb_agg(jsonb_build_object('category', r.category, 'correct', r.correct, 'wrong', r.wrong) order by r.category)
        from (select v.category, count(*) filter (where k.mark = 'correct')::int as correct, count(*) filter (where k.mark = 'wrong')::int as wrong
                from public.moderation_verdicts v
                join public.moderation_verdict_marks k on k.message_id = v.message_id
               where k.mark in ('correct', 'wrong') group by v.category) r), '[]'::jsonb),
    'eval_passed_at', (select value->>'passed_at' from public.app_settings where key = 'moderator.eval'));
end;
$$;
revoke all on function public.admin_moderation_review(integer) from public, anon;
grant execute on function public.admin_moderation_review(integer) to authenticated;

create or replace function public.admin_moderation_mark(p_message_id uuid, p_mark text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_category text;
  v_flagged boolean;
begin
  if not public.has_admin_role(array['admin_super', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_mark is null or p_mark not in ('correct', 'wrong', 'missed') then
    raise exception 'invalid_mark' using errcode = '22023';
  end if;
  if not exists (select 1 from public.messages where id = p_message_id) then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select category into v_category from public.moderation_verdicts where message_id = p_message_id;
  v_flagged := coalesce(v_category not in ('none', 'error'), false);
  if (p_mark = 'missed') = v_flagged then
    return jsonb_build_object('ok', false, 'error', case when v_flagged then 'already_flagged' else 'not_flagged' end);
  end if;
  insert into public.moderation_verdict_marks (message_id, mark, reviewer)
  values (p_message_id, p_mark, auth.uid())
  on conflict (message_id) do update set mark = excluded.mark, reviewer = excluded.reviewer, marked_at = timezone('utc', now());
  return jsonb_build_object('ok', true, 'mark', p_mark);
end;
$$;
revoke all on function public.admin_moderation_mark(uuid, text) from public, anon;
grant execute on function public.admin_moderation_mark(uuid, text) to authenticated;

-- The owner ran the 108-case set and it passed. Recorded for the checklist.
create or replace function public.admin_confirm_moderation_eval(p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  v_reason := public.admin_reason_clean(p_reason, true);
  insert into public.app_settings (key, value)
  values ('moderator.eval', jsonb_build_object('passed_at', timezone('utc', now())))
  on conflict (key) do update set value = excluded.value;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'moderator_eval_passed', 'app_settings', null, jsonb_build_object('reason', v_reason));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_confirm_moderation_eval(text) from public, anon;
grant execute on function public.admin_confirm_moderation_eval(text) to authenticated;
