-- Back to the migration 88 version: one Reply button.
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
