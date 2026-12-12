-- =============================================================================
-- Phase 4a: what happens on a closed (cancelled or expired) booking.
--  * booking_closure_summary: one role-specific answer for the booking page. The buyer sees what was
--    paid and refunded (never commission or payout). The vendor sees only their own net figure. Both
--    see who closed it, why in plain words, the receipts, and what they may still do.
--  * Chat rules on a closed booking: the buyer talks freely for 7 days, then it is read-only for all.
--    The vendor gets one ready-made "propose a new time" message when the buyer cancelled, and free chat
--    only if the vendor cancelled and the buyer opts in. An open dispute locks the chat as evidence.
--  * One appeal for 7 days after an admin decision, or one request for a review for 7 days after closing
--    when no admin has decided (a closed booking cannot be reported as a dispute); admins list and close them.
-- Strikes are unchanged: a late vendor cancel and a no-show add one (booking_cancel_visit,
-- admin_resolve_visit_case); a buyer cancel or an early vendor cancel never does.
-- Down: supabase/rollbacks/20261211000022_closed_booking_what_now.down.sql
-- =============================================================================

create table if not exists public.booking_closure_state (
  booking_id       uuid primary key references public.bookings (id) on delete cascade,
  chat_free        boolean not null default false,
  chat_free_at     timestamptz,
  proposal_sent_at timestamptz
);
alter table public.booking_closure_state enable row level security;

create table if not exists public.booking_appeals (
  id            uuid primary key default gen_random_uuid(),
  booking_id    uuid not null unique references public.bookings (id) on delete cascade,
  appealed_by   uuid not null references auth.users (id) on delete cascade,
  by_role       text not null check (by_role in ('buyer', 'vendor')),
  note          text not null check (char_length(btrim(note)) between 10 and 1000),
  status        text not null default 'open' check (status in ('open', 'closed')),
  outcome       text check (outcome is null or outcome in ('changed', 'unchanged')),
  decision_note text,
  decided_by    uuid references auth.users (id) on delete set null,
  decided_at    timestamptz,
  created_at    timestamptz not null default timezone('utc', now())
);
alter table public.booking_appeals enable row level security;

insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('booking_appeal_decided', null, 'Your appeal was reviewed',
   'We reviewed your appeal on this booking. Open the booking to see the outcome.',
   '/app/requests/', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;

-- Internal: who closed the booking, when, and why --------------------------------------------------------
create or replace function public.booking_close_info(p_booking_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  b     public.bookings;
  e     public.booking_events;
  v_dec text;
  v_key text;
  v_side text;
begin
  select * into b from public.bookings where id = p_booking_id;
  if not found or b.current_stage not in ('cancelled', 'expired') then
    return jsonb_build_object('closed', false);
  end if;
  select * into e from public.booking_events
   where booking_id = p_booking_id and event_key = 'booking_cancelled'
   order by created_at desc limit 1;
  v_key := coalesce(e.meta->>'rule', e.meta->>'reason', '');
  select vc.decision into v_dec from public.visit_cases vc
   where vc.booking_id = p_booking_id and vc.status = 'closed' and vc.decision is not null
   order by vc.decided_at desc nulls last limit 1;
  if v_dec is not null and v_dec <> 'dismiss' then
    v_key := 'visit_case_' || v_dec;
  end if;
  -- A refund can close the booking in the system's name, so the reason code is read first.
  v_side := case
    when v_key in ('buyer_cancel_early', 'buyer_cancel_late', 'buyer_no_show') then 'buyer'
    when v_key in ('vendor_cancelled', 'vendor_no_show', 'late_vendor_cancel') then 'vendor'
    when v_key like 'visit_case_%' then 'admin'
    when e.actor_role = 'buyer' then 'buyer'
    when e.actor_role = 'vendor' then 'vendor'
    else 'admin' end;
  return jsonb_build_object(
    'closed', true,
    'closed_at', coalesce(e.created_at, b.updated_at),
    'side', v_side,
    'reason_key', v_key,
    'reason', case v_key
      when 'vendor_cancelled'          then 'The vendor cancelled the visit.'
      when 'late_vendor_cancel'        then 'The vendor cancelled the visit.'
      when 'vendor_no_show'            then 'The vendor did not come to the visit.'
      when 'buyer_cancel_early'        then 'The buyer cancelled in good time.'
      when 'buyer_cancel_late'         then 'The buyer cancelled close to the visit.'
      when 'buyer_no_show'             then 'The buyer was not there for the visit.'
      when 'unpaid'                    then 'The booking was cancelled before the fee was paid.'
      when 'no_job_price'              then 'The booking was closed because no job price was agreed.'
      when 'visit_case_refund_full'    then 'AskAlert reviewed the visit and refunded the inspection fee.'
      when 'visit_case_refund_partial' then 'AskAlert reviewed the visit and refunded part of the inspection fee.'
      when 'visit_case_pay_vendor'     then 'AskAlert reviewed the visit and paid the vendor.'
      else 'This booking was cancelled.' end);
end;
$$;
revoke all on function public.booking_close_info(uuid) from public, anon, authenticated;
grant execute on function public.booking_close_info(uuid) to service_role;

-- Internal: what the caller may do in the chat of this booking --------------------------------------------
--   open | free | templated | read_only | locked
create or replace function public.booking_chat_rule(p_booking_id uuid, p_role text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  b      public.bookings;
  v_info jsonb;
  v_free boolean;
  v_closed timestamptz;
begin
  select * into b from public.bookings where id = p_booking_id;
  if not found then return 'open'; end if;
  if b.current_stage = 'disputed'
     or exists (select 1 from public.claims c
                 where c.booking_id = b.id and c.status in ('open', 'under_review') and c.kind = 'dispute') then
    return 'locked';
  end if;
  v_info := public.booking_close_info(p_booking_id);
  if not coalesce((v_info->>'closed')::boolean, false) then return 'open'; end if;
  v_closed := (v_info->>'closed_at')::timestamptz;
  if v_closed + interval '7 days' <= timezone('utc', now()) then return 'read_only'; end if;
  if p_role = 'buyer' then return 'open'; end if;
  select s.chat_free into v_free from public.booking_closure_state s where s.booking_id = p_booking_id;
  return case when coalesce(v_free, false) then 'free' else 'templated' end;
end;
$$;
revoke all on function public.booking_chat_rule(uuid, text) from public, anon, authenticated;
grant execute on function public.booking_chat_rule(uuid, text) to service_role;

-- Internal: the latest admin decision on a booking ----------------------------------------------------------
create or replace function public.booking_decided_at(p_booking_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select max(t) from (
    select vc.decided_at as t from public.visit_cases vc where vc.booking_id = p_booking_id
    union all
    select c.decided_at from public.claims c where c.booking_id = p_booking_id
  ) x;
$$;
revoke all on function public.booking_decided_at(uuid) from public, anon, authenticated;
grant execute on function public.booking_decided_at(uuid) to service_role;

-- The page's answer -------------------------------------------------------------------------------------------
create or replace function public.booking_closure_summary(p_booking_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  b        public.bookings;
  v_role   text;
  v_info   jsonb;
  v_paid   integer;
  v_ref    integer;
  v_inflight boolean;
  v_review boolean;
  v_money  text;
  v_decided timestamptz;
  v_start  timestamptz;
  v_appeal public.booking_appeals;
  v_rule   text;
  v_state  public.booking_closure_state;
  v_out    jsonb;
  v_receipts jsonb;
  v_net    integer;
  v_owed   integer;
  v_frozen boolean;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking_id;
  if not found then raise exception 'not_authorised' using errcode = '42501'; end if;
  v_role := case when b.buyer_user_id = v_uid then 'buyer'
                 when b.vendor_user_id = v_uid then 'vendor' end;
  if v_role is null then raise exception 'not_authorised' using errcode = '42501'; end if;

  v_info := public.booking_close_info(p_booking_id);
  if not coalesce((v_info->>'closed')::boolean, false) then
    return jsonb_build_object('closed', false, 'role', v_role);
  end if;

  v_review := exists (select 1 from public.visit_cases vc where vc.booking_id = b.id and vc.status = 'open')
           or exists (select 1 from public.claims c
                       where c.booking_id = b.id and c.kind = 'dispute' and c.status in ('open', 'under_review'));
  v_decided := public.booking_decided_at(p_booking_id);
  v_start := coalesce(v_decided, (v_info->>'closed_at')::timestamptz);
  select * into v_appeal from public.booking_appeals where booking_id = b.id;
  v_rule := public.booking_chat_rule(p_booking_id, v_role);
  select * into v_state from public.booking_closure_state where booking_id = b.id;

  v_out := jsonb_build_object(
    'closed', true, 'role', v_role,
    'stage', b.current_stage,
    'closed_at', v_info->'closed_at',
    'cancelled_by', v_info->>'side',
    'reason', v_info->>'reason',
    'under_review', v_review,
    'decided_at', v_decided,
    'appeal', jsonb_build_object(
      'sent', v_appeal.id is not null,
      'open', coalesce(v_appeal.status = 'open', false),
      'kind', case when v_decided is null then 'review' else 'appeal' end,
      'available', v_appeal.id is null and not v_review
                   and v_start + interval '7 days' > timezone('utc', now()),
      'until', v_start + interval '7 days'),
    'chat', jsonb_build_object(
      'rule', v_rule,
      'can_propose', v_role = 'vendor' and v_rule = 'templated' and (v_info->>'side') = 'buyer'
                     and v_state.proposal_sent_at is null,
      'proposal_sent', v_state.proposal_sent_at is not null,
      'can_opt_in', v_role = 'buyer' and (v_info->>'side') = 'vendor' and v_rule = 'open',
      'opted_in', coalesce(v_state.chat_free, false)));

  if v_role = 'buyer' then
    select coalesce(sum(p.amount_minor), 0)::integer into v_paid
      from public.payments p
     where p.status in ('paid', 'partially_refunded', 'refunded')
       and (p.booking_id = b.id or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id));
    select coalesce(sum(r.amount_minor) filter (where r.status = 'succeeded'), 0)::integer,
           coalesce(bool_or(r.status in ('pending', 'processing')), false)
      into v_ref, v_inflight
      from public.refunds r join public.payments p on p.id = r.payment_id
     where (p.booking_id = b.id or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id));
    v_money := case
      when v_paid = 0 then 'no_payment'
      when v_review then 'under_review'
      when v_inflight then 'refund_on_its_way'
      when v_ref >= v_paid then 'refunded_full'
      when v_ref > 0 then 'refunded_part'
      else 'no_refund_due' end;
    select coalesce(jsonb_agg(jsonb_build_object(
             'payment_id', p.id,
             'receipt_number', p.receipt_number,
             'label', case p.purpose when 'inspection_fee' then 'Inspection fee'
                                     when 'inspection_balance' then 'Job balance'
                                     when 'job_balance' then 'Job balance'
                                     when 'change_order' then 'Extra work'
                                     else 'Payment' end,
             'amount_minor', p.amount_minor,
             'credit_notes', coalesce((select jsonb_agg(jsonb_build_object(
                                 'number', r.credit_note_number, 'amount_minor', r.amount_minor))
                                from public.refunds r
                               where r.payment_id = p.id and r.status = 'succeeded'
                                 and r.credit_note_number is not null), '[]'::jsonb))
             order by p.created_at), '[]'::jsonb)
      into v_receipts
      from public.payments p
     where p.status in ('paid', 'partially_refunded', 'refunded')
       and (p.booking_id = b.id or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id));
    return v_out || jsonb_build_object('money', jsonb_build_object(
      'state', v_money, 'paid_minor', v_paid, 'refunded_minor', v_ref), 'receipts', v_receipts);
  end if;

  -- The vendor sees only their own figure.
  select coalesce(sum(po.amount_minor) filter (where po.status = 'paid'), 0)::integer,
         coalesce(sum(po.amount_minor) filter (where po.status in ('pending', 'processing')), 0)::integer,
         coalesce(bool_or(po.frozen) filter (where po.status in ('pending', 'processing')), false)
    into v_net, v_owed, v_frozen
    from public.payouts po where po.booking_id = b.id;
  v_money := case
    when v_net > 0 then 'paid'
    when v_review or v_frozen then 'frozen'
    when v_owed > 0 then 'waiting'
    else 'nothing_owed' end;
  return v_out || jsonb_build_object('money', jsonb_build_object(
    'state', v_money, 'net_minor', case when v_net > 0 then v_net else v_owed end));
end;
$$;
revoke all on function public.booking_closure_summary(uuid) from public, anon;
grant execute on function public.booking_closure_summary(uuid) to authenticated;

-- Chat: lock the send when the rule says so -----------------------------------------------------------------
alter function public.conversation_send(uuid, text, text, text) rename to conversation_send_pre22;
revoke all on function public.conversation_send_pre22(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_send_pre22(uuid, text, text, text) to service_role;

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
  v_uid  uuid := auth.uid();
  c      public.conversations;
  b      public.bookings;
  v_role text;
  v_rule text;
begin
  if v_uid is not null and not public.is_admin() then
    select * into c from public.conversations where id = p_conversation_id;
    if found and c.kind = 'buyer_vendor' and c.request_id is not null then
      select bk.* into b
        from public.bookings bk join public.missions m on m.id = bk.mission_id
       where m.request_id = c.request_id
         and exists (select 1 from public.conversation_participants cp
                      where cp.conversation_id = c.id and cp.vendor_profile_id = bk.vendor_profile_id and cp.role = 'vendor')
       order by bk.created_at desc limit 1;
      if found then
        v_role := case when b.buyer_user_id = v_uid then 'buyer'
                       when b.vendor_user_id = v_uid then 'vendor' end;
        if v_role is not null then
          v_rule := public.booking_chat_rule(b.id, v_role);
          if v_rule = 'locked' then raise exception 'chat_locked' using errcode = '22023'; end if;
          if v_rule = 'read_only' then raise exception 'chat_closed' using errcode = '22023'; end if;
          if v_rule = 'templated' then raise exception 'chat_restricted' using errcode = '22023'; end if;
        end if;
      end if;
    end if;
  end if;
  return public.conversation_send_pre22(p_conversation_id, p_body, p_channel, p_sender_role);
end;
$$;
revoke all on function public.conversation_send(uuid, text, text, text) from public, anon;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;

-- The vendor's one ready-made message after the buyer cancelled -------------------------------------------------
create or replace function public.booking_propose_new_time(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  b      public.bookings;
  v_req  uuid;
  v_info jsonb;
  v_conv uuid;
begin
  select * into b from public.bookings where id = p_booking_id;
  if not found or b.vendor_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_info := public.booking_close_info(p_booking_id);
  if not coalesce((v_info->>'closed')::boolean, false) or (v_info->>'side') <> 'buyer'
     or public.booking_chat_rule(p_booking_id, 'vendor') <> 'templated' then
    raise exception 'not_allowed' using errcode = '22023';
  end if;
  if exists (select 1 from public.booking_closure_state s where s.booking_id = p_booking_id and s.proposal_sent_at is not null) then
    raise exception 'already_sent' using errcode = '22023';
  end if;
  select m.request_id into v_req from public.missions m where m.id = b.mission_id;
  v_conv := (public.conversation_ensure_buyer_vendor(v_req, b.vendor_profile_id)->>'conversation_id')::uuid;
  insert into public.booking_closure_state (booking_id, proposal_sent_at)
  values (p_booking_id, timezone('utc', now()))
  on conflict (booking_id) do update set proposal_sent_at = excluded.proposal_sent_at;
  perform public.conversation_send_pre22(
    v_conv, 'I am free to do this visit at another time. Tell me here if you would like to book again.', 'in_app', null);
  return jsonb_build_object('ok', true, 'conversation_id', v_conv);
end;
$$;
revoke all on function public.booking_propose_new_time(uuid) from public, anon;
grant execute on function public.booking_propose_new_time(uuid) to authenticated;

-- The buyer opts in to free chat after the vendor cancelled ---------------------------------------------------
create or replace function public.booking_set_chat_free(p_booking_id uuid, p_free boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b      public.bookings;
  v_info jsonb;
begin
  select * into b from public.bookings where id = p_booking_id;
  if not found or b.buyer_user_id is distinct from auth.uid() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_info := public.booking_close_info(p_booking_id);
  if not coalesce((v_info->>'closed')::boolean, false) or (v_info->>'side') <> 'vendor'
     or public.booking_chat_rule(p_booking_id, 'buyer') <> 'open' then
    raise exception 'not_allowed' using errcode = '22023';
  end if;
  insert into public.booking_closure_state (booking_id, chat_free, chat_free_at)
  values (p_booking_id, coalesce(p_free, false), timezone('utc', now()))
  on conflict (booking_id) do update set chat_free = excluded.chat_free, chat_free_at = excluded.chat_free_at;
  return jsonb_build_object('ok', true, 'chat_free', coalesce(p_free, false));
end;
$$;
revoke all on function public.booking_set_chat_free(uuid, boolean) from public, anon;
grant execute on function public.booking_set_chat_free(uuid, boolean) to authenticated;

-- One appeal, for 7 days after an admin decision ------------------------------------------------------------------
create or replace function public.booking_request_appeal(p_booking_id uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  b        public.bookings;
  v_role   text;
  v_decided timestamptz;
  v_start  timestamptz;
  v_id     uuid;
begin
  select * into b from public.bookings where id = p_booking_id;
  v_role := case when found and b.buyer_user_id = v_uid then 'buyer'
                 when found and b.vendor_user_id = v_uid then 'vendor' end;
  if v_role is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_note, ''))) < 10 then
    raise exception 'note_required' using errcode = '22023';
  end if;
  v_decided := public.booking_decided_at(p_booking_id);
  v_start := coalesce(v_decided, (public.booking_close_info(p_booking_id)->>'closed_at')::timestamptz);
  if v_start is null or v_start + interval '7 days' <= timezone('utc', now()) then
    raise exception 'appeal_closed' using errcode = '22023';
  end if;
  if exists (select 1 from public.visit_cases vc where vc.booking_id = p_booking_id and vc.status = 'open')
     or exists (select 1 from public.claims c where c.booking_id = p_booking_id and c.kind = 'dispute' and c.status in ('open', 'under_review')) then
    raise exception 'appeal_closed' using errcode = '22023';
  end if;
  if exists (select 1 from public.booking_appeals a where a.booking_id = p_booking_id) then
    raise exception 'already_appealed' using errcode = '22023';
  end if;
  insert into public.booking_appeals (booking_id, appealed_by, by_role, note)
  values (p_booking_id, v_uid, v_role, left(btrim(p_note), 1000))
  returning id into v_id;
  perform public.notify_admins(
    'system', 'An appeal or review request was sent on a closed booking',
    'A ' || v_role || case when v_decided is null then ' asked for a review of a closed booking.' else ' appealed an admin decision.' end || ' Review it in Disputes.',
    'booking', b.id::text, '/admin/disputes/', 'appeal_open:' || v_id::text, 'all', null, 'admin_operations');
  return jsonb_build_object('ok', true, 'appeal_id', v_id);
end;
$$;
revoke all on function public.booking_request_appeal(uuid, text) from public, anon;
grant execute on function public.booking_request_appeal(uuid, text) to authenticated;

-- Admin: list and close appeals ---------------------------------------------------------------------------------------
create or replace function public.admin_list_booking_appeals(p_status text default 'open')
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'permission_denied' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id, 'booking_id', a.booking_id, 'by_role', a.by_role, 'note', a.note,
      'status', a.status, 'outcome', a.outcome, 'decision_note', a.decision_note,
      'created_at', a.created_at, 'decided_at', a.decided_at,
      'closed_reason', public.booking_close_info(a.booking_id)->>'reason',
      'decided_on', public.booking_decided_at(a.booking_id)) order by a.created_at desc)
    from public.booking_appeals a
    where p_status is null or p_status = 'all' or a.status = p_status), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_booking_appeals(text) from public, anon;
