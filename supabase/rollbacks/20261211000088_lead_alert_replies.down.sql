-- Rollback of 88. Redeploy the previous process-jobs as well: the Decline button calls the dropped function.
drop function if exists public.whatsapp_relay_inbound(uuid, text, text, uuid);
alter function public.whatsapp_relay_inbound_pre88(uuid, text, text, uuid) rename to whatsapp_relay_inbound;
grant execute on function public.whatsapp_relay_inbound(uuid, text, text, uuid) to service_role;
drop function if exists public.whatsapp_vendor_decline_lead(uuid, uuid);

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
  return new;
end;
$$;
