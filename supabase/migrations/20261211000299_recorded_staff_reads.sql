-- =============================================================================
-- Staff reads of personal data are recorded: who, which kind of record, which one, when. Never the content.
--  * Each staff function that returned contact details, message text, photos or bank names now records the read in
--    audit_log (action 'staff_read'). The original is renamed <name>_unrecorded and no client role can call it.
--  * The same staff member opening the same record again within 10 minutes is one entry: the desk polls.
--  * Staff can no longer read contact, identity, bank or message rows straight from a table. Owners still can.
--  * WhatsApp media, pending profile photos and chat photos open for staff only after a recorded read.
-- Down: supabase/rollbacks/20261211000299_recorded_staff_reads.down.sql
-- =============================================================================

create index if not exists audit_log_staff_read_idx on public.audit_log (actor, table_name, created_at desc) where action = 'staff_read';

create or replace function public.staff_read_record(p_kind text, p_record_id uuid default null)
returns void language plpgsql volatile security definer set search_path = public as $$
declare
  v_actor text := auth.uid()::text;
begin
  if v_actor is null or not public.is_admin() then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if exists (select 1 from public.audit_log a
              where a.actor = v_actor and a.action = 'staff_read' and a.table_name = p_kind
                and a.record_id is not distinct from p_record_id
                and a.created_at > timezone('utc', now()) - interval '10 minutes') then
    return;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (v_actor, 'staff_read', p_kind, p_record_id, '{}'::jsonb);
end;
$$;
revoke all on function public.staff_read_record(text, uuid) from public, anon, authenticated, service_role;

-- Wraps each read. Safe to run again: a function that already records is left alone.
do $migration$
declare
  r record;
  f record;
  v_names text;
  v_call text;
  v_record text;
  v_guard text;
  v_body text;
  v_auth boolean;
  v_service boolean;
