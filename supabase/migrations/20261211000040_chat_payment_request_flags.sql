-- =============================================================================
-- A chat message that asks for money outside AskAlert is flagged and sent to admins to check.
-- Account numbers are already hidden by the contact filter; this adds the request itself.
-- Down: supabase/rollbacks/20261211000040_chat_payment_request_flags.down.sql
-- =============================================================================

create or replace function public.looks_like_payment_request(p_text text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(p_text, '') ~* '\m(send|pay|transfer|drop|remit|deposit)\M[^.!?]{0,40}\m(deposit|rent|money|cash|account|acct)\M'
      or coalesce(p_text, '') ~* '\m(account|acct)\s*(number|no\M|details|#)'
      or coalesce(p_text, '') ~* '\m(my|this)\s+(account|acct)\M'
      or coalesce(p_text, '') ~* '\m(gtbank|gtb|zenith|access bank|uba|first bank|opay|palmpay|moniepoint|kuda|fcmb|fidelity|sterling|wema)\M.{0,40}([0-9]{4}|\[number hidden\])';
$$;
grant execute on function public.looks_like_payment_request(text) to authenticated, service_role;

create table if not exists public.chat_payment_flags (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  message_id      uuid not null unique,
  status          text not null default 'open' check (status in ('open', 'checked')),
  note            text,
  checked_by      uuid references auth.users (id) on delete set null,
  checked_at      timestamptz,
  created_at      timestamptz not null default timezone('utc', now())
);
alter table public.chat_payment_flags enable row level security;
grant select, insert, update, delete on public.chat_payment_flags to service_role;

create or replace function public.flag_payment_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.conversation_id is null or new.sender_role not in ('buyer', 'vendor')
     or not public.looks_like_payment_request(new.body) then
    return new;
  end if;
  begin
    insert into public.chat_payment_flags (conversation_id, message_id)
    values (new.conversation_id, new.id) on conflict (message_id) do nothing;
    perform public.notify_admins('system', 'A chat message asks for payment',
      'A message looks like a request to pay outside AskAlert. Check the conversation.',
      'conversation', new.conversation_id::text, '/admin/disputes/',
      'payment_request:' || new.conversation_id::text || ':' || to_char(timezone('utc', now()), 'YYYYMMDD'),
      'all', null, 'admin_operations');
  exception when others then
    null; -- Flagging never stops a message.
  end;
  return new;
end;
$$;
revoke all on function public.flag_payment_request() from public, anon, authenticated;
drop trigger if exists zz_flag_payment_request on public.messages;
create trigger zz_flag_payment_request after insert on public.messages
  for each row execute function public.flag_payment_request();

create or replace function public.admin_list_payment_flags()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', f.id, 'created_at', f.created_at, 'sender_role', m.sender_role,
             'message', left(m.body, 500),
             'request_ref', (select r.request_ref from public.conversations c join public.requests r on r.id = c.request_id
                              where c.id = f.conversation_id)) order by f.created_at desc)
      from public.chat_payment_flags f join public.messages m on m.id = f.message_id
     where f.status = 'open'), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_payment_flags() from public, anon;
grant execute on function public.admin_list_payment_flags() to authenticated;

create or replace function public.admin_check_payment_flag(p_flag_id uuid, p_note text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  update public.chat_payment_flags
     set status = 'checked', note = left(btrim(coalesce(p_note, '')), 500), checked_by = auth.uid(), checked_at = timezone('utc', now())
   where id = p_flag_id and status = 'open';
  if not found then
    raise exception 'entry_not_open' using errcode = '22023';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_check_payment_flag(uuid, text) from public, anon;
grant execute on function public.admin_check_payment_flag(uuid, text) to authenticated;
