-- A relayed message is labelled for what it is.
--   * "Question from <name>:" only for the Ask flow (the Ask button, a swipe on a lead alert, the in-app ask).
--   * "Reply from <name>:" for a buyer's answer to such a question.
--   * "Message from <name>:" for everything else, in both directions.
--   * The name is the vendor's business name for a buyer, and the buyer's first name for a vendor.
-- Down: supabase/rollbacks/20261211000091_relay_message_labels.down.sql

-- 1. The Ask functions mark their transaction so the outbox row knows it is a question.
alter function public.service_relay_ask_message(uuid, uuid, text, text, text) rename to service_relay_ask_message_pre91;
revoke all on function public.service_relay_ask_message_pre91(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.service_relay_ask_message_pre91(uuid, uuid, text, text, text) to service_role;

create function public.service_relay_ask_message(
  p_request_id uuid,
  p_vendor_profile_id uuid,
  p_body text,
  p_sender_role text,
  p_channel text default 'whatsapp'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('askalert.relay_ask', 'on', true);
  return public.service_relay_ask_message_pre91(p_request_id, p_vendor_profile_id, p_body, p_sender_role, p_channel);
end;
$$;
revoke all on function public.service_relay_ask_message(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.service_relay_ask_message(uuid, uuid, text, text, text) to service_role;

alter function public.vendor_ask_question(uuid, uuid, text) rename to vendor_ask_question_pre91;
revoke all on function public.vendor_ask_question_pre91(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.vendor_ask_question_pre91(uuid, uuid, text) to service_role;

create function public.vendor_ask_question(
  p_request_id uuid,
  p_vendor_profile_id uuid,
  p_body text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('askalert.relay_ask', 'on', true);
  return public.vendor_ask_question_pre91(p_request_id, p_vendor_profile_id, p_body);
end;
$$;
revoke all on function public.vendor_ask_question(uuid, uuid, text) from public, anon;
grant execute on function public.vendor_ask_question(uuid, uuid, text) to authenticated, service_role;

-- 2. The outbox row for a relayed message gets the right label and the sender's name.
create or replace function public.whatsapp_relay_label_shape()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_msg_id uuid;
  v_sender text;
  v_conv uuid;
  v_name text;
  v_ask boolean := coalesce(current_setting('askalert.relay_ask', true), '') = 'on';
  v_label text;
  v_body text := new.payload->>'body';
begin
  if v_body is null or new.idempotency_key !~ '^relay:[0-9a-f-]{36}$' then
    return new;
  end if;
  v_msg_id := substring(new.idempotency_key from 7)::uuid;
  select m.sender_role, m.conversation_id into v_sender, v_conv from public.messages m where m.id = v_msg_id;
  if v_conv is null or v_sender not in ('buyer', 'vendor') then
    return new;
  end if;
  -- The reader is the other side: a buyer reads the vendor's business name, a vendor reads the buyer's first name.
  v_name := coalesce(
    public.whatsapp_chat_party(v_conv, case v_sender when 'vendor' then 'buyer' else 'vendor' end),
    case v_sender when 'vendor' then 'Vendor' else 'Buyer' end);
  if v_ask then
    v_label := 'Question from ' || v_name || ':';
  elsif v_sender = 'buyer' and exists (
    -- The vendor's latest message in this chat was a question: this is the answer.
    select 1
      from public.messages q
      join public.whatsapp_outbox o on o.idempotency_key = 'relay:' || q.id::text
     where q.id = (
             select m2.id from public.messages m2
              where m2.conversation_id = v_conv and m2.sender_role = 'vendor'
                and m2.created_at < (select m3.created_at from public.messages m3 where m3.id = v_msg_id)
              order by m2.created_at desc limit 1)
       and o.payload->>'body' like 'Question from %'
  ) then
    v_label := 'Reply from ' || v_name || ':';
  else
    v_label := 'Message from ' || v_name || ':';
  end if;
  new.payload := jsonb_set(new.payload, '{body}', to_jsonb(regexp_replace(v_body, '^(Question|Reply) from [^\n]*:', v_label)));
  return new;
end;
$$;
revoke all on function public.whatsapp_relay_label_shape() from public, anon, authenticated;

drop trigger if exists whatsapp_outbox_relay_label on public.whatsapp_outbox;
create trigger whatsapp_outbox_relay_label
  before insert on public.whatsapp_outbox
  for each row execute function public.whatsapp_relay_label_shape();
