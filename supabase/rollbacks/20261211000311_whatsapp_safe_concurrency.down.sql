-- Rollback for 20261211000311: the session-level lock functions come back, the lease and the insert-or-get functions go.
-- The job runner must be redeployed with its previous code: the new one calls the functions dropped here.

drop function if exists public.whatsapp_identity_ensure(text, text, text, timestamptz, text);
drop function if exists public.whatsapp_buyer_ensure(uuid, text);
drop function if exists public.lock_whatsapp_identity(uuid, uuid, integer);
drop function if exists public.unlock_whatsapp_identity(uuid, uuid);
drop table if exists public.whatsapp_identity_leases;

create or replace function public.lock_whatsapp_identity(p_identity_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_lock(hashtext('wa:' || p_identity_id::text));
  return true;
end;
$$;

revoke all on function public.lock_whatsapp_identity(uuid) from public;
grant execute on function public.lock_whatsapp_identity(uuid) to service_role;

create or replace function public.unlock_whatsapp_identity(p_identity_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_unlock(hashtext('wa:' || p_identity_id::text));
  return true;
end;
$$;

revoke all on function public.unlock_whatsapp_identity(uuid) from public;
grant execute on function public.unlock_whatsapp_identity(uuid) to service_role;
revoke all on function public.lock_whatsapp_identity(uuid) from anon, authenticated;
revoke all on function public.unlock_whatsapp_identity(uuid) from anon, authenticated;
