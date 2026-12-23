-- New functions are closed to anon and signed-in users until a migration grants them. New tables give anon no writes.
-- Rollback: supabase/rollbacks/20261211000195_lockdown_default_privileges.down.sql

-- PUBLIC's default execute is global, so it cannot be removed per schema.
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
alter default privileges in schema public grant execute on functions to service_role;
alter default privileges in schema public revoke insert, update, delete, truncate on tables from anon;
alter default privileges in schema public revoke truncate on tables from authenticated;

notify pgrst, 'reload schema';
