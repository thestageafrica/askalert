-- =============================================================================
-- Phone numbers may be typed in the chat of a paid and active booking (the rule of migration 220).
--  * Only Nigerian mobile numbers written with digits and ordinary spacing: spaces, hyphens, brackets, 0 or +234.
--    Emails, handles, links and disguised numbers are masked as before, in every chat.
--  * "call me" and "text me" are left as typed when a number is shared with them.
--  * The first time, the chat gets the line "Phone number shared for this booking."
--  * The model checker does not see the allowed number. The staff chat viewer shows it as sent.
--  * Stored messages are not changed. Nothing here logs message text or numbers.
-- Down: supabase/rollbacks/20261211000221_phone_after_payment.down.sql
-- =============================================================================

-- Takes plain phone numbers out of the text, so no mask rule touches them; relay_restore_phones puts them back.
create or replace function public.relay_set_aside_phones(p_text text, out body text, out kept text[])
language plpgsql immutable set search_path = public as $fn$
declare
  open_mark constant text := chr(58100);
  close_mark constant text := chr(58101);
  -- Not part of a link, handle, email or longer number.
  phone constant text := '(^|[^0-9a-z+@._/])((?:\+?234[ \-]?(?:\(0\)[ \-]?)?|\(?0)[789][01][0-9]\)?(?:[ \-]?[0-9]){7})(?![0-9a-z@_]|\.[a-z]|-[0-9])';
  hit text;
  i int;
begin
  body := p_text;
  kept := '{}';
  if body is null or body !~* phone then
    return;
  end if;
  body := regexp_replace(body, phone, '\1' || open_mark || '\2' || close_mark, 'gi');
  -- With a number there to use, asking for the call is fine too.
  body := regexp_replace(body, '\m((?:call|text)\s*me)\M', open_mark || '\1' || close_mark, 'gi');
  for hit in select m[1] from regexp_matches(body, open_mark || '([^' || close_mark || ']*)' || close_mark, 'g') as m loop
    kept := kept || hit;
    i := strpos(body, open_mark || hit || close_mark);
    body := overlay(body placing chr(58200 + cardinality(kept)) from i for char_length(hit) + 2);
  end loop;
end;
$fn$;
revoke all on function public.relay_set_aside_phones(text) from public, anon, authenticated;
grant execute on function public.relay_set_aside_phones(text) to service_role;

create or replace function public.relay_restore_phones(p_text text, p_kept text[])
returns text language plpgsql immutable set search_path = public as $$
declare
  t text := p_text;
begin
  for i in 1 .. coalesce(cardinality(p_kept), 0) loop
    t := replace(t, chr(58200 + i), p_kept[i]);
  end loop;
  return t;
end;
$$;
revoke all on function public.relay_restore_phones(text, text[]) from public, anon, authenticated;
grant execute on function public.relay_restore_phones(text, text[]) to service_role;

create or replace function public.relay_hide_allowed_phones(p_text text)
returns text language plpgsql immutable set search_path = public as $$
declare
  s record;
  t text;
begin
  select * into s from public.relay_set_aside_phones(p_text);
  t := s.body;
  for i in 1 .. coalesce(cardinality(s.kept), 0) loop
    t := replace(t, chr(58200 + i), case when s.kept[i] ~ '[0-9]' then '[booking phone number]' else s.kept[i] end);
  end loop;
  return t;
end;
$$;
revoke all on function public.relay_hide_allowed_phones(text) from public, anon, authenticated;
grant execute on function public.relay_hide_allowed_phones(text) to service_role;

create or replace function public.mask_contact_text_keep_phones(p_text text, p_keep boolean)
returns text language plpgsql immutable set search_path = public as $$
declare
  s record;
begin
  if not p_keep then
    return public.mask_contact_text(p_text);
  end if;
  select * into s from public.relay_set_aside_phones(p_text);
  return public.relay_restore_phones(public.mask_contact_text(s.body), s.kept);
end;
$$;
revoke all on function public.mask_contact_text_keep_phones(text, boolean) from public, anon, authenticated;
grant execute on function public.mask_contact_text_keep_phones(text, boolean) to service_role;

create or replace function public.conversation_hub_mask_body(p_body text)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  t text := p_body;
  refs text[] := '{}';
  hit text;
  i int;
  v_phones text[] := '{}';
