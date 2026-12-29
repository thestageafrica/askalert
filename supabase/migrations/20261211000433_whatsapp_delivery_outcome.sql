-- A WhatsApp notice to a buyer is marked sent when it is queued. The sender may then skip it (the 24-hour window is closed and
-- no template is approved, the number is not on the pilot list, shadow mode) or fail. This writes what really happened back to
-- the delivery, as whatsapp_outbox_lead_delivery_sync does for vendor leads. The in-app notice is its own row and is not touched.
-- Down: supabase/rollbacks/20261211000433_whatsapp_delivery_outcome.down.sql

create or replace function public.whatsapp_outbox_buyer_delivery_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text := new.payload->>'deliveryId';
  v_status text := case new.status when 'shadow' then 'skipped' else new.status end;
begin
  if v_id is null or v_id !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    return null;
  end if;
  update public.buyer_update_deliveries
     set status = v_status,
         -- Codes only: letters, digits and underscore.
         reason = case when new.status = 'shadow' then 'shadow_mode'
                       when new.status = 'sent' then reason
                       else coalesce(nullif(left(regexp_replace(coalesce(new.error_code, ''), '[^a-zA-Z0-9_]', '', 'g'), 80), ''), new.status) end,
         updated_at = timezone('utc', now())
   where id = v_id::uuid and channel = 'whatsapp' and status in ('sent', 'skipped', 'failed') and status is distinct from v_status;
  return null;
end;
$$;
revoke all on function public.whatsapp_outbox_buyer_delivery_sync() from public, anon, authenticated;

drop trigger if exists whatsapp_outbox_buyer_delivery_sync on public.whatsapp_outbox;
create trigger whatsapp_outbox_buyer_delivery_sync
after update of status on public.whatsapp_outbox
for each row when (new.status in ('sent', 'failed', 'skipped', 'shadow') and old.status is distinct from new.status)
execute function public.whatsapp_outbox_buyer_delivery_sync();
