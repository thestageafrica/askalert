-- Down for 20261211000299_recorded_staff_reads.sql. Audit entries already written are kept.
create or replace function public.chat_attachment_visible(a public.chat_attachments)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when a.status = 'rejected' or a.status = 'pending' then false
    when a.uploader_user_id = auth.uid() then true
    when a.status = 'clean' then public.conversation_user_is_participant(a.conversation_id)
    when a.status = 'not_scanned' then public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support'])
    else false
  end;
$$;

alter policy message_media_admin_storage_read on storage.objects using (((bucket_id = 'message-media'::text) AND is_admin()));
alter policy avatar_pending_admin_read on storage.objects using (((bucket_id = 'avatars-pending'::text) AND is_admin()));
drop function if exists public.staff_recently_opened_chat(uuid);
drop function if exists public.staff_recently_opened_desk_media(text);
drop function if exists public.staff_recently_opened_photo_queue();

grant select on public.webhook_events to authenticated;
grant select on public.whatsapp_outbox to authenticated;
grant select on public.job_dead_letters to authenticated;

alter policy whatsapp_identities_admin_select on public.whatsapp_identities using (is_admin());
alter policy desk_escalation_emails_admin_select on public.desk_escalation_emails using (is_admin());
alter policy message_media_admin_read on public.message_media using (is_admin());
alter policy buyer_update_deliveries_admin_select on public.buyer_update_deliveries using (is_admin());
alter policy payment_events_admin_select on public.payment_events using (is_admin());
alter policy verified_phones_owner_select on public.verified_phones using (((user_id = auth.uid()) OR is_admin()));
alter policy phone_verification_codes_owner_select on public.phone_verification_codes using (((user_id = auth.uid()) OR is_admin()));
alter policy identity_checks_owner_select on public.identity_checks using (((user_id = auth.uid()) OR is_admin()));
alter policy requests_owner_select on public.requests using (((buyer_user_id = auth.uid()) OR is_admin()));
alter policy support_tickets_owner_select on public.support_tickets using (((user_id = auth.uid()) OR is_admin()));
alter policy vendor_profiles_owner_all on public.vendor_profiles using (((user_id = auth.uid()) OR is_admin()));
alter policy vendor_bank_accounts_read on public.vendor_bank_accounts using ((is_admin() OR (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = vendor_bank_accounts.vendor_profile_id) AND (vp.user_id = auth.uid()))))));
alter policy vendor_bank_checks_read on public.vendor_bank_checks using ((is_admin() OR (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = vendor_bank_checks.vendor_profile_id) AND (vp.user_id = auth.uid()))))));
alter policy vendor_payout_owner_all on public.vendor_payout_details using ((EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = vendor_payout_details.vendor_profile_id) AND ((vp.user_id = auth.uid()) OR is_admin())))));
alter policy vendor_leads_owner_select on public.vendor_leads using ((is_admin() OR (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = vendor_leads.vendor_profile_id) AND (vp.user_id = auth.uid()))))));
alter policy vendor_whatsapp_link_codes_owner_select on public.vendor_whatsapp_link_codes using ((is_admin() OR (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = vendor_whatsapp_link_codes.vendor_profile_id) AND (vp.user_id = auth.uid()))))));
alter policy claims_participant_select on public.claims using ((is_admin() OR ((buyer_user_id = auth.uid()) AND ((booking_id IS NOT NULL) OR (opened_by_role IS DISTINCT FROM 'vendor'::text))) OR (((booking_id IS NOT NULL) OR (opened_by_role = 'vendor'::text)) AND (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = claims.vendor_profile_id) AND (vp.user_id = auth.uid())))))));
alter policy conversation_abuse_reports_select_admin on public.conversation_abuse_reports using ((is_admin() OR (reporter_user_id = auth.uid())));

do $migration$
declare
  r record;
  f record;
  v_auth boolean;
  v_service boolean;
begin
  for r in select p.proname as name, pg_get_function_identity_arguments(p.oid) as id_args
             from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
               'admin_list_users_unrecorded', 'admin_get_user_phone_unrecorded', 'admin_get_vendor_unrecorded', 'admin_list_vendors_unrecorded', 'admin_get_request_unrecorded', 'admin_list_visit_cases_unrecorded', 'admin_list_bank_reviews_unrecorded', 'admin_list_price_cases_unrecorded', 'admin_list_usage_users_unrecorded', 'admin_search_payments_unrecorded', 'admin_payment_page_unrecorded', 'admin_visit_photo_log_unrecorded', 'list_avatar_queue_unrecorded', 'desk_poll_unrecorded', 'desk_thread_messages_unrecorded', 'desk_thread_media_unrecorded', 'admin_request_chat_unrecorded', 'admin_list_buyer_deliveries_unrecorded', 'admin_list_payment_flags_unrecorded', 'admin_list_claims_unrecorded', 'admin_list_support_cases_unrecorded', 'admin_list_booking_disputes_unrecorded', 'admin_list_booking_appeals_unrecorded', 'admin_list_mistake_reports_unrecorded', 'get_booking_vendor_card_unrecorded')
  loop
    select pr.oid into strict f from pg_proc pr
     where pr.pronamespace = 'public'::regnamespace and pr.proname = left(r.name, -11);
    v_auth := has_function_privilege('authenticated', f.oid, 'execute');
    v_service := has_function_privilege('service_role', f.oid, 'execute');
    execute format('drop function public.%I(%s)', left(r.name, -11), r.id_args);
    execute format('alter function public.%I(%s) rename to %I', r.name, r.id_args, left(r.name, -11));
    if v_auth then execute format('grant execute on function public.%I(%s) to authenticated', left(r.name, -11), r.id_args); end if;
    if v_service then execute format('grant execute on function public.%I(%s) to service_role', left(r.name, -11), r.id_args); end if;
  end loop;
end;
$migration$;

drop function if exists public.staff_read_record(text, uuid);
drop index if exists public.audit_log_staff_read_idx;
