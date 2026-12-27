-- A number that cannot be answered (WhatsApp replies off, or not on the allow list) leaves no identity, buyer,
-- thread, message, consent or draft. Only a count by day and reason is kept, and its webhook payload goes at once.

create table if not exists public.whatsapp_refused_daily (
  day date not null,
  reason text not null check (reason in ('reply_mode_off', 'not_allowlisted')),
  count integer not null default 0,
  primary key (day, reason)
);
alter table public.whatsapp_refused_daily enable row level security;
revoke all on table public.whatsapp_refused_daily from anon, authenticated;
grant select on table public.whatsapp_refused_daily to authenticated;
grant select, insert, update, delete on table public.whatsapp_refused_daily to service_role;
drop policy if exists whatsapp_refused_daily_admin_read on public.whatsapp_refused_daily;
create policy whatsapp_refused_daily_admin_read on public.whatsapp_refused_daily for select to authenticated using (public.is_admin());
drop policy if exists whatsapp_refused_daily_service on public.whatsapp_refused_daily;
create policy whatsapp_refused_daily_service on public.whatsapp_refused_daily for all to service_role using (true) with check (true);

-- p_stop_phone: a STOP from a number already on file is still honoured.
create or replace function public.whatsapp_record_refused(p_reason text, p_stop_phone text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  insert into public.whatsapp_refused_daily (day, reason, count)
  values ((now() at time zone 'Africa/Lagos')::date, p_reason, 1)
  on conflict (day, reason) do update set count = public.whatsapp_refused_daily.count + 1;
  if p_stop_phone is not null then
    update public.whatsapp_identities set opted_out_at = coalesce(opted_out_at, timezone('utc', now())) where phone_e164 = p_stop_phone;
  end if;
end;
$$;
revoke all on function public.whatsapp_record_refused(text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_record_refused(text, text) to service_role;

create or replace function public.whatsapp_clear_webhook_payloads(p_event_ids text[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  update public.webhook_events set payload = null, kept = null, updated_at = timezone('utc', now())
   where id = any (p_event_ids) and source = 'whatsapp';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.whatsapp_clear_webhook_payloads(text[]) from public, anon, authenticated;
grant execute on function public.whatsapp_clear_webhook_payloads(text[]) to service_role;

notify pgrst, 'reload schema';
