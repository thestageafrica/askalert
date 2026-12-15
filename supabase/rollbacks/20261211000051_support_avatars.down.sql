-- Rollback for 20261211000051_support_avatars.sql: case_json returns to the version without photos.
create or replace function public.case_json(p_kind text, p_id uuid, p_viewer text)
returns jsonb language sql stable security definer set search_path = public as $$
  select v || jsonb_build_object(
    'payout_frozen', coalesce((v->>'booking_id') is not null and exists (
      select 1 from public.payouts po
       where po.booking_id = (v->>'booking_id')::uuid and po.status = 'pending' and po.frozen)
      and (v->>'status') in ('open', 'under_review'), false))
  from (select public.case_json_base(p_kind, p_id, p_viewer) as v) x;
$$;
revoke all on function public.case_json(text, uuid, text) from public, anon, authenticated;
drop function if exists public.my_staff_avatar();
drop function if exists public.set_my_staff_avatar(text);
alter table public.profiles drop column if exists staff_avatar_url;
