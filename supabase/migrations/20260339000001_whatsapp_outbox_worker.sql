-- Prompt 52: outbox lease + claim for WhatsApp Cloud send worker

alter table public.whatsapp_outbox
  add column if not exists lease_owner text,
  add column if not exists lease_expires_at timestamptz,
  add column if not exists attempt_count integer not null default 0;

create index if not exists whatsapp_outbox_claim_idx
  on public.whatsapp_outbox (status, lease_expires_at, created_at);

create or replace function public.claim_whatsapp_outbox(
  p_limit integer default 10,
  p_lease_seconds integer default 60,
  p_worker_id text default 'worker'
)
returns table (
  id uuid,
  identity_id uuid,
  thread_id uuid,
  message_id uuid,
  idempotency_key text,
  payload jsonb,
  status text,
  phone_e164 text,
  opted_out_at timestamptz,
  blocked boolean,
  unreachable boolean,
  last_inbound_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with candidates as (
    select o.id
    from public.whatsapp_outbox o
    where o.status in ('queued', 'sending')
      and (o.lease_expires_at is null or o.lease_expires_at < timezone('utc', now()))
    order by o.created_at asc
    for update skip locked
    limit greatest(p_limit, 1)
  ),
  claimed as (
    update public.whatsapp_outbox o
    set
      status = 'sending',
      lease_owner = p_worker_id,
      lease_expires_at = timezone('utc', now()) + make_interval(secs => greatest(p_lease_seconds, 5)),
      attempt_count = o.attempt_count + 1,
      updated_at = timezone('utc', now())
    from candidates c
    where o.id = c.id
    returning o.*
  )
  select
    c.id,
    c.identity_id,
    c.thread_id,
    c.message_id,
    c.idempotency_key,
    c.payload,
    c.status,
    i.phone_e164,
    i.opted_out_at,
    i.blocked,
    i.unreachable,
    i.last_inbound_at
  from claimed c
  join public.whatsapp_identities i on i.id = c.identity_id;
end;
$$;

revoke all on function public.claim_whatsapp_outbox(integer, integer, text) from public;
grant execute on function public.claim_whatsapp_outbox(integer, integer, text) to service_role;

-- Apply failed status events to identities / outbox (Prompt 52 status handling)
create or replace function public.apply_whatsapp_status_event(
  p_wamid text,
  p_status text,
  p_error_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_outbox public.whatsapp_outbox%rowtype;
begin
  select * into v_outbox
  from public.whatsapp_outbox
  where provider_wamid = p_wamid
  limit 1;

  if p_status = 'failed' then
    if p_error_code in ('131026') and v_outbox.identity_id is not null then
      update public.whatsapp_identities
      set unreachable = true, updated_at = timezone('utc', now())
      where id = v_outbox.identity_id;
    end if;
    if v_outbox.id is not null then
      update public.whatsapp_outbox
      set status = 'failed', error_code = coalesce(p_error_code, error_code), updated_at = timezone('utc', now())
      where id = v_outbox.id;
    end if;
  elsif p_status in ('delivered', 'read') then
    update public.messages
    set
      delivered_at = case when p_status = 'delivered' then coalesce(delivered_at, timezone('utc', now())) else delivered_at end,
      read_at = case when p_status = 'read' then coalesce(read_at, timezone('utc', now())) else read_at end,
      updated_at = timezone('utc', now())
    where channel_message_id = p_wamid;
  end if;

  return jsonb_build_object('ok', true, 'wamid', p_wamid, 'status', p_status);
end;
$$;

revoke all on function public.apply_whatsapp_status_event(text, text, text) from public;
grant execute on function public.apply_whatsapp_status_event(text, text, text) to service_role;
