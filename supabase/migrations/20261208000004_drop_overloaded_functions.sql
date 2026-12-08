-- Drop overloaded functions that cause "Could not choose the best candidate"
-- errors when called via PostgREST/supabase-js.
--
-- Root cause: PostgreSQL cannot resolve named-parameter calls when two
-- overloads share parameter names and differ only in count with defaults.
-- PostgREST sends all params as named arguments; with two overloads both
-- callable via the given names, it throws SQLSTATE 42725.
--
-- Functions with >1 overload before this migration:
--   service_apply_flutterwave_charge (6-arg real impl + 5-arg compat wrapper)
--   desk_poll (4-arg current + 3-arg legacy)
--
-- Keep one signature per function. Drop the compat shims.

-- ---------------------------------------------------------------------------
-- 1. service_apply_flutterwave_charge
-- ---------------------------------------------------------------------------
-- Keep:  6-arg (text, text, text, integer, text, text) — real implementation
--          p_tx_ref, p_provider_ref, p_provider_event_id, p_amount_minor,
--          p_currency default 'NGN', p_flw_status default 'successful'
-- Drop:  5-arg (text, text, text, integer, text) — backward-compat wrapper
--
-- process-jobs calls with all 6 named args including p_flw_status.
-- The 5-arg wrapper was kept for the old p88 caller which no longer exists.

drop function if exists public.service_apply_flutterwave_charge(
  text, text, text, integer, text
);

-- Re-assert grants on the surviving 6-arg signature (belt-and-suspenders).
revoke all on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 2. desk_poll
-- ---------------------------------------------------------------------------
-- Keep:  4-arg (bigint, bigint, uuid, integer) — dual-cursor, used by admin
--          p_since_message_seq, p_since_thread_seq, p_thread_id,
--          p_thread_list_limit
-- Drop:  3-arg (bigint, uuid, integer) — legacy single-cursor
--          p_since_seq, p_thread_id, p_thread_list_limit

drop function if exists public.desk_poll(bigint, uuid, integer);

-- ---------------------------------------------------------------------------
-- 3. service_replay_dead_letter_job — re-enqueue a job from job_dead_letters
-- ---------------------------------------------------------------------------
-- Call site: admin SQL editor, admin RPC, or the CI replay below.
-- p_id: the UUID primary key of the job_dead_letters row.
-- After re-enqueue the dead-letter row is deleted so it doesn't re-appear.

create or replace function public.service_replay_dead_letter_job(
  p_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.job_dead_letters;
  v_new_msg_id bigint;
begin
  select * into v_row from public.job_dead_letters where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'dead_letter_not_found');
  end if;

  -- Re-enqueue: strip 'attempts' so it retries fresh, keep all other fields.
  perform public.enqueue_job(v_row.payload - 'attempts');

  -- Remove the dead-letter row so the admin queue looks clean.
  delete from public.job_dead_letters where id = p_id;

  return jsonb_build_object(
    'ok', true,
    'replayed_id', p_id,
    'job_type', v_row.payload ->> 'type',
    'original_error', v_row.error_code
  );
end;
$$;

revoke all on function public.service_replay_dead_letter_job(uuid) from public, anon, authenticated;
grant execute on function public.service_replay_dead_letter_job(uuid) to service_role;
