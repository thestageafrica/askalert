-- Admin, WhatsApp templates: each template that is live in Meta but not used by the code shows when it was last read from Meta.
-- Down: supabase/rollbacks/20261211000506_live_template_sync_time.down.sql
create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('506', p_sig, p_pairs);
$$;
select pg_temp.patch('public.admin_live_templates()', array[
  $a$'status', l.status, 'body', l.body)$a$, $b$'status', l.status, 'body', l.body, 'synced_at', l.synced_at)$b$]);
notify pgrst, 'reload schema';
