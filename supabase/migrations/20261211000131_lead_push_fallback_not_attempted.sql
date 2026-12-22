-- Migration 131: the vendor-lead push fallback stops recording "sent" for a push nobody sent.
--
-- Found in the notification audit (docs/notifications-push-audit.md, gap d): request_lead_channel_fallbacks wrote a
-- lead_delivery_attempts row with channel 'push', status 'sent', reason 'fallback_after_whatsapp' when a vendor had a device
-- saved, and an in-app notice, but nothing ever called send-push. Vendors have no push path today.
--
-- Chosen fix: record the truth, not a fake send. The push row now says status 'not_attempted', reason 'no_vendor_push_path'.
-- A real send was not chosen because a vendor push needs the same gate as the buyer drain (preferences, quiet hours, a delivery
-- row), which does not exist for vendors yet; calling send-push from SQL would bypass all of it. The in-app notice and the
-- email fallback are unchanged. When a vendor push path exists, this function is the one place to change.
-- Existing rows are not rewritten.
-- Down: supabase/rollbacks/20261211000131_lead_push_fallback_not_attempted.down.sql

alter table public.lead_delivery_attempts drop constraint if exists lead_delivery_attempts_status_check;
alter table public.lead_delivery_attempts
  add constraint lead_delivery_attempts_status_check
  check (status in ('attempted', 'sent', 'delivered', 'failed', 'skipped', 'not_attempted'));

create or replace function public.request_lead_channel_fallbacks(
  p_lead_id uuid,
  p_request_id uuid,
  p_vendor_profile_id uuid,
  p_vendor_user_id text,
  p_summary text,
  p_wa_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_has_push boolean := false;
  v_push_status text := 'skipped';
  v_push_reason text := 'no_push_subscription';
  v_email text;
  v_email_status text := 'skipped';
  v_email_reason text := 'no_email';
begin
  if p_vendor_user_id is not null then
    select exists (
      select 1 from public.push_subscriptions ps
       where ps.user_id = p_vendor_user_id
    ) into v_has_push;
    if v_has_push then
      -- No vendor push path exists, so no push is attempted. Say so.
      v_push_status := 'not_attempted';
      v_push_reason := 'no_vendor_push_path';
      insert into public.notifications (user_id, event_type, title, body, url, data)
      values (
        p_vendor_user_id,
        'vendor_lead',
        'New lead',
        left(coalesce(p_summary, 'New AskAlert request'), 120),
        '/vendor/leads/',
        jsonb_build_object(
          'request_id', p_request_id,
          'lead_id', p_lead_id,
          'channel', 'in_app',
          'fallbackFrom', 'whatsapp',
          'waReason', p_wa_reason
        )
      );
    end if;
  end if;
  insert into public.lead_delivery_attempts (
    lead_id, request_id, vendor_profile_id, channel, status, reason, details
  ) values (
    p_lead_id, p_request_id, p_vendor_profile_id,
    'push', v_push_status, v_push_reason,
    jsonb_build_object('fallbackFrom', 'whatsapp', 'waReason', p_wa_reason)
  );
  if p_vendor_user_id is not null then
    select nullif(btrim(u.email), '') into v_email
      from auth.users u where u.id = p_vendor_user_id::uuid;
  end if;
  if v_email is not null then
    v_email_status := 'sent';
    v_email_reason := 'fallback_after_whatsapp';
    insert into public.channel_outbox (channel, payload, status)
    values (
      'app',
      jsonb_build_object(
        'kind', 'vendor_lead_email',
        'leadId', p_lead_id,
        'requestId', p_request_id,
        'vendorUserId', p_vendor_user_id,
        'summary', left(coalesce(p_summary, 'New AskAlert request'), 200)
      ),
      'pending'
    );
  end if;
  insert into public.lead_delivery_attempts (
    lead_id, request_id, vendor_profile_id, channel, status, reason, details
  ) values (
    p_lead_id, p_request_id, p_vendor_profile_id,
    'email', v_email_status, v_email_reason,
    jsonb_build_object('fallbackFrom', 'whatsapp', 'waReason', p_wa_reason)
  );
  return jsonb_build_object(
    'push', jsonb_build_object('status', v_push_status, 'reason', v_push_reason),
    'email', jsonb_build_object('status', v_email_status, 'reason', v_email_reason)
  );
end;
$$;
