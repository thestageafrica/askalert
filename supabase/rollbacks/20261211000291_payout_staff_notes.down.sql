-- Rollback of migration 291. The three notes become selectable again, as before.
grant select (release_note, review_note, manual_reason) on public.payouts to authenticated;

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
             'manual_paid_by', o.manual_paid_by, 'fee_override_by', o.fee_override_by, 'handled_by', o.handled_by))
      from public.payouts o where o.id = any(p_ids)), '{}'::jsonb);
end;
$$;
revoke all on function public.admin_payout_staff(uuid[]) from public, anon;
grant execute on function public.admin_payout_staff(uuid[]) to authenticated, service_role;
