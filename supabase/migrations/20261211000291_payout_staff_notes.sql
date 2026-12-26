-- =============================================================================
-- Migration 291: the notes staff write on a payout (release note, review note, manual payment reason) can no longer
-- be selected by a signed-in user. The paid date, bank reference and fee override stay readable.
-- Down: supabase/rollbacks/20261211000291_payout_staff_notes.down.sql
-- =============================================================================

-- Migration 290 left column grants, so single columns can be taken back.
revoke select (release_note, review_note, manual_reason) on public.payouts from authenticated;

-- Admins read them with the staff ids.
create or replace function public.admin_payout_staff(p_ids uuid[])
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_object_agg(o.id, jsonb_build_object('released_by', o.released_by, 'reviewed_by', o.reviewed_by,
             'manual_paid_by', o.manual_paid_by, 'fee_override_by', o.fee_override_by, 'handled_by', o.handled_by,
             'release_note', o.release_note, 'review_note', o.review_note, 'manual_reason', o.manual_reason))
      from public.payouts o where o.id = any(p_ids)), '{}'::jsonb);
end;
$$;
revoke all on function public.admin_payout_staff(uuid[]) from public, anon;
grant execute on function public.admin_payout_staff(uuid[]) to authenticated, service_role;
