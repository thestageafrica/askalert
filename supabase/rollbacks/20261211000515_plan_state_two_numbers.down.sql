-- Takes migration 515 off. Plan and usage fails again for a person with two WhatsApp numbers.
create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('515-down', p_sig, p_pairs);
$$;
select pg_temp.patch('public.get_plan_state_for_user(uuid, text)', array[
  $a$      select sum(wi.free_requests_used)::integer from public.whatsapp_identities wi where wi.user_id = v_uid$a$,
  $b$      select free_requests_used from public.whatsapp_identities where user_id = v_uid$b$]);
