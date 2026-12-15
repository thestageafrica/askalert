-- =============================================================================
-- Dispute/Support: a case says whether money on its booking is paused, so the page can tell the
-- buyer or vendor the truth in plain words.
-- Down: supabase/rollbacks/20261211000049_case_json_payout_flag.down.sql
-- =============================================================================
alter function public.case_json(text, uuid, text) rename to case_json_base;
revoke all on function public.case_json_base(text, uuid, text) from public, anon, authenticated;

create or replace function public.case_json(p_kind text, p_id uuid, p_viewer text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select v || jsonb_build_object(
    'payout_frozen', coalesce((v->>'booking_id') is not null and exists (
      select 1 from public.payouts po
       where po.booking_id = (v->>'booking_id')::uuid and po.status = 'pending' and po.frozen)
      and (v->>'status') in ('open', 'under_review'), false))
  from (select public.case_json_base(p_kind, p_id, p_viewer) as v) x;
$$;
revoke all on function public.case_json(text, uuid, text) from public, anon, authenticated;
