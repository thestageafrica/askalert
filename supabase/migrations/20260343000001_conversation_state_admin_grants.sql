-- Live WhatsApp nested select needs SELECT on related tables for authenticated admins.
-- "permission denied for table conversation_state" is a GRANT failure (not RLS).

grant select on table public.conversation_state to authenticated;
grant select on table public.whatsapp_identities to authenticated;
grant select on table public.whatsapp_outbox to authenticated;
grant select on table public.whatsapp_admin_actions to authenticated;
grant select on table public.webhook_events to authenticated;
grant select on table public.job_dead_letters to authenticated;
grant select on table public.threads to authenticated;

drop policy if exists conversation_state_admin_select on public.conversation_state;
create policy conversation_state_admin_select on public.conversation_state
  for select to authenticated
  using (public.is_admin());

drop policy if exists whatsapp_identities_admin_select on public.whatsapp_identities;
create policy whatsapp_identities_admin_select on public.whatsapp_identities
  for select to authenticated
  using (public.is_admin());

drop policy if exists whatsapp_outbox_admin_select on public.whatsapp_outbox;
create policy whatsapp_outbox_admin_select on public.whatsapp_outbox
  for select to authenticated
  using (public.is_admin());
