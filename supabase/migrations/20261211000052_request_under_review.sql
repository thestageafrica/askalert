-- =============================================================================
-- A request whose booking has an open dispute says so: each request the buyer reads carries
-- under_review = true while a dispute on its booking is open or under review.
-- Down: supabase/rollbacks/20261211000052_request_under_review.down.sql
-- =============================================================================
create or replace function public.request_has_open_dispute(p_request_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.claims c
      join public.bookings b on b.id = c.booking_id
      join public.missions m on m.id = b.mission_id
     where m.request_id = p_request_id and c.status in ('open', 'under_review'));
$$;
revoke all on function public.request_has_open_dispute(uuid) from public, anon, authenticated;

alter function public.buyer_list_requests() rename to buyer_list_requests_base;
revoke all on function public.buyer_list_requests_base() from public, anon, authenticated;
grant execute on function public.buyer_list_requests_base() to service_role;

create or replace function public.buyer_list_requests()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(e || jsonb_build_object('under_review', public.request_has_open_dispute((e->>'id')::uuid))
                            order by o), '[]'::jsonb)
    from jsonb_array_elements(public.buyer_list_requests_base()) with ordinality as t(e, o);
$$;
revoke all on function public.buyer_list_requests() from public, anon;
grant execute on function public.buyer_list_requests() to authenticated;

alter function public.buyer_get_request(uuid) rename to buyer_get_request_base;
revoke all on function public.buyer_get_request_base(uuid) from public, anon, authenticated;
grant execute on function public.buyer_get_request_base(uuid) to service_role;

create or replace function public.buyer_get_request(p_request_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case when v is null then null
              else v || jsonb_build_object('under_review', public.request_has_open_dispute(p_request_id)) end
    from (select public.buyer_get_request_base(p_request_id) as v) x;
$$;
revoke all on function public.buyer_get_request(uuid) from public, anon;
grant execute on function public.buyer_get_request(uuid) to authenticated;