begin
  -- Set only by conversation_send, for a chat whose booking is paid and active.
  if coalesce(current_setting('askalert.phone_open', true), '') = 'on' then
    select s.body, s.kept into t, v_phones from public.relay_set_aside_phones(t) s;
  end if;
  for hit in select m[1] from regexp_matches(coalesce(t, ''), '(\y[A-Z]{2,5}-20\d{2}-\d{4,6}\y)', 'g') as m loop
    refs := refs || hit;
    t := overlay(t placing chr(57600 + cardinality(refs)) from strpos(t, hit) for char_length(hit));
  end loop;
  t := public.moderation_mask_by_rules(public.mask_contact_text(public.mask_relay_contacts(t)));
  if cardinality(refs) > 0 then
    for i in 1 .. cardinality(refs) loop
      t := replace(t, chr(57600 + i), refs[i]);
    end loop;
  end if;
  t := public.relay_restore_phones(t, v_phones);
  return jsonb_build_object('body', t, 'filtered', t is distinct from coalesce(p_body, ''));
end;
$$;

create or replace function public.messages_mask_address()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_masked text;
  v_booking uuid;
  v_text text;
  v_kept text[] := '{}';
  v_has_phone boolean := false;
begin
  if new.conversation_id is null or new.body is null or new.sender_role not in ('buyer', 'vendor', 'agent', 'bot') then
    return new;
  end if;
  if not exists (select 1 from public.conversations c where c.id = new.conversation_id and c.kind = 'buyer_vendor') then
    return new;
  end if;
  -- A number already shared stays as stored, even if the booking has ended since.
  if tg_op = 'UPDATE' and new.body is not distinct from old.body and old.flags ? 'phone_shared' then
    return new;
  end if;
  v_booking := public.conversation_paid_booking(new.conversation_id);
  v_text := new.body;
  if v_booking is not null and new.sender_role in ('buyer', 'vendor') then
    select s.body, s.kept into v_text, v_kept from public.relay_set_aside_phones(new.body) s;
    v_has_phone := exists (select 1 from unnest(v_kept) k where k ~ '[0-9]');
  end if;
  v_masked := public.mask_relay_contacts(v_text);
  if v_booking is null then
    v_masked := public.mask_street_address(v_masked);
  end if;
  v_masked := public.relay_restore_phones(v_masked, v_kept);
  if v_has_phone then
    new.flags := coalesce(new.flags, '{}'::jsonb) || jsonb_build_object('phone_shared', v_booking);
  elsif tg_op = 'UPDATE' and new.body is distinct from old.body and new.body <> '' then
    new.flags := new.flags - 'phone_shared';
  end if;
  if v_masked is distinct from new.body then
    new.body := v_masked;
    new.filtered := true;
  end if;
  return new;
end;
$$;
revoke all on function public.messages_mask_address() from public, anon, authenticated;

-- One line in the chat, the first time a number is delivered for this booking. It can never stop the message.
create or replace function public.post_phone_shared_note()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text := new.flags->>'phone_shared';
begin
  if v_key is null or new.conversation_id is null or new.status in ('under_review', 'review_blocked') then
    return new;
  end if;
  begin
    perform pg_advisory_xact_lock(hashtextextended('phone_note:' || new.conversation_id::text, 0));
    if not exists (select 1 from public.messages m where m.conversation_id = new.conversation_id and m.flags->>'phone_note' = v_key) then
      insert into public.messages (conversation_id, sender_role, channel, direction, kind, body, status, flags)
      values (new.conversation_id, 'system', 'app', 'out', 'system', 'Phone number shared for this booking.',
              'sent', jsonb_build_object('hub_channel', 'in_app', 'system', 'phone_note', 'phone_note', v_key));
    end if;
  exception when others then
    raise warning 'phone_note_failed %', sqlstate;
  end;
  return new;
end;
$$;
revoke all on function public.post_phone_shared_note() from public, anon, authenticated;
drop trigger if exists messages_zzz_phone_note on public.messages;
create trigger messages_zzz_phone_note after insert or update of body, status on public.messages
  for each row execute function public.post_phone_shared_note();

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
  v_body text := p_body;
  v_res jsonb;
  v_open boolean := false;
begin
  if exists (select 1 from public.conversations c where c.id = p_conversation_id and c.kind = 'buyer_vendor') then
    v_open := public.conversation_address_unlocked(p_conversation_id);
    if not v_open then
      v_body := public.mask_street_address(p_body);
    end if;
  end if;
  -- Read by conversation_hub_mask_body; set for this send only.
  perform set_config('askalert.phone_open', case when v_open then 'on' else '' end, true);
  v_res := public.conversation_send_pre216(p_conversation_id, v_body, p_channel, p_sender_role);
  perform set_config('askalert.phone_open', '', true);
  if v_body is distinct from p_body and v_res ? 'message_id' then
    update public.messages set filtered = true where id = (v_res->>'message_id')::uuid;
    v_res := v_res || jsonb_build_object('filtered', true);
  end if;
  return v_res;
