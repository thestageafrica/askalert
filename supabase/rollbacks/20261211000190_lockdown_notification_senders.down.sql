-- Rollback of 20261211000190_lockdown_notification_senders. This re-opens what the migration closed.

grant execute on function public.admin_can_see_notification(text,text,uuid) to anon, authenticated;

grant execute on function public.admin_cancel_request(uuid,text) to authenticated;
revoke execute on function public.admin_cancel_request(uuid,text) from anon;

grant execute on function public.admin_close_request_unmet(uuid,text) to authenticated;
revoke execute on function public.admin_close_request_unmet(uuid,text) from anon;

grant execute on function public.admin_list_buyer_deliveries(uuid) to authenticated;
revoke execute on function public.admin_list_buyer_deliveries(uuid) from anon;

grant execute on function public.admin_list_notifications(integer,integer,boolean,text,text) to anon, authenticated;

grant execute on function public.admin_mark_all_notifications_read() to anon, authenticated;

grant execute on function public.admin_mark_notification_read(uuid) to anon, authenticated;

grant execute on function public.admin_message_request_buyer(uuid,text) to authenticated;
revoke execute on function public.admin_message_request_buyer(uuid,text) from anon;

grant execute on function public.admin_reassign_inspection(uuid,uuid,text) to authenticated;
revoke execute on function public.admin_reassign_inspection(uuid,uuid,text) from anon;

grant execute on function public.admin_set_reminder_wa_policy(boolean,integer,text) to authenticated;
revoke execute on function public.admin_set_reminder_wa_policy(boolean,integer,text) from anon;

grant execute on function public.admin_whatsapp_reply(uuid,text) to anon, authenticated;

grant execute on function public.admin_whatsapp_send_media(uuid,text,text,integer,text,text,text) to anon, authenticated;

grant execute on function public.admin_whatsapp_takeover(uuid,boolean,text) to anon, authenticated;

grant execute on function public.booking_vendor_send_job_quote(uuid,integer,jsonb,text) to authenticated;
revoke execute on function public.booking_vendor_send_job_quote(uuid,integer,jsonb,text) from anon;

grant execute on function public.buyer_list_notifications(integer,integer) to authenticated;
revoke execute on function public.buyer_list_notifications(integer,integer) from anon;

grant execute on function public.buyer_mark_all_notifications_read() to authenticated;
revoke execute on function public.buyer_mark_all_notifications_read() from anon;

grant execute on function public.buyer_mark_notification_read(uuid) to authenticated;
revoke execute on function public.buyer_mark_notification_read(uuid) from anon;

grant execute on function public.desk_check_sla() to anon, authenticated;

grant execute on function public.desk_pending_escalation_emails() to anon, authenticated;

grant execute on function public.enqueue_job(jsonb) to anon, authenticated;

grant execute on function public.get_notification_prefs(text) to authenticated;
revoke execute on function public.get_notification_prefs(text) from anon;

grant execute on function public.notification_deep_link(text,text,jsonb) to public, anon, authenticated;

grant execute on function public.notification_fixed_link(text,jsonb) to public, anon, authenticated;

grant execute on function public.notification_group_for(text) to public, anon, authenticated;

grant execute on function public.notification_list(text,integer,integer) to authenticated;
revoke execute on function public.notification_list(text,integer,integer) from anon;

grant execute on function public.notification_mark_all_read(text) to authenticated;
revoke execute on function public.notification_mark_all_read(text) from anon;

grant execute on function public.notification_mark_read(uuid) to authenticated;
revoke execute on function public.notification_mark_read(uuid) from anon;

grant execute on function public.notification_unread(text) to authenticated;
revoke execute on function public.notification_unread(text) from anon;

grant execute on function public.notifications_fix_link() to public, anon, authenticated;

grant execute on function public.notifications_normalize_link() to public, anon, authenticated;

grant execute on function public.notifications_set_mode() to public, anon, authenticated;

grant execute on function public.notify(text,text,text,jsonb,text,text,text,text) to authenticated;
revoke execute on function public.notify(text,text,text,jsonb,text,text,text,text) from anon;

grant execute on function public.notify_admins(text,text,text,text,text,text,text,text,text,text,uuid,timestamp with time zone) to anon, authenticated;

grant execute on function public.notify_admins_buyer_reply() to public, anon, authenticated;

grant execute on function public.ops_requeue_buyer_deliveries(boolean) to authenticated;
revoke execute on function public.ops_requeue_buyer_deliveries(boolean) from anon;

grant execute on function public.request_events_buyer_fanout() to public, anon, authenticated;

grant execute on function public.set_notification_pref(text,text,text,boolean) to authenticated;
revoke execute on function public.set_notification_pref(text,text,text,boolean) from anon;

grant execute on function public.set_notification_setting(text,jsonb) to authenticated;
revoke execute on function public.set_notification_setting(text,jsonb) from anon;

grant execute on function public.set_push_events_enabled(boolean) to authenticated;
revoke execute on function public.set_push_events_enabled(boolean) from anon;

grant execute on function public.trg_avatar_needs_review_notify() to public, anon, authenticated;

grant execute on function public.vendor_event_email_kind(text,text) to public, anon, authenticated;

grant execute on function public.vendor_send_quote(uuid,text,integer,jsonb,text,uuid,integer,text) to authenticated;
revoke execute on function public.vendor_send_quote(uuid,text,integer,jsonb,text,uuid,integer,text) from anon;

grant execute on function public.vendor_send_quote_internal(uuid,text,integer,jsonb,text,uuid,integer,text,uuid) to anon, authenticated;

grant execute on function public.vendor_status_notify() to public, anon, authenticated;

grant execute on function public.whatsapp_active_chat_on_delivery() to public, anon, authenticated;

grant execute on function public.whatsapp_outbox_lead_delivery_sync() to public, anon, authenticated;

grant execute on function public.whatsapp_outbox_shape() to public, anon, authenticated;

notify pgrst, 'reload schema';
