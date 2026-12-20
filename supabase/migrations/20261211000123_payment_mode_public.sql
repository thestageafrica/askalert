-- Migration 123: a signed-in user can ask whether payments are in sandbox mode.
--
-- The checkout pull-up shows a small "Direct split · Sandbox" badge only in sandbox mode and nothing in
-- live mode. payment_provider_settings is readable by admins only, so the app had no way to know and
-- showed a fixed raw label. This returns one boolean and nothing else. It reads, so it is STABLE.
-- Down: supabase/rollbacks/20261211000123_payment_mode_public.down.sql

create or replace function public.payment_mode_public()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('sandbox', coalesce((select s.sandbox from public.payment_provider_settings s where s.id = 'default'), true))
   where auth.uid() is not null;
$$;

revoke all on function public.payment_mode_public() from public, anon;
grant execute on function public.payment_mode_public() to authenticated;
