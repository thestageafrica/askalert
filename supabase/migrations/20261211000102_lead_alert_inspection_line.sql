-- The open-window new-lead alert says "Inspection first requested, preferred <day, time>" when the buyer asked for one.
-- Replaces whatsapp_outbox_shape (migration 99 version). The closed-window template is not touched, and neither is the
-- request summary filter of migration 54.
-- Down: supabase/rollbacks/20261211000102_lead_alert_inspection_line.down.sql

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
  v_attrs jsonb;
  v_line text;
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
    -- Open-window alert only (the closed-window template has no body line to add to).
    if new.payload->>'kind' = 'interactive_buttons' and new.payload->>'leadId' ~* '^[0-9a-f-]{36}$' then
      select r.need_payload->'structured'->'attributes' into v_attrs
        from public.vendor_leads vl
        join public.requests r on r.id = vl.request_id
       where vl.id = (new.payload->>'leadId')::uuid;
      if v_attrs->>'inspection_requested' = 'true' then
        v_line := 'Inspection first requested';
        if coalesce(v_attrs->>'inspection_date', '') ~ '^\d{4}-\d{2}-\d{2}$' then
          v_line := v_line || ', preferred ' || to_char((v_attrs->>'inspection_date')::date, 'Dy, DD Mon YYYY');
          if coalesce(v_attrs->>'inspection_time', '') ~ '^\d{2}:\d{2}$' then
            v_line := v_line || ', ' || (v_attrs->>'inspection_time');
          end if;
        end if;
        if length(new.payload->>'body') + length(v_line) + 1 <= 1000 then
          new.payload := jsonb_set(new.payload, '{body}', to_jsonb((new.payload->>'body') || E'\n' || v_line));
        end if;
      end if;
    end if;
  end if;
  -- The approved template reads "New AskAlert lead {{lead_ref}}": give it a short code, not the internal reference.
  if new.payload->>'leadId' is not null and new.payload->'templateValues' ? 'lead_ref' then
    new.payload := jsonb_set(new.payload, '{templateValues,lead_ref}',
      to_jsonb('L-' || upper(left(replace(new.payload->>'leadId', '-', ''), 6))));
  end if;
  return new;
end;
$$;
