-- Migration 132: fixed in-app copy for five buyer milestones that fell back to "There is an update on your ask."
--
-- Found in the notification audit (docs/notifications-push-audit.md): buyer_milestone_copy had no text for inspection_scheduled,
-- check_in_code, quote_ready_approve, job_started and claim_update, so a buyer saw a title made from the milestone name
-- ("Check In Code") over "There is an update on your ask." unless the writer passed its own text.
--
-- buyer_milestone_copy is wrapped (migration 105): buyer_milestone_copy(...) -> buyer_milestone_copy_base(...). The five are
-- added in the base, so migration 105 can still be replayed on top of this one (scenario 164 does) without losing them.
-- The existing base is kept as buyer_milestone_copy_base_pre132 and answers every other milestone unchanged.
-- Writers that pass their own title and body (inspection_scheduled with a visit time) still win: buyer_fanout_milestone uses
-- the payload text first.
-- Down: supabase/rollbacks/20261211000132_milestone_copy_five_milestones.down.sql

do $$
begin
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.proname = 'buyer_milestone_copy_base_pre132') then
    alter function public.buyer_milestone_copy_base(text) rename to buyer_milestone_copy_base_pre132;
  end if;
end;
$$;

create or replace function public.buyer_milestone_copy_base(p_milestone text)
returns jsonb
language sql
immutable
as $$
  select case p_milestone
    when 'inspection_scheduled' then jsonb_build_object(
      'title', 'Inspection scheduled',
      'body', 'A visit is booked. Bring the check-in code when the vendor arrives.',
      'event_type', 'reminder')
    when 'check_in_code' then jsonb_build_object(
      'title', 'Your check-in code',
      'body', 'Share this code only with the AskAlert vendor at the door.',
      'event_type', 'reminder')
    when 'quote_ready_approve' then jsonb_build_object(
      'title', 'Quote ready to approve',
      'body', 'The on-site quote is ready. Review and approve it in the app.',
      'event_type', 'reminder')
    when 'job_started' then jsonb_build_object(
      'title', 'Job started',
      'body', 'The vendor marked the job as started.',
      'event_type', 'reminder')
    when 'claim_update' then jsonb_build_object(
      'title', 'Claim update',
      'body', 'There is an update on your claim.',
      'event_type', 'reminder')
    else public.buyer_milestone_copy_base_pre132(p_milestone)
  end;
$$;
