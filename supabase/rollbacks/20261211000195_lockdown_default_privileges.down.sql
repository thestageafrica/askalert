-- Rollback of 20261211000195_lockdown_default_privileges. This re-opens what the migration closed.

alter default privileges grant execute on functions to public;
alter default privileges in schema public grant execute on functions to anon, authenticated;
alter default privileges in schema public grant insert, update, delete, truncate on tables to anon;
alter default privileges in schema public grant truncate on tables to authenticated;

notify pgrst, 'reload schema';