grant execute on function public.admin_list_booking_appeals(text) to authenticated;

create or replace function public.admin_close_booking_appeal(p_appeal_id uuid, p_outcome text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  a     public.booking_appeals;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_outcome not in ('changed', 'unchanged') then
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_note, ''))) < 10 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into a from public.booking_appeals where id = p_appeal_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if a.status = 'closed' then return jsonb_build_object('ok', true, 'idempotent', true); end if;
  update public.booking_appeals
     set status = 'closed', outcome = p_outcome, decision_note = left(btrim(p_note), 500),
         decided_by = v_uid, decided_at = timezone('utc', now())
   where id = a.id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (v_uid::text, 'booking_appeal_closed', 'booking_appeals', a.id,
          jsonb_build_object('booking_id', a.booking_id, 'outcome', p_outcome, 'note', left(btrim(p_note), 500)));
  perform public.notify(a.appealed_by::text, a.by_role, 'booking_appeal_decided',
    jsonb_build_object('booking_id', a.booking_id), null, 'appeal_decided:' || a.id::text, a.booking_id::text, null);
  return jsonb_build_object('ok', true, 'outcome', p_outcome);
end;
$$;
revoke all on function public.admin_close_booking_appeal(uuid, text, text) from public, anon;
grant execute on function public.admin_close_booking_appeal(uuid, text, text) to authenticated;
