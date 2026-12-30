-- Plan and usage failed for a person with two WhatsApp numbers: the count of free asks was read as if there were one number per person
-- (docs/USER_ID_AUDIT.md, part b). The same function tells the WhatsApp worker which plan somebody is on.
-- Down: supabase/rollbacks/20261211000515_plan_state_two_numbers.down.sql

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('515', p_sig, p_pairs);
$$;

-- The free asks of all their numbers together. "Reset usage" already clears every number of the person.
select pg_temp.patch('public.get_plan_state_for_user(uuid, text)', array[
  $a$      select free_requests_used from public.whatsapp_identities where user_id = v_uid$a$,
  $b$      select sum(wi.free_requests_used)::integer from public.whatsapp_identities wi where wi.user_id = v_uid$b$]);
