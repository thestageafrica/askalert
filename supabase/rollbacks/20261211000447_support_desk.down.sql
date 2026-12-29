-- Rollback of 20261211000447_support_desk.sql. Notes, ratings and assignments are dropped with their tables; messages and cases stay.

delete from public.push_event_allowlist where key = 'vendor_support_reply';
drop trigger if exists support_desk_open on public.support_tickets;
drop trigger if exists support_desk_open on public.claims;
drop trigger if exists support_desk_message on public.case_messages;
drop trigger if exists support_desk_status on public.support_tickets;
drop trigger if exists support_desk_status on public.claims;
drop function if exists public.support_run_timers(timestamptz);
drop function if exists public.admin_support_join(uuid, uuid);
drop function if exists public.admin_support_link(uuid, text, uuid);
drop function if exists public.admin_support_related(uuid);
drop function if exists public.admin_save_ready_reply(uuid, text, text, boolean);
drop function if exists public.admin_support_note(text, uuid, text);
drop function if exists public.admin_support_assign(text, uuid, uuid);
drop function if exists public.admin_support_queue(text, text, text, text, text, integer, text);
drop function if exists public.support_audit(text, text, uuid, jsonb);
drop function if exists public.support_rate(text, uuid, integer, text);
drop function if exists public.support_reopen(uuid);
drop function if exists public.support_case_read(text, uuid);
drop function if exists public.submit_support_ticket(text, text, uuid, text, uuid, text, text);
drop function if exists public.support_money_options(text);

