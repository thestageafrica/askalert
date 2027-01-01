-- Undoes 20261211000557_account_notices.sql. Notices already written stay.

CREATE OR REPLACE FUNCTION public.account_tell(p_user uuid, p_title text, p_body text, p_key text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_mode text := case when exists (select 1 from public.vendor_profiles where user_id = p_user) then 'vendor' else 'buyer' end;
begin
  -- While the switch is off nothing has changed for the person, so nothing is said.
  if not public.feature_on('account_enforcement') then return; end if;
  perform public.notify(p_user::text, v_mode, 'account.notice', jsonb_build_object('title', p_title, 'body', p_body), case v_mode when 'vendor' then '/vendor/account/' else '/app/account/' end, p_key);
  insert into public.plan_notices (user_id, mode, kind, dedupe_key, title, body, path, email_status)
  values (p_user, v_mode, 'account', p_key, p_title, p_body, case v_mode when 'vendor' then '/vendor/account/' else '/app/account/' end, 'queued') on conflict (dedupe_key) do nothing;
  -- The answer to an appeal also goes to WhatsApp, only inside the 24 hours after the person's own message.
  if p_key like 'appeal_done:%' then perform public.club_whatsapp_in_window(p_user, p_title || '. ' || p_body, p_key, null); end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.my_appeal_send(p_case uuid, p_body text, p_photos text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid(); v_body text := btrim(coalesce(p_body, '')); v_photos text[] := coalesce(p_photos, '{}'); v_id uuid; p text;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not exists (select 1 from public.account_states where user_id = v_uid and case_id = p_case and (until is null or until > now()))
     and not exists (select 1 from public.account_restrictions where user_id = v_uid and case_id = p_case and lifted_at is null and until > now()) then
    raise exception 'case_closed' using errcode = '22023';
  end if;
  if length(v_body) not between 10 and public.usage_setting('appeal_text_max', 1000) then raise exception 'appeal_length' using errcode = '22023'; end if;
  if cardinality(v_photos) > public.usage_setting('appeal_photos_max', 3) then raise exception 'appeal_photos' using errcode = '22023'; end if;
  foreach p in array v_photos loop
    if p !~ ('^' || v_uid::text || '/[0-9a-f-]{36}\.(jpg|png|webp)$') then raise exception 'appeal_photos' using errcode = '22023'; end if;
  end loop;
  insert into public.account_appeals (case_id, user_id, body, photos) values (p_case, v_uid, v_body, v_photos) on conflict (case_id) do nothing returning id into v_id;
  if v_id is null then raise exception 'appeal_exists' using errcode = '22023'; end if;
  perform public.notify_admins(p_type => 'system', p_title => 'A new appeal', p_body => 'Someone asked us to look again at an action on their account.', p_deep_link => '/appeals/',
    p_dedupe_key => 'appeal:' || v_id::text, p_audience => 'role', p_audience_role => 'admin_support');
  return jsonb_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_decide_appeal(p_appeal uuid, p_overturn boolean, p_answer text, p_note text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.account_appeals; c public.account_actions; v_answer text := left(btrim(coalesce(p_answer, '')), 500);
begin
  perform public.account_staff_check(null, 'any', null);
  select * into a from public.account_appeals where id = p_appeal for update;
  if a.id is null then raise exception 'appeal_not_found' using errcode = '22023'; end if;
  select * into c from public.account_actions where id = a.case_id;
  perform public.account_staff_check(a.user_id, case when c.action = 'ban' then 'ban' else 'restore' end, null);
  if a.status <> 'open' then raise exception 'appeal_closed' using errcode = '22023'; end if;
  if length(v_answer) < 10 then raise exception 'answer_required' using errcode = '22023'; end if;
  update public.account_appeals set status = case when p_overturn then 'overturned' else 'upheld' end, decided_by = auth.uid(), decided_at = now(), answer = v_answer where id = a.id;
  if p_overturn then
    if c.action = 'restrict' then
      update public.account_restrictions set lifted_at = now(), lifted_by = auth.uid() where case_id = a.case_id and lifted_at is null;
    else
      delete from public.account_states where user_id = a.user_id and case_id = a.case_id;
    end if;
  end if;
  perform public.account_act(a.user_id, case when p_overturn then 'appeal_overturned' else 'appeal_upheld' end, c.features, 'appeal', p_note, '', null, auth.uid());
  perform public.account_tell(a.user_id, case when p_overturn then 'We changed our decision' else 'We looked at your appeal' end, v_answer, 'appeal_done:' || a.id);
  return jsonb_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_account_payouts(p_user_id uuid, p_open boolean, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.account_staff_check(p_user_id, 'payouts', null);
  if length(btrim(coalesce(p_note, ''))) < 5 then raise exception 'note_required' using errcode = '22023'; end if;
  update public.account_states set payouts_open = coalesce(p_open, false) where user_id = p_user_id;
  if not found then raise exception 'nothing_to_restore' using errcode = '22023'; end if;
  perform public.account_act(p_user_id, case when p_open then 'payouts_open' else 'payouts_wait' end, '{}', 'other', p_note, '', null, auth.uid());
  return jsonb_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_release_verified_phone(p_user_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_active public.verified_phones;
  v_vp_id uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if char_length(v_reason) < 5 or char_length(v_reason) > 500 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  select * into v_active
  from public.verified_phones
  where user_id = p_user_id
    and released_at is null
  for update;

  if not found then
    raise exception 'no_active_verified_phone' using errcode = 'P0002';
  end if;

  update public.verified_phones
     set released_at = timezone('utc', now()),
         released_by = auth.uid(),
         release_reason = v_reason
   where id = v_active.id;

  update public.profiles
     set phone_e164 = null,
         phone_verified_at = null
   where id = p_user_id;

  update public.whatsapp_identities
     set user_id = null
   where user_id = p_user_id
     and phone_e164 = v_active.phone_e164;

  select id into v_vp_id from public.vendor_profiles where user_id = p_user_id limit 1;
  if v_vp_id is not null then
    delete from public.vendor_whatsapp_links where vendor_profile_id = v_vp_id;
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'admin_release_verified_phone',
    'verified_phones',
    v_active.id,
    jsonb_build_object(
      'user_id', p_user_id,
      'last4', public.wa_last4(v_active.phone_e164),
      'reason', v_reason
    )
  );

  return jsonb_build_object('released', true, 'id', v_active.id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_verify_club_business(p_user_id uuid, p_verified boolean, p_max_units integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.club_staff(array['admin_super', 'admin_operations']);
  if length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  update public.club_business set verified = coalesce(p_verified, false),
         max_units = case when p_verified then p_max_units end where user_id = p_user_id;
  if not found then
    raise exception 'business_not_found' using errcode = '22023';
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_business_checked', 'club_business', p_user_id,
          jsonb_build_object('verified', p_verified, 'max_units', p_max_units));
  return jsonb_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_set_user_role_status(p_user_id uuid, p_role text, p_status text, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_event_key text;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_role not in ('buyer', 'vendor') then
    raise exception 'Staff roles are changed on the Staff page' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Reason is required';
  end if;
  if p_status not in ('active', 'pending', 'suspended') then
    raise exception 'Invalid status';
  end if;

  update public.user_roles
     set status = p_status, updated_at = timezone('utc', now())
   where user_id = p_user_id and role = p_role;

  if not found then
    insert into public.user_roles (user_id, role, status)
    values (p_user_id, p_role, p_status);
  end if;

  perform public.admin_write_audit(
    'user.role_status', 'user_roles', p_user_id::text,
    jsonb_build_object('role', p_role, 'status', p_status, 'reason', p_reason)
  );

  -- Notify (event 6): mode derives from role
  v_event_key := case p_status
    when 'suspended' then 'admin.suspend_user'
    when 'active'    then 'admin.unsuspend_user'
    else null
  end;

  if v_event_key is not null then
    perform public.notify(
      p_user_id    := p_user_id::text,
      p_mode       := case when p_role = 'vendor' then 'vendor' else 'buyer' end,
      p_event_key  := v_event_key,
      p_params     := '{}'::jsonb,
      p_dedupe_key := v_event_key || ':' || p_user_id::text || ':' || p_role || ':' ||
                      to_char(timezone('utc', now()), 'YYYY-MM-DD-HH24')
    );
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.staff_set_role(p_actor uuid, p_user_id uuid, p_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_old text;
  v_status text;
begin
  -- One change at a time, so two super admins cannot remove each other at once.
  perform pg_advisory_xact_lock(hashtext('staff_admin'));
  perform public.staff_actor_check(p_actor);
  if p_user_id = p_actor then return jsonb_build_object('ok', false, 'reason', 'not_yourself'); end if;
  if p_role not in ('admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly', 'admin_content_writer') then
    return jsonb_build_object('ok', false, 'reason', 'bad_role');
  end if;
  select role, status into v_old, v_status from public.user_roles
   where user_id = p_user_id and role in ('admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly', 'admin_content_writer')
   order by (status = 'active') desc, array_position(array['admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly', 'admin_content_writer'], role)
   limit 1;
  if v_old is null then return jsonb_build_object('ok', false, 'reason', 'not_staff'); end if;
  if p_role <> 'admin_super' and public.staff_is_last_super(p_user_id) then
    return jsonb_build_object('ok', false, 'reason', 'last_super');
  end if;
  delete from public.user_roles where user_id = p_user_id and role like 'admin\_%' and role <> p_role;
  insert into public.user_roles (user_id, role, status) values (p_user_id, p_role, v_status)
  on conflict (user_id, role) do update set status = v_status, updated_at = timezone('utc', now());
  perform public.staff_audit(p_actor, 'staff.role_changed', 'user_roles', p_user_id, jsonb_build_object('from', v_old, 'to', p_role));
  return jsonb_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.staff_set_active(p_actor uuid, p_user_id uuid, p_active boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform pg_advisory_xact_lock(hashtext('staff_admin'));
  perform public.staff_actor_check(p_actor);
  if p_user_id = p_actor then return jsonb_build_object('ok', false, 'reason', 'not_yourself'); end if;
  if not p_active and public.staff_is_last_super(p_user_id) then
    return jsonb_build_object('ok', false, 'reason', 'last_super');
  end if;
  update public.user_roles set status = case when p_active then 'active' else 'suspended' end, updated_at = timezone('utc', now())
   where user_id = p_user_id and role in ('admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly', 'admin_content_writer');
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_staff'); end if;
  if not p_active then
    perform public.account_revoke_access(p_user_id);
  end if;
  perform public.staff_audit(p_actor, case when p_active then 'staff.reactivated' else 'staff.deactivated' end,
    'user_roles', p_user_id, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_page_opened(p_page text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_page is null or p_page not in ('/requests', '/bookings', '/users') then raise exception 'invalid_page' using errcode = '22023'; end if;
  insert into public.admin_page_seen (user_id, page) values (auth.uid(), p_page)
  on conflict (user_id, page) do update set seen_at = timezone('utc', now());
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_menu_counts()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := timezone('utc', now());
  v_desk boolean := public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  v_money boolean := public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance', 'admin_readonly']);
  v_waiting jsonb := '{}'::jsonb;
  v_fresh jsonb := '{}'::jsonb;
  v_tabs jsonb := '{}'::jsonb;
begin
  if not (v_desk or v_money) then raise exception 'permission_denied' using errcode = '42501'; end if;

  -- Support messages follow the same rule as the inbox: finance counts only those about money.
  v_tabs := jsonb_build_object('inbox', (
    select count(*) from public.support_desk d
      left join public.support_tickets t on t.id = d.ticket_id
      left join public.claims c on c.id = d.claim_id
     where d.waiting_since is not null
       and (t.status in ('open', 'in_progress') or c.status in ('open', 'under_review'))
       and public.support_staff_sees(case when d.ticket_id is null then 'claim' else 'ticket' end, coalesce(d.ticket_id, d.claim_id))));

  if v_money then
    v_waiting := v_waiting || jsonb_build_object(
      '/payments', (select count(distinct r.payment_id) from public.refunds r where r.status = 'processing'),
      '/payouts', (select count(*) from public.payouts p where p.status = 'failed'
                      or (p.status = 'pending' and not p.frozen and p.carried_by is null and p.eligible_at <= v_now))
                + case when v_desk then (select count(*) from public.vendor_bank_checks b where b.status = 'pending_review') else 0 end);
  end if;

  if v_desk then
    v_tabs := v_tabs || jsonb_build_object(
      'issues', (select count(*) from public.claims c where c.booking_id is not null and c.status in ('open', 'under_review')),
      'claims', (select count(*) from public.claims c where c.booking_id is null and c.status in ('open', 'under_review')),
      'money', (select count(*) from public.job_price_cases c where c.status = 'open')
             + (select count(*) from public.refund_requests q where q.status = 'pending')
             + (select count(*) from public.chat_payment_flags f where f.status = 'open'),
      'visits', (select count(*) from public.visit_cases c where c.status = 'open'),
      'appeals', (select count(*) from public.booking_appeals a where a.status = 'open'),
      'chat-reports', (select count(*) from public.conversation_abuse_reports r where r.status = 'open'),
      'mistakes', (select count(*) from public.chat_mistake_reports r where r.status = 'open'));
    v_waiting := v_waiting || jsonb_build_object(
      '/vendors', (select count(*) from public.vendor_profiles p where p.status::text = 'pending_review'),
      '/avatars', (select count(*) from public.profile_avatars a where a.status = 'needs_review'),
      '/visit-photos', (select count(*) from public.visit_safety_checks c where c.status = 'buyer_rejected' and c.report_reviewed_at is null)
                     + (select count(*) from public.visit_safety_checks c join public.bookings b on b.id = c.booking_id
                         where c.status in ('awaiting_review', 'not_scanned') and c.deleted_at is null and b.current_stage in ('visit', 'service')),
      '/messages-review', (select count(*) from public.moderation_reviews r where r.state = 'needs_person'),
      '/media-checks', (select count(*) from public.chat_attachments a where a.status in ('review', 'not_scanned') and a.message_id is not null and a.removed_at is null)
                     + (select count(*) from public.message_media m where m.check_status in ('review', 'not_scanned') and m.status = 'stored')
                     + (select count(*) from public.vendor_portfolio i where i.status in ('review', 'not_scanned') and i.removed_at is null),
      '/ratings', (select count(*) from public.reviews rv where rv.checked_at is null and rv.hidden_at is null
                     and exists (select 1 from public.claims c where c.booking_id = rv.booking_id)),
      '/club', (select count(*) from public.club_product_requests q where q.status = 'new') + (select count(*) from public.club_claims c where c.status = 'open'),
      '/plug', (select count(*) from public.plug_reviews r where r.status = 'OPEN'),
      '/supply', (select count(*) from public.recruit_tasks t where t.status = 'open' and t.owner is null));
    if public.feature_on('manual_match_enabled') and public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
      v_tabs := v_tabs || jsonb_build_object('match', (select count(*) from public.manual_matches m join public.supply_waiting() w on w.request_id = m.request_id where m.first_match_at is null));
    end if;
    v_fresh := jsonb_build_object(
      '/requests', (select count(*) from public.requests r where r.created_at > coalesce((select s.seen_at from public.admin_page_seen s where s.user_id = auth.uid() and s.page = '/requests'), v_now - interval '1 day')),
      '/bookings', (select count(*) from public.bookings b where b.created_at > coalesce((select s.seen_at from public.admin_page_seen s where s.user_id = auth.uid() and s.page = '/bookings'), v_now - interval '1 day')),
      '/users', (select count(*) from public.profiles p where p.created_at > coalesce((select s.seen_at from public.admin_page_seen s where s.user_id = auth.uid() and s.page = '/users'), v_now - interval '1 day')));
  end if;

  -- A dispute has a claim and an inbox row. The menu number counts it once: tickets from the inbox, claims from their own desks.
  v_waiting := v_waiting || jsonb_build_object('/disputes', case when v_desk then
      (select count(*) from public.support_desk d join public.support_tickets t on t.id = d.ticket_id where d.waiting_since is not null and t.status in ('open', 'in_progress'))
      + (select coalesce(sum(e.value::text::integer), 0) from jsonb_each(v_tabs - 'inbox' - 'match') e)
    else (v_tabs ->> 'inbox')::integer end);
  return jsonb_build_object('waiting', v_waiting, 'fresh', v_fresh, 'disputes', v_tabs);
end;
$function$;

delete from public.admin_page_seen where page = '/appeals';
alter table public.admin_page_seen drop constraint admin_page_seen_page_check;
alter table public.admin_page_seen add constraint admin_page_seen_page_check check (page in ('/requests', '/bookings', '/users'));
drop function public.account_note(uuid, text, text, text);
drop function public.staff_note(uuid, text, text, text, text);
drop function public.account_bells(uuid);

notify pgrst, 'reload schema';
