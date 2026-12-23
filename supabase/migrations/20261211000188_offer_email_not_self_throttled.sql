-- =============================================================================
-- A second vendor's offer was never emailed: the email throttle counted the WhatsApp row the same call had just
-- queued for that offer. It now counts earlier offers only.
-- Down: supabase/rollbacks/20261211000188_offer_email_not_self_throttled.down.sql
-- =============================================================================

CREATE OR REPLACE FUNCTION public.buyer_fanout_vendor_offer(p_request_id uuid, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_req public.requests;
  v_q public.quotes;
  v_biz text;
  v_label text;
  v_title text;
  v_total text;
  v_lines integer;
  v_body text;
  v_updated boolean := coalesce(p_data->>'updated', '') = 'true';
  v_inspection boolean;
  v_muted boolean;
  v_url text := '/app/request/open/?id=' || p_request_id::text;
  v_payload jsonb;
  v_notification_id uuid;
  v_channel text;
  v_status text;
  v_reason text;
  v_ids uuid[] := '{}';
  v_id uuid;
  v_first boolean;
begin
  select * into v_req from public.requests where id = p_request_id;
  if not found or v_req.buyer_user_id is null then
    return jsonb_build_object('ok', false, 'reason', 'no_buyer');
  end if;
  select * into v_q from public.quotes where id = nullif(p_data->>'quoteId', '')::uuid;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_quote');
  end if;

  select left(public.mask_contact_text(coalesce(nullif(btrim(vp.business_name), ''), nullif(btrim(vp.display_name), ''), 'A vendor')), 60)
    into v_biz from public.vendor_profiles vp where vp.id = v_q.vendor_profile_id;
  v_biz := coalesce(v_biz, 'A vendor');
  v_inspection := v_q.kind = 'inspection_offer';
  v_label := case when v_inspection and v_updated then 'Updated inspection offer'
                  when v_inspection then 'Inspection offer'
                  when v_updated then 'Updated quote'
                  else 'Quote' end;
  v_title := left(coalesce(nullif(btrim(v_req.need_payload->>'title'), ''), 'your request'), 80);
  v_total := '₦' || regexp_replace(to_char(round(v_q.amount_minor / 100.0, 2), 'FM999,999,999,990.00'), '\.00$', '');
  v_lines := case when jsonb_typeof(v_q.breakdown->'lines') = 'array' then jsonb_array_length(v_q.breakdown->'lines') else 0 end;

  v_body := v_label || ' from ' || v_biz || ' for ' || v_title || '. '
    || case when v_inspection
         then 'You pay the inspection fee (' || v_total || '). It is credited to the job if you hire this vendor.'
         else 'Total ' || v_total || '.' end
    || case when v_lines > 0 then ' Itemised, ' || v_lines || case when v_lines = 1 then ' item.' else ' items.' end else '' end;
  v_title := v_label || ' from ' || v_biz;

  -- The first offer on a request already has its email (first_quote). Later offers and updated quotes get their own.
  v_first := not exists (
    select 1 from public.buyer_update_deliveries d
     where d.request_id = p_request_id and d.milestone = 'vendor_offer' and d.channel = 'in_app'
  );
  v_muted := coalesce((v_req.buyer_feedback->>'muted')::boolean, false);
  v_payload := jsonb_build_object(
    'quoteId', v_q.id, 'vendorProfileId', v_q.vendor_profile_id, 'kind', v_q.kind, 'updated', v_updated,
    'amountMinor', v_q.amount_minor, 'lines', v_lines, 'url', v_url);

  insert into public.notifications (user_id, event_type, title, body, url, data)
  values (v_req.buyer_user_id::text, 'reminder', v_title, v_body, v_url,
          jsonb_build_object('request_id', p_request_id, 'milestone', 'vendor_offer', 'payload', v_payload, 'muted', v_muted))
  returning id into v_notification_id;

  foreach v_channel in array array['in_app', 'push', 'whatsapp', 'email'] loop
    v_reason := null;
    if v_channel = 'in_app' then
      v_status := 'sent';
    elsif v_muted then
      v_status := 'muted';
      v_reason := 'request_muted';
    elsif v_channel = 'email' and v_first then
      v_status := 'skipped';
      v_reason := 'first_quote_email';
    elsif v_channel in ('whatsapp', 'email') and exists (
      select 1 from public.buyer_update_deliveries d
       where d.request_id = p_request_id and d.milestone = 'vendor_offer' and d.channel = 'whatsapp'
         and d.payload->>'vendorProfileId' = v_q.vendor_profile_id::text
         and d.notification_id is distinct from v_notification_id -- this offer's own WhatsApp row is not a throttle
         and d.status in ('queued', 'sent')
         and d.created_at > timezone('utc', now()) - interval '10 minutes'
    ) then
      v_status := 'skipped';
      v_reason := 'throttled';
    else
      v_status := 'queued';
    end if;

    -- A notice of this kind already waiting in the queue for this channel (another vendor, within a minute) wins the
    -- slot: the unique queue index allows one, and the in-app notice above is recorded for this offer regardless.
    insert into public.buyer_update_deliveries (
      request_id, buyer_user_id, milestone, channel, status, title, body, payload, reason, notification_id
    ) values (
      p_request_id, v_req.buyer_user_id, 'vendor_offer', v_channel, v_status, v_title, v_body, v_payload, v_reason, v_notification_id
    )
    on conflict do nothing
    returning id into v_id;
    if v_id is not null then
      v_ids := array_append(v_ids, v_id);
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'delivery_ids', to_jsonb(v_ids), 'notification_id', v_notification_id);
end;
$function$;
