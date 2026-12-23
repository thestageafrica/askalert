-- Functions that create a notice, email, push or WhatsApp message: closed to anon and, unless a browser calls them, to signed-in users.
-- Rollback: supabase/rollbacks/20261211000190_lockdown_notification_senders.down.sql

do $lockdown$
declare
  r record;
  v_signed_in constant text[] := array[
  'admin_can_see_notification',
  'admin_cancel_request',
  'admin_close_request_unmet',
  'admin_list_buyer_deliveries',
  'admin_list_notifications',
  'admin_mark_all_notifications_read',
  'admin_mark_notification_read',
  'admin_message_request_buyer',
  'admin_reassign_inspection',
  'admin_set_reminder_wa_policy',
  'admin_whatsapp_reply',
  'admin_whatsapp_send_media',
  'admin_whatsapp_takeover',
  'booking_vendor_send_job_quote',
  'buyer_list_notifications',
  'buyer_mark_all_notifications_read',
  'buyer_mark_notification_read',
  'get_notification_prefs',
  'notification_deep_link',
  'notification_fixed_link',
  'notification_list',
  'notification_mark_all_read',
  'notification_mark_read',
  'notification_unread',
  'ops_requeue_buyer_deliveries',
  'set_notification_pref',
  'set_notification_setting',
  'set_push_events_enabled',
  'vendor_send_quote'
]::text[];
  v_anon constant text[] := array[]::text[];
begin
  for r in
    select p.oid::regprocedure as sig, p.proname, has_function_privilege('service_role', p.oid, 'execute') as service
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname = any(array[
  'admin_can_see_notification',
  'admin_cancel_request',
  'admin_close_request_unmet',
  'admin_list_buyer_deliveries',
  'admin_list_notifications',
  'admin_mark_all_notifications_read',
  'admin_mark_notification_read',
  'admin_message_request_buyer',
  'admin_reassign_inspection',
  'admin_set_reminder_wa_policy',
  'admin_whatsapp_reply',
  'admin_whatsapp_send_media',
  'admin_whatsapp_takeover',
  'booking_vendor_send_job_quote',
  'buyer_list_notifications',
  'buyer_mark_all_notifications_read',
  'buyer_mark_notification_read',
  'desk_check_sla',
  'desk_pending_escalation_emails',
  'enqueue_job',
  'get_notification_prefs',
  'notification_deep_link',
  'notification_fixed_link',
  'notification_group_for',
  'notification_list',
  'notification_mark_all_read',
  'notification_mark_read',
  'notification_unread',
  'notifications_fix_link',
  'notifications_normalize_link',
  'notifications_set_mode',
  'notify',
  'notify_admins',
  'notify_admins_buyer_reply',
  'ops_requeue_buyer_deliveries',
  'request_events_buyer_fanout',
  'set_notification_pref',
  'set_notification_setting',
  'set_push_events_enabled',
  'trg_avatar_needs_review_notify',
  'vendor_event_email_kind',
  'vendor_send_quote',
  'vendor_send_quote_internal',
  'vendor_status_notify',
  'whatsapp_active_chat_on_delivery',
  'whatsapp_outbox_lead_delivery_sync',
  'whatsapp_outbox_shape'
]::text[])
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    if r.service then execute format('grant execute on function %s to service_role', r.sig); end if;
    if r.proname = any(v_signed_in) then execute format('grant execute on function %s to authenticated', r.sig); end if;
    if r.proname = any(v_anon) then execute format('grant execute on function %s to anon', r.sig); end if;
  end loop;
end
$lockdown$;

notify pgrst, 'reload schema';