begin
  for r in
    select * from (values
      ('admin_list_users', 'user_contacts', null, true),
      ('admin_get_user_phone', 'user_phone', 'p_user_id', true),
      ('admin_get_vendor', 'vendor_record', 'p_vendor_profile_id', true),
      ('admin_list_vendors', 'vendor_list', null, true),
      ('admin_get_request', 'request_record', 'p_request_id', true),
      ('admin_list_visit_cases', 'visit_case_contacts', null, true),
      ('admin_list_bank_reviews', 'bank_reviews', null, true),
      ('admin_list_price_cases', 'price_cases', null, true),
      ('admin_list_usage_users', 'usage_users', null, true),
      ('admin_search_payments', 'payment_search', null, true),
      ('admin_payment_page', 'payment_record', 'p_payment_id', true),
      ('admin_visit_photo_log', 'visit_photo_log', null, true),
      ('list_avatar_queue', 'profile_photo_queue', null, true),
      ('desk_poll', 'whatsapp_desk', null, true),
      ('desk_thread_messages', 'whatsapp_thread', 'p_thread_id', true),
      ('desk_thread_media', 'whatsapp_media', 'p_thread_id', true),
      ('admin_request_chat', 'request_chat', 'p_request_id', true),
      ('admin_list_buyer_deliveries', 'buyer_messages', 'p_request_id', true),
      ('admin_list_payment_flags', 'payment_flag_messages', null, true),
      ('admin_list_claims', 'claim_texts', null, true),
      ('admin_list_support_cases', 'support_cases', null, true),
      ('admin_list_booking_disputes', 'booking_disputes', null, true),
      ('admin_list_booking_appeals', 'booking_appeals', null, true),
      ('admin_list_mistake_reports', 'chat_mistake_reports', null, true),
      ('get_booking_vendor_card', 'booking_address_card', 'p_booking_id', false)
    ) as t(fn, kind, id_arg, staff_only)
  loop
    select p.oid, p.proretset, p.prosrc, p.pronargs, p.proargnames,
           pg_get_function_arguments(p.oid) as full_args, pg_get_function_identity_arguments(p.oid) as id_args,
           pg_get_function_result(p.oid) as result
      into strict f
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = r.fn;
    continue when f.prosrc like '%staff_read_record(%';

    v_auth := has_function_privilege('authenticated', f.oid, 'execute');
    v_service := has_function_privilege('service_role', f.oid, 'execute');
    -- A later re-creation of the original replaces the copy kept from last time.
    execute format('drop function if exists public.%I(%s)', r.fn || '_unrecorded', f.id_args);
    execute format('alter function public.%I(%s) rename to %I', r.fn, f.id_args, r.fn || '_unrecorded');
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated, service_role', r.fn || '_unrecorded', f.id_args);

    select coalesce(string_agg(format('%I', a.name), ', ' order by a.n), '') into v_names
      from unnest(f.proargnames[1:f.pronargs]) with ordinality a(name, n);
    v_call := format('public.%I(%s)', r.fn || '_unrecorded', v_names);
    v_record := format('perform public.staff_read_record(%L, %s);', r.kind, coalesce(quote_ident(r.id_arg), 'null'));
    -- The original checks the caller's role and raises first; this is the second lock on a staff-only read.
    v_guard := case when r.staff_only
      then 'if not public.is_admin() then raise exception ''permission_denied'' using errcode = ''42501''; end if; ' || v_record
      else 'if public.is_admin() then ' || v_record || ' end if;' end;
    if f.proretset then
      v_body := format('#variable_conflict use_column
begin return query select * from %s; %s end', v_call, v_guard);
    else
      v_body := format('declare v_out %s; begin v_out := %s; %s return v_out; end', f.result, v_call, v_guard);
    end if;
    execute format('create function public.%I(%s) returns %s language plpgsql volatile security definer set search_path = public as %L',
                   r.fn, f.full_args, f.result, v_body);
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated, service_role', r.fn, f.id_args);
    if v_auth then execute format('grant execute on function public.%I(%s) to authenticated', r.fn, f.id_args); end if;
    if v_service then execute format('grant execute on function public.%I(%s) to service_role', r.fn, f.id_args); end if;
  end loop;
end;
$migration$;

-- Direct table reads: the staff branch is taken out. Staff see these rows only through the recorded functions.
alter policy whatsapp_identities_admin_select on public.whatsapp_identities using (false);
alter policy desk_escalation_emails_admin_select on public.desk_escalation_emails using (false);
alter policy message_media_admin_read on public.message_media using (false);
alter policy buyer_update_deliveries_admin_select on public.buyer_update_deliveries using (false);
alter policy payment_events_admin_select on public.payment_events using (false);
alter policy verified_phones_owner_select on public.verified_phones using (((user_id = auth.uid())));
alter policy phone_verification_codes_owner_select on public.phone_verification_codes using (((user_id = auth.uid())));
alter policy identity_checks_owner_select on public.identity_checks using (((user_id = auth.uid())));
alter policy requests_owner_select on public.requests using (((buyer_user_id = auth.uid())));
alter policy support_tickets_owner_select on public.support_tickets using (((user_id = auth.uid())));
alter policy vendor_profiles_owner_all on public.vendor_profiles using (((user_id = auth.uid())));
alter policy vendor_bank_accounts_read on public.vendor_bank_accounts using (((EXISTS ( SELECT 1
   FROM vendor_profiles vp
  WHERE ((vp.id = vendor_bank_accounts.vendor_profile_id) AND (vp.user_id = auth.uid()))))));
alter policy vendor_bank_checks_read on public.vendor_bank_checks using (((EXISTS ( SELECT 1
   FROM vendor_profiles vp
  WHERE ((vp.id = vendor_bank_checks.vendor_profile_id) AND (vp.user_id = auth.uid()))))));
alter policy vendor_payout_owner_all on public.vendor_payout_details using ((EXISTS ( SELECT 1
   FROM vendor_profiles vp
  WHERE ((vp.id = vendor_payout_details.vendor_profile_id) AND ((vp.user_id = auth.uid()))))));
alter policy vendor_leads_owner_select on public.vendor_leads using (((EXISTS ( SELECT 1
   FROM vendor_profiles vp
  WHERE ((vp.id = vendor_leads.vendor_profile_id) AND (vp.user_id = auth.uid()))))));
alter policy vendor_whatsapp_link_codes_owner_select on public.vendor_whatsapp_link_codes using (((EXISTS ( SELECT 1
   FROM vendor_profiles vp
  WHERE ((vp.id = vendor_whatsapp_link_codes.vendor_profile_id) AND (vp.user_id = auth.uid()))))));
alter policy claims_participant_select on public.claims using ((((buyer_user_id = auth.uid()) AND ((booking_id IS NOT NULL) OR (opened_by_role IS DISTINCT FROM 'vendor'::text))) OR (((booking_id IS NOT NULL) OR (opened_by_role = 'vendor'::text)) AND (EXISTS ( SELECT 1
   FROM vendor_profiles vp
  WHERE ((vp.id = claims.vendor_profile_id) AND (vp.user_id = auth.uid())))))));
alter policy conversation_abuse_reports_select_admin on public.conversation_abuse_reports using (((reporter_user_id = auth.uid())));

-- Raw message copies. The health cards still read the other columns (times and counts).
revoke select on public.webhook_events from anon, authenticated;
grant select (id, source, received_at, created_at, updated_at, processed_at, attempts, last_error_code) on public.webhook_events to authenticated;
revoke select on public.whatsapp_outbox from anon, authenticated;
grant select (id, identity_id, thread_id, message_id, idempotency_key, status, error_code, provider_wamid, created_at, updated_at, lease_owner, lease_expires_at, attempt_count, not_before, notification_event, template_name) on public.whatsapp_outbox to authenticated;
revoke select on public.job_dead_letters from anon, authenticated;
grant select (id, queue_name, job_id, error_code, attempts, created_at, updated_at) on public.job_dead_letters to authenticated;

-- A file opens for staff only shortly after a recorded read that showed it.
create or replace function public.staff_recently_opened_desk_media(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() and exists (
    select 1 from public.message_media mm
      join public.audit_log a on a.record_id = mm.thread_id
     where (mm.storage_path = p_name or mm.thumbnail_path = p_name)
       and a.actor = auth.uid()::text and a.action = 'staff_read' and a.table_name = 'whatsapp_media'
       and a.created_at > timezone('utc', now()) - interval '15 minutes');
$$;
revoke all on function public.staff_recently_opened_desk_media(text) from public, anon;
grant execute on function public.staff_recently_opened_desk_media(text) to authenticated, service_role;

create or replace function public.staff_recently_opened_photo_queue()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() and exists (
    select 1 from public.audit_log a
     where a.actor = auth.uid()::text and a.action = 'staff_read' and a.table_name = 'profile_photo_queue'
       and a.created_at > timezone('utc', now()) - interval '15 minutes');
$$;
revoke all on function public.staff_recently_opened_photo_queue() from public, anon;
grant execute on function public.staff_recently_opened_photo_queue() to authenticated, service_role;

alter policy message_media_admin_storage_read on storage.objects
  using (bucket_id = 'message-media' and public.staff_recently_opened_desk_media(name));
alter policy avatar_pending_admin_read on storage.objects
  using (bucket_id = 'avatars-pending' and public.staff_recently_opened_photo_queue());

create or replace function public.staff_recently_opened_chat(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() and (
    exists (select 1 from public.staff_chat_views v
             where v.staff_id = auth.uid() and v.conversation_id = p_conversation_id
               and v.viewed_at > timezone('utc', now()) - interval '15 minutes')
    or exists (select 1 from public.audit_log a join public.conversations c on c.request_id = a.record_id
                where c.id = p_conversation_id and a.actor = auth.uid()::text and a.action = 'staff_read'
                  and a.table_name = 'request_chat' and a.created_at > timezone('utc', now()) - interval '15 minutes'));
$$;
revoke all on function public.staff_recently_opened_chat(uuid) from public, anon;
grant execute on function public.staff_recently_opened_chat(uuid) to authenticated, service_role;

-- Chat photos: a seat in the chat, or a staff member who has just opened that chat on the record.
create or replace function public.chat_attachment_visible(a public.chat_attachments)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when a.status = 'rejected' or a.status = 'pending' then false
    when a.uploader_user_id = auth.uid() then true
    when a.status = 'clean' then public.conversation_user_has_seat(a.conversation_id)
      or public.staff_recently_opened_chat(a.conversation_id)
    when a.status = 'not_scanned' then public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support'])
      and public.staff_recently_opened_chat(a.conversation_id)
    else false
  end;
$$;