end;
$$;
revoke all on function public.conversation_send(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;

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
           'body', case when exists (select 1 from public.messages m where m.id = upd.message_id and m.flags ? 'phone_shared')
                        -- Allowed after payment, so the checker does not judge it.
                        then public.relay_hide_allowed_phones(coalesce(held_body, ''))
                        else coalesce(held_body, '') end, 'attempts', attempts, 'mode', mode_at_send)), '[]'::jsonb)
    into v_out from upd;
  return v_out;
end;
$$;

create or replace function public.admin_open_conversation(
  p_conversation_id uuid,
  p_reason_code text,
  p_note text default null,
  p_case_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_note text;
  v_case uuid;
  v_ref text;
  v_buyer text;
  v_vendor text;
  v_rows jsonb;
  v_limit int;
  v_view uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_reason_code is null or p_reason_code not in ('report', 'dispute', 'moderation_flag', 'support_ticket', 'safety_check') then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  -- A safety check has no case behind it, so it needs the note.
  v_note := public.admin_reason_clean(p_note, p_reason_code = 'safety_check');

  select r.request_ref into v_ref
    from public.conversations c left join public.requests r on r.id = c.request_id
   where c.id = p_conversation_id and c.kind = 'buyer_vendor';
  if not found then
    raise exception 'conversation_not_found' using errcode = 'P0002';
  end if;
  if p_reason_code <> 'safety_check' then
    v_case := public.staff_chat_case(p_conversation_id, p_reason_code, p_case_id);
    if v_case is null then
      raise exception 'case_not_found' using errcode = 'P0002';
    end if;
  end if;

  -- One at a time per staff member, so parallel calls cannot pass the limit.
  perform pg_advisory_xact_lock(hashtextextended('staff_chat_view:' || v_uid::text, 0));
  select coalesce((value->>'per_hour')::int, 30) into v_limit from public.app_settings where key = 'staff_chat_view.limit';
  if (select count(*) from public.staff_chat_views
       where staff_id = v_uid and viewed_at > timezone('utc', now()) - interval '1 hour') >= coalesce(v_limit, 30) then
    raise exception 'rate_limited' using errcode = '54000';
  end if;

  -- The same aliases each side sees for the other.
  select case when nullif(btrim(p.display_name), '') is null then 'Buyer'
              else 'Buyer · ' || left(split_part(public.mask_contact_text(p.display_name), ' ', 1), 24) end
    into v_buyer
    from public.conversation_participants cp join public.profiles p on p.id = cp.user_id
   where cp.conversation_id = p_conversation_id and cp.role = 'buyer' limit 1;
  select public.mask_contact_text(coalesce(
           nullif(split_part(coalesce(vp.display_name, ''), ' ', 1), ''), nullif(vp.business_name, ''), 'Vendor'))
    into v_vendor
    from public.conversation_participants cp join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
   where cp.conversation_id = p_conversation_id and cp.role = 'vendor' limit 1;

  select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.seq), '[]'::jsonb) into v_rows
    from (
      select m.id, m.seq, m.sender_role as role,
             public.mask_contact_text_keep_phones(
               case when m.status in ('under_review', 'review_blocked')
                    then coalesce((select mr.held_body from public.moderation_reviews mr where mr.message_id = m.id), '')
                    else coalesce(m.body, '') end,
               -- A number allowed after payment is shown as it was sent.
               coalesce(m.flags ? 'phone_shared', false)) as body,
             m.status, m.filtered, m.created_at as at,
             m.status in ('under_review', 'review_blocked') as not_delivered,
             v.category as flag, k.mark,
             public.chat_message_photos(m.id) as photos
        from public.messages m
        left join public.moderation_verdicts v on v.message_id = m.id and v.category not in ('none', 'error')
        left join public.moderation_verdict_marks k on k.message_id = m.id
       where m.conversation_id = p_conversation_id
       order by m.seq desc
       limit 500
    ) x;

  insert into public.staff_chat_views (staff_id, conversation_id, reason_code, note, case_id, message_count)
  values (v_uid, p_conversation_id, p_reason_code, v_note, v_case, jsonb_array_length(v_rows))
  returning id into v_view;

  return jsonb_build_object(
    'view_id', v_view, 'conversation_id', p_conversation_id, 'request_ref', v_ref,
    'buyer_label', coalesce(v_buyer, 'Buyer'), 'vendor_label', coalesce(v_vendor, 'Vendor'), 'messages', v_rows);
end;
$$;
