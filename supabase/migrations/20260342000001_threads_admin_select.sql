-- Live WhatsApp console: authenticated admins must read WhatsApp threads.
-- threads previously only had anon + service_role policies, so logged-in
-- admins saw an empty list even when rows existed.

drop policy if exists threads_admin_select on public.threads;
create policy threads_admin_select on public.threads
  for select to authenticated
  using (public.is_admin());

drop policy if exists threads_admin_update on public.threads;
create policy threads_admin_update on public.threads
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());
