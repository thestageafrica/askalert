-- =============================================================================
-- WhatsApp bank account: tell the vendor when an admin approves or rejects the account they sent
-- on WhatsApp, and let them finish there. The message is free-form, so it goes out only inside the
-- 24-hour window; outside it, it waits and goes when the vendor next writes. The in-app notice
-- is unchanged.
-- Down: supabase/rollbacks/20261211000060_bank_decision_whatsapp.down.sql
-- =============================================================================
create table if not exists public.vendor_bank_wa_notices (
  check_id     uuid primary key references public.vendor_bank_checks (id) on delete cascade,
  user_id      uuid not null,
  decision     text not null check (decision in ('approved', 'rejected')),
  created_at   timestamptz not null default timezone('utc', now()),
  delivered_at timestamptz
);
alter table public.vendor_bank_wa_notices enable row level security;

-- Sending the account to review on WhatsApp marks the check, so the answer goes back there.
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
    -- The decision is sent back on WhatsApp, where the vendor asked.
    update public.vendor_bank_checks set channel = 'whatsapp' where id = c.id;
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

-- The admin decision stays as it is; a WhatsApp check also queues one notice.
alter function public.admin_decide_bank_review(uuid, boolean, text) rename to admin_decide_bank_review_base;
revoke all on function public.admin_decide_bank_review_base(uuid, boolean, text) from public, anon, authenticated;

create or replace function public.admin_decide_bank_review(p_check_id uuid, p_approve boolean, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_out jsonb;
  c     public.vendor_bank_checks;
  v_uid uuid;
begin
  v_out := public.admin_decide_bank_review_base(p_check_id, p_approve, p_reason);
  select * into c from public.vendor_bank_checks where id = p_check_id;
  if c.channel = 'whatsapp' then
    select user_id into v_uid from public.vendor_profiles where id = c.vendor_profile_id;
    insert into public.vendor_bank_wa_notices (check_id, user_id, decision)
    values (c.id, v_uid, case when p_approve then 'approved' else 'rejected' end)
    on conflict (check_id) do nothing;
  end if;
  return v_out;
end;
$$;
revoke all on function public.admin_decide_bank_review(uuid, boolean, text) from public, anon;
grant execute on function public.admin_decide_bank_review(uuid, boolean, text) to authenticated;

create or replace function public.service_vendor_bank_notice_claim(p_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_out jsonb := '[]'::jsonb;
  r record;
  v_ident record;
begin
  for r in
    select n.check_id, n.user_id, n.decision, c.bank_name, c.account_last4
      from public.vendor_bank_wa_notices n
      join public.vendor_bank_checks c on c.id = n.check_id
     where n.delivered_at is null
     order by n.created_at
     limit greatest(p_limit, 1)
  loop
    select wi.id, wi.last_inbound_at, wi.opted_out_at into v_ident
      from public.whatsapp_identities wi
     where wi.user_id = r.user_id and not wi.blocked and not wi.unreachable
     order by wi.last_inbound_at desc nulls last limit 1;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'check_id', r.check_id, 'decision', r.decision, 'bank_name', r.bank_name, 'last4', r.account_last4,
      'identity_id', v_ident.id, 'last_inbound_at', v_ident.last_inbound_at, 'opted_out_at', v_ident.opted_out_at));
  end loop;
  return v_out;
end;
$$;
revoke all on function public.service_vendor_bank_notice_claim(integer) from public, anon, authenticated;
grant execute on function public.service_vendor_bank_notice_claim(integer) to service_role;

create or replace function public.service_vendor_bank_notice_done(p_check_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.vendor_bank_wa_notices set delivered_at = timezone('utc', now()) where check_id = p_check_id;
$$;
revoke all on function public.service_vendor_bank_notice_done(uuid) from public, anon, authenticated;
grant execute on function public.service_vendor_bank_notice_done(uuid) to service_role;
