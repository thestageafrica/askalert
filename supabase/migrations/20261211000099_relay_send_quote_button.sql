-- A buyer message relayed to a vendor's WhatsApp now carries two buttons beside the app link: Reply and Send quote.
-- Send quote is the same lead:quote:<leadId> button the lead alert has, so quoting after any back-and-forth
-- needs no extra step. It shows only while the vendor has an open lead on that request.
-- Replaces whatsapp_outbox_shape (migration 88 version); every other branch is unchanged.
-- Down: supabase/rollbacks/20261211000099_relay_send_quote_button.down.sql

create or replace function public.whatsapp_outbox_shape()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_site text := 'https://www.askalert.com';
  v_body text;
  v_lead uuid;
  v_buttons jsonb;
begin
  if new.idempotency_key like 'relay:%' and new.payload->>'conversationId' is not null then
    v_buttons := jsonb_build_array(jsonb_build_object('id', 'relay:reply:' || (new.payload->>'conversationId'), 'title', 'Reply'));
    -- The vendor's side of the chat: the open lead for this request, if there is one.
    if public.whatsapp_chat_role(new.identity_id, (new.payload->>'conversationId')::uuid) = 'vendor' then
      select vl.id into v_lead
        from public.conversations c
        join public.conversation_participants cp
          on cp.conversation_id = c.id and cp.role = 'vendor' and cp.vendor_profile_id is not null
        join public.vendor_leads vl
          on vl.request_id = c.request_id and vl.vendor_profile_id = cp.vendor_profile_id
       where c.id = (new.payload->>'conversationId')::uuid
         and vl.status in ('pending_send', 'sent', 'viewed', 'questioned', 'quoted')
         and (vl.expires_at is null or vl.expires_at > timezone('utc', now()))
       order by vl.created_at desc
       limit 1;
    end if;
    if v_lead is not null then
      v_buttons := v_buttons || jsonb_build_array(jsonb_build_object('id', 'lead:quote:' || v_lead::text, 'title', 'Send quote'));
      v_body := regexp_replace(new.payload->>'body', '(Reply here or open the app|Open chat): /',
                               E'Tap Reply to answer, Send quote to quote, or open the chat:\n' || v_site || '/');
    else
      v_body := regexp_replace(new.payload->>'body', '(Reply here or open the app|Open chat): /', E'Tap Reply, or open the chat:\n' || v_site || '/');
    end if;
    new.payload := new.payload || jsonb_build_object('kind', 'interactive_buttons', 'body', v_body, 'buttons', v_buttons);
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
