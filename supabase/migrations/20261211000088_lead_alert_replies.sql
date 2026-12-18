-- Replies to a new-lead alert on WhatsApp.
--   * Its Decline button had nothing behind it: whatsapp_vendor_decline_lead does what the app's Decline does.
--   * A swipe-reply to the alert now goes to that lead's buyer, not to whichever chat was active last.
--   * The closed-window alert showed the internal "lead:..." reference in its template: it now shows a short code.
-- Down: supabase/rollbacks/20261211000088_lead_alert_replies.down.sql

create or replace function public.whatsapp_vendor_decline_lead(p_identity_id uuid, p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lead public.vendor_leads;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  select l.* into v_lead from public.vendor_leads l where l.id = p_lead_id for update;
  -- Only the vendor the lead was for, by their linked alert phone or their own account's number.
  if not found or not exists (
    select 1 from public.vendor_whatsapp_links w where w.identity_id = p_identity_id and w.vendor_profile_id = v_lead.vendor_profile_id
    union all
    select 1 from public.whatsapp_identities i join public.vendor_profiles vp on vp.user_id = i.user_id
     where i.id = p_identity_id and vp.id = v_lead.vendor_profile_id
  ) then
    return jsonb_build_object('status', 'closed');
  end if;
  if v_lead.status = 'declined' then
    return jsonb_build_object('status', 'declined');
  end if;
  if v_lead.status in ('expired', 'withdrawn') then
    return jsonb_build_object('status', 'closed');
  end if;
  update public.vendor_leads
     set status = 'declined', decline_reason = '', updated_at = timezone('utc', now())
   where id = p_lead_id;
  update public.request_matches
     set status = 'declined', updated_at = timezone('utc', now())
   where request_id = v_lead.request_id and vendor_profile_id = v_lead.vendor_profile_id
     and status not in ('declined', 'withdrawn');
  perform public.vendor_touch_outreach_metrics(v_lead.vendor_profile_id, 'lead_declined');
  return jsonb_build_object('status', 'declined');
end;
$$;
revoke all on function public.whatsapp_vendor_decline_lead(uuid, uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_vendor_decline_lead(uuid, uuid) to service_role;

alter function public.whatsapp_relay_inbound(uuid, text, text, uuid) rename to whatsapp_relay_inbound_pre88;

create function public.whatsapp_relay_inbound(
  p_identity_id uuid,
  p_body text,
  p_context_wamid text default null,
  p_conversation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lead public.vendor_leads;
  v_conv uuid := p_conversation_id;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  if v_conv is null and p_context_wamid is not null then
    select l.* into v_lead
      from public.whatsapp_outbox o
      join public.vendor_leads l on o.idempotency_key = 'vendor-lead:' || l.id::text
     where o.identity_id = p_identity_id and o.provider_wamid = p_context_wamid;
    if found then
      select c.id into v_conv
        from public.conversations c
        join public.conversation_participants cp
          on cp.conversation_id = c.id and cp.role = 'vendor' and cp.vendor_profile_id = v_lead.vendor_profile_id
       where c.request_id = v_lead.request_id and c.kind = 'buyer_vendor'
       limit 1;
      -- No chat yet: the caller opens one for this lead, the same way the Ask button does.
      if v_conv is null then
        return jsonb_build_object('status', 'lead', 'role', 'vendor', 'is_vendor', true, 'lead_id', v_lead.id);
      end if;
    end if;
  end if;
  return public.whatsapp_relay_inbound_pre88(p_identity_id, p_body, p_context_wamid, v_conv);
end;
$$;
revoke all on function public.whatsapp_relay_inbound_pre88(uuid, text, text, uuid) from public, anon, authenticated;
revoke all on function public.whatsapp_relay_inbound(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_relay_inbound(uuid, text, text, uuid) to service_role;

create or replace function public.whatsapp_outbox_shape()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_site text := 'https://www.askalert.com';
  v_body text;
begin
  if new.idempotency_key like 'relay:%' and new.payload->>'conversationId' is not null then
    v_body := regexp_replace(new.payload->>'body', '(Reply here or open the app|Open chat): /', E'Tap Reply, or open the chat:\n' || v_site || '/');
    new.payload := new.payload || jsonb_build_object(
      'kind', 'interactive_buttons',
      'body', v_body,
      'buttons', jsonb_build_array(jsonb_build_object('id', 'relay:reply:' || (new.payload->>'conversationId'), 'title', 'Reply'))
    );
  elsif new.idempotency_key like 'vendor-lead:%' and new.payload ? 'body' then
    new.payload := jsonb_set(new.payload, '{body}', to_jsonb(regexp_replace(new.payload->>'body', '\nRef: lead:[^\n]*', '', 'i')));
  end if;
  -- The approved template reads "New AskAlert lead {{lead_ref}}": give it a short code, not the internal reference.
  if new.payload->>'leadId' is not null and new.payload->'templateValues' ? 'lead_ref' then
    new.payload := jsonb_set(new.payload, '{templateValues,lead_ref}',
      to_jsonb('L-' || upper(left(replace(new.payload->>'leadId', '-', ''), 6))));
  end if;
  return new;
end;
$$;
