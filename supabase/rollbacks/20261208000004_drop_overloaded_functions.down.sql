-- Rollback: recreate the dropped compat shims and remove the replay function.
-- WARNING: recreating these will re-introduce the ambiguous-overload bug.
-- Only run this if you need to test the old code path.

drop function if exists public.service_replay_dead_letter_job(uuid);

-- Restore 5-arg service_apply_flutterwave_charge wrapper.
create or replace function public.service_apply_flutterwave_charge(
  p_tx_ref            text,
  p_provider_ref      text,
  p_provider_event_id text,
  p_amount_minor      integer,
  p_currency          text default 'NGN'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.service_apply_flutterwave_charge(
    p_tx_ref, p_provider_ref, p_provider_event_id,
    p_amount_minor, p_currency,
    'successful'
  );
end;
$$;

grant execute on function public.service_apply_flutterwave_charge(text, text, text, integer, text)
  to service_role;
