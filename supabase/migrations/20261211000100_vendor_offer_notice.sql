-- Every new offer reaches the buyer: a new quote, a replacement quote ("Updated quote") and an inspection offer.
-- Built on migration 97's request_events_buyer_fanout (apply 97 first). 97 records an update without pinging the
-- buyer; the vendor_offer milestone here is the one that notifies, for every quote_received event, throttled per vendor.
--   in app    : always recorded (a notification and a delivery row marked sent)
--   push      : one per offer
--   WhatsApp  : free-form text inside the 24-hour window only; one per vendor per request per 10 minutes;
--               the window and opt-out are decided when it is sent (skipped, window_closed: no template is sent)
-- first_quote and quotes_ready keep their in-app and email notice; their push and WhatsApp are superseded by this one,
-- so the buyer is not told twice. The claim function (migration 96) has no milestone list any more, so it takes this one.
-- No vendor contact details and no budget. Down: supabase/rollbacks/20261211000100_vendor_offer_notice.down.sql

create or replace function public.buyer_fanout_vendor_offer(p_request_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
  v_url text := '/app/request/' || p_request_id::text;
  v_payload jsonb;
  v_notification_id uuid;
  v_channel text;
  v_status text;
  v_reason text;
  v_ids uuid[] := '{}';
  v_id uuid;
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

  v_muted := coalesce((v_req.buyer_feedback->>'muted')::boolean, false);
  v_payload := jsonb_build_object(
    'quoteId', v_q.id, 'vendorProfileId', v_q.vendor_profile_id, 'kind', v_q.kind, 'updated', v_updated,
    'amountMinor', v_q.amount_minor, 'lines', v_lines, 'url', v_url);

  insert into public.notifications (user_id, event_type, title, body, url, data)
  values (v_req.buyer_user_id::text, 'reminder', v_title, v_body, v_url,
          jsonb_build_object('request_id', p_request_id, 'milestone', 'vendor_offer', 'payload', v_payload, 'muted', v_muted))
  returning id into v_notification_id;

  foreach v_channel in array array['in_app', 'push', 'whatsapp'] loop
    v_reason := null;
    if v_channel = 'in_app' then
      v_status := 'sent';
    elsif v_muted then
      v_status := 'muted';
      v_reason := 'request_muted';
    elsif v_channel = 'whatsapp' and exists (
      select 1 from public.buyer_update_deliveries d
       where d.request_id = p_request_id and d.milestone = 'vendor_offer' and d.channel = 'whatsapp'
         and d.payload->>'vendorProfileId' = v_q.vendor_profile_id::text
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
$$;
revoke all on function public.buyer_fanout_vendor_offer(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.buyer_fanout_vendor_offer(uuid, jsonb) to service_role;

-- Migration 97's fan-out, with the vendor_offer notice added for every quote_received event (an update included).
create or replace function public.request_events_buyer_fanout()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_milestone text;
begin
  if new.kind = 'quote_received' then
    perform public.buyer_fanout_vendor_offer(new.request_id, new.data);
  end if;
  -- An update does not start first_quote or quotes_ready again.
  if new.kind = 'quote_received' and new.data->>'updated' = 'true' then
    return new;
  end if;
  v_milestone := public.buyer_event_kind_to_milestone(new.kind);
  if v_milestone is null then
    return new;
  end if;
  if new.kind = 'quote_received' then
    if (select count(*) from public.request_events e
         where e.request_id = new.request_id and e.kind = 'quote_received' and e.id <> new.id) > 0 then
      if (select count(*) from public.quotes q
           where q.request_id = new.request_id and q.status in ('sent', 'viewed', 'countered')) >= 2 then
        perform public.buyer_fanout_milestone(new.request_id, 'quotes_ready', new.data, false);
      end if;
    else
      perform public.buyer_fanout_milestone(new.request_id, v_milestone, new.data, false);
    end if;
    -- The vendor_offer notice carries the push and the WhatsApp: do not send the same news twice.
    update public.buyer_update_deliveries d
       set status = 'skipped', reason = 'superseded_vendor_offer', updated_at = timezone('utc', now())
     where d.request_id = new.request_id and d.milestone in ('first_quote', 'quotes_ready')
       and d.channel in ('push', 'whatsapp') and d.status = 'queued'
       and d.created_at >= clock_timestamp() - interval '10 seconds';
    return new;
  end if;
  perform public.buyer_fanout_milestone(new.request_id, v_milestone, new.data, false);
  return new;
end;
$$;