CREATE OR REPLACE FUNCTION public.case_json(p_kind text, p_id uuid, p_viewer text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select v || public.dispute_case_extra(p_kind, p_id, p_viewer) || jsonb_build_object(
    'payout_frozen', coalesce((v->>'booking_id') is not null and exists (
      select 1 from public.payouts po
       where po.booking_id = (v->>'booking_id')::uuid and po.status = 'pending' and po.frozen)
      and (v->>'status') in ('open', 'under_review'), false),
    'messages', coalesce((
      select jsonb_agg(m.e || jsonb_build_object('avatar_url', av.url) order by m.ord)
        from jsonb_array_elements(v->'messages') with ordinality as m(e, ord)
        left join lateral (
          select case cm.author_role
                   when 'admin' then (select p.staff_avatar_url from public.profiles p where p.id = cm.author_user_id)
                   else (select a.approved_url from public.profile_avatars a
                          where a.user_id = cm.author_user_id and a.mode = cm.author_role
                            and a.status = 'approved' and a.approved_url is not null
                          order by a.created_at desc limit 1)
                 end as url
            from public.case_messages cm where cm.id = (m.e->>'id')::uuid
        ) av on true), '[]'::jsonb))
  from (select public.case_json_base(p_kind, p_id, p_viewer) as v) x;
$function$;

CREATE OR REPLACE FUNCTION public.submit_support_case(p_mode text, p_type text, p_request_id uuid, p_category text, p_subject text, p_message text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid     uuid := auth.uid();
  v_subject text := btrim(coalesce(p_subject, ''));
  v_message text := btrim(coalesce(p_message, ''));
  v_request public.requests;
  v_vendor  uuid;
  b         public.bookings;
  v_claim   uuid;
  v_ticket  uuid;
  v_other   uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'invalid_mode' using errcode = '22023';
  end if;
  if p_type not in ('dispute', 'support') then
    raise exception 'invalid_type' using errcode = '22023';
  end if;
  if char_length(v_subject) < 3 or char_length(v_subject) > 160 then
    raise exception 'subject_length' using errcode = '22023';
  end if;
  if char_length(v_message) < 10 or char_length(v_message) > 2000 then
    raise exception 'message_length' using errcode = '22023';
  end if;

  if p_request_id is not null then
    select * into v_request from public.requests where id = p_request_id;
    if p_mode = 'buyer' then
      if v_request.id is null or v_request.buyer_user_id is distinct from v_uid then
        raise exception 'request_not_yours' using errcode = '42501';
      end if;
      select bk.* into b from public.bookings bk join public.missions m on m.id = bk.mission_id
       where m.request_id = p_request_id and bk.buyer_user_id = v_uid order by bk.created_at desc limit 1;
      v_vendor := b.vendor_profile_id;
    else
      select bk.* into b from public.bookings bk join public.missions m on m.id = bk.mission_id
       where m.request_id = p_request_id and bk.vendor_user_id = v_uid order by bk.created_at desc limit 1;
      v_vendor := coalesce(b.vendor_profile_id,
        (select l.vendor_profile_id from public.vendor_leads l join public.vendor_profiles vp on vp.id = l.vendor_profile_id
          where l.request_id = p_request_id and vp.user_id = v_uid and l.status <> 'pending_send' limit 1));
      if v_request.id is null or v_vendor is null then
        raise exception 'request_not_yours' using errcode = '42501';
      end if;
    end if;
  end if;

  -- A handful a day is plenty for a real problem.
  if (select count(*) from public.support_tickets t where t.user_id = v_uid and t.created_at > timezone('utc', now()) - interval '1 day')
     + (select count(*) from public.claims c
          where c.created_at > timezone('utc', now()) - interval '1 day'
            and ((p_mode = 'buyer' and c.buyer_user_id = v_uid and c.opened_by_role = 'buyer')
              or (p_mode = 'vendor' and c.vendor_profile_id = v_vendor and c.opened_by_role = 'vendor'))) >= public.usage_setting('support_cases_per_day', 10) then
    raise exception 'too_many_cases' using errcode = '22023';
  end if;

  if p_type = 'support' then
    insert into public.support_tickets (user_id, mode, request_id, category, subject, message)
    values (v_uid, p_mode, p_request_id,
            case when p_category in ('general', 'request', 'payment', 'vendor', 'account') then p_category else 'general' end,
            v_subject, v_message)
    returning id into v_ticket;
    perform public.case_notify_staff(v_ticket, 'A new support message', v_ticket::text);
    return jsonb_build_object('ok', true, 'kind', 'ticket', 'id', v_ticket);
  end if;

  if p_request_id is null then
    raise exception 'request_required' using errcode = '22023';
  end if;
  if exists (select 1 from public.claims c
              where c.kind = 'dispute' and c.status in ('open', 'under_review')
                and ((b.id is not null and c.booking_id = b.id)
                  or (b.id is null and c.request_id = p_request_id and c.opened_by_role = p_mode
                      and ((p_mode = 'buyer' and c.buyer_user_id = v_uid) or (p_mode = 'vendor' and c.vendor_profile_id = v_vendor))))) then
    raise exception 'already_open' using errcode = '22023';
  end if;

  if b.id is not null and b.current_stage is not null and b.current_stage not in ('done', 'cancelled', 'expired', 'disputed') then
    v_claim := (public.booking_dispute(b.id, b.state_version, v_message)->>'claim_id')::uuid;
    update public.claims set request_id = p_request_id, subject = v_subject where id = v_claim;
    return jsonb_build_object('ok', true, 'kind', 'claim', 'id', v_claim, 'payout_frozen', true);
  end if;

  insert into public.claims (request_id, booking_id, buyer_user_id, vendor_profile_id, kind, status, summary, subject, opened_by_role)
  values (p_request_id, b.id, v_request.buyer_user_id, v_vendor, 'dispute', 'open', v_message, v_subject, p_mode)
  returning id into v_claim;
  if b.id is not null then
    update public.payouts set frozen = true where booking_id = b.id and status = 'pending';
    v_other := case when p_mode = 'buyer' then b.vendor_user_id else b.buyer_user_id end;
    perform public.case_notify(v_other, case when p_mode = 'buyer' then 'vendor' else 'buyer' end, v_claim, 'opened:' || v_claim::text);
  end if;
  perform public.case_notify_staff(v_claim, 'A new dispute', v_claim::text);
  return jsonb_build_object('ok', true, 'kind', 'claim', 'id', v_claim, 'payout_frozen', b.id is not null);
end;
$function$;

CREATE OR REPLACE FUNCTION public.support_case_reply(p_kind text, p_id uuid, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid    uuid := auth.uid();
  v_body   text := btrim(coalesce(p_body, ''));
  v_party  text;
  v_admin  boolean;
  c        public.claims;
  t        public.support_tickets;
  v_vendor uuid;
  v_msg    uuid;
begin
  if p_kind not in ('claim', 'ticket') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  if char_length(v_body) < 2 or char_length(v_body) > 2000 then
    raise exception 'message_length' using errcode = '22023';
  end if;
  v_party := public.case_party(p_kind, p_id);
  v_admin := v_party is null and public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']);
  if v_party is null and not v_admin then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  if p_kind = 'claim' then
    select * into c from public.claims where id = p_id for update;
    if c.id is null then
      raise exception 'case_not_found' using errcode = 'P0002';
    end if;
    if not v_admin and c.status not in ('open', 'under_review') then
      raise exception 'case_closed' using errcode = '22023';
    end if;
    if not v_admin and c.evidence_until <= now() then
      raise exception 'evidence_closed' using errcode = '22023';
    end if;
  else
    select * into t from public.support_tickets where id = p_id for update;
    if t.id is null then
      raise exception 'case_not_found' using errcode = 'P0002';
    end if;
    if not v_admin and t.status = 'closed' then
      raise exception 'case_closed' using errcode = '22023';
    end if;
  end if;

  if not v_admin and (select count(*) from public.case_messages m
                       where m.author_user_id = v_uid and m.created_at > timezone('utc', now()) - interval '1 hour') >= public.usage_setting('support_replies_per_hour', 20) then
    raise exception 'too_many_cases' using errcode = '22023';
  end if;

  insert into public.case_messages (claim_id, ticket_id, author_user_id, author_role, body)
  values (c.id, t.id, v_uid, case when v_admin then 'admin' else v_party end, v_body)
  returning id into v_msg;

  if p_kind = 'claim' then
    update public.claims
       set status = case when v_admin and status = 'open' then 'under_review' else status end,
           updated_at = timezone('utc', now())
     where id = c.id;
    select vp.user_id into v_vendor from public.vendor_profiles vp where vp.id = c.vendor_profile_id;
    if v_party is distinct from 'buyer' and (c.booking_id is not null or c.opened_by_role is distinct from 'vendor') then
      perform public.case_notify(c.buyer_user_id, 'buyer', c.id, v_msg::text || ':buyer');
    end if;
    if v_party is distinct from 'vendor' and (c.booking_id is not null or c.opened_by_role = 'vendor') then
      perform public.case_notify(v_vendor, 'vendor', c.id, v_msg::text || ':vendor');
    end if;
  else
    update public.support_tickets
       set status = case when v_admin and status = 'open' then 'in_progress'
                         when not v_admin and status = 'resolved' then 'open'
                         else status end,
           updated_at = timezone('utc', now())
     where id = t.id;
    if v_admin then
      perform public.case_notify(t.user_id, t.mode, t.id, v_msg::text);
    end if;
  end if;

  if not v_admin then
    perform public.case_notify_staff(p_id, 'A new reply on a case', v_msg::text);
  end if;
  return jsonb_build_object('ok', true, 'message_id', v_msg);
end;
$function$;

CREATE OR REPLACE FUNCTION public.process_booking_timers()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.process_booking_timers_pre42();
  perform public.process_visit_photo_timers();
  perform public.dispute_run_timers();
end;
$function$;

drop function if exists public.support_case_extra(text, uuid, text);
drop function if exists public.support_ref(text, uuid);
drop function if exists public.support_reopen_until(public.support_desk);
drop function if exists public.support_due_at(public.support_desk);
drop function if exists public.support_staff_check(text, uuid, text[]);
drop function if exists public.support_staff_sees(text, uuid);
drop function if exists public.support_desk_open();
drop function if exists public.support_desk_message();
drop function if exists public.support_desk_status();
drop table if exists public.support_ready_replies;
drop table if exists public.support_notes;
drop table if exists public.support_desk;

update public.support_tickets set category = 'request' where category = 'booking';
update public.support_tickets set category = 'general' where category = 'other';
alter table public.support_tickets drop constraint support_tickets_category_check;
alter table public.support_tickets add constraint support_tickets_category_check
  check (category in ('general', 'request', 'payment', 'vendor', 'account'));
grant update, delete on public.support_tickets to authenticated;
create policy support_tickets_admin_update on public.support_tickets for update to authenticated using (public.is_admin()) with check (public.is_admin());

delete from public.price_changes where key in ('support_first_reply_hours', 'support_next_reply_hours', 'support_escalate_hours', 'support_reopen_days');
delete from public.price_settings where key in ('support_first_reply_hours', 'support_next_reply_hours', 'support_escalate_hours', 'support_reopen_days');
