delete from public.whatsapp_pending_actions where kind in ('booking_input', 'bank_input');
alter table public.whatsapp_pending_actions drop constraint if exists whatsapp_pending_actions_kind_check;
alter table public.whatsapp_pending_actions
  add constraint whatsapp_pending_actions_kind_check
  check (kind in ('vendor_ask_prompt', 'vendor_lead_pick', 'buyer_ask_prompt', 'assist_edit_prompt'));
create or replace function public.whatsapp_pending_set(
  p_identity_id uuid, p_kind text, p_payload jsonb default '{}'::jsonb, p_ttl_minutes integer default 30
)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service_role_only'; end if;
  if p_kind not in ('vendor_ask_prompt', 'vendor_lead_pick', 'buyer_ask_prompt', 'assist_edit_prompt') then
    raise exception 'invalid_pending_kind';
  end if;
  insert into public.whatsapp_pending_actions (identity_id, kind, payload, expires_at, updated_at)
  values (p_identity_id, p_kind, coalesce(p_payload, '{}'::jsonb),
          timezone('utc', now()) + make_interval(mins => greatest(coalesce(p_ttl_minutes, 30), 1)), timezone('utc', now()))
  on conflict (identity_id) do update
    set kind = excluded.kind, payload = excluded.payload, expires_at = excluded.expires_at, updated_at = excluded.updated_at;
  return jsonb_build_object('ok', true, 'kind', p_kind);
end;
$$;
