drop function if exists public.service_vendor_bank_notice_done(uuid);
drop function if exists public.service_vendor_bank_notice_claim(integer);
drop function if exists public.admin_decide_bank_review(uuid, boolean, text);
alter function public.admin_decide_bank_review_base(uuid, boolean, text) rename to admin_decide_bank_review;
grant execute on function public.admin_decide_bank_review(uuid, boolean, text) to authenticated;
drop table if exists public.vendor_bank_wa_notices;
create or replace function public.service_vendor_bank_answer(p_user_id uuid, p_check_id uuid, p_yes boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c   public.vendor_bank_checks;
  v_out jsonb;
begin
  select c0.* into c from public.vendor_bank_checks c0
    join public.vendor_profiles vp on vp.id = c0.vendor_profile_id
   where c0.id = p_check_id and vp.user_id = p_user_id
   for update of c0;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if c.status = 'confirmed' then
    return jsonb_build_object('status', 'confirmed', 'already', true);
  end if;
  if c.status <> 'resolved' or c.expires_at <= timezone('utc', now()) then
    return jsonb_build_object('status', 'expired');
  end if;
  if not p_yes then
    update public.vendor_bank_checks
       set status = 'rejected', pending_subaccount_ref = null, pending_beneficiary_ref = null
     where id = c.id;
    return jsonb_build_object('status', 'discarded');
  end if;
  if c.name_match <> 'match' then
    perform public.service_vendor_bank_queue_review(c.id);
    return jsonb_build_object('status', 'pending_review');
  end if;
  if c.pending_subaccount_ref is null then
    return jsonb_build_object('status', 'expired');
  end if;
  begin
    v_out := public.service_vendor_bank_confirm(c.id, c.pending_subaccount_ref);
  exception when others then
    if sqlerrm like '%identity_not_verified%' then
      return jsonb_build_object('status', 'identity_not_verified');
    end if;
    return jsonb_build_object('status', 'expired');
  end;
  if c.pending_beneficiary_ref is not null then
    perform public.service_vendor_bank_set_beneficiary(p_user_id, c.pending_beneficiary_ref);
  end if;
  update public.vendor_bank_checks set pending_subaccount_ref = null, pending_beneficiary_ref = null where id = c.id;
  return jsonb_build_object('status', 'confirmed', 'changed', coalesce((v_out->>'changed')::boolean, false),
                            'paused_until', v_out->>'paused_until');
end;
$$;
revoke all on function public.service_vendor_bank_answer(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.service_vendor_bank_answer(uuid, uuid, boolean) to service_role;
