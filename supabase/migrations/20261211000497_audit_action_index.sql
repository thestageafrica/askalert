-- The admin page "Paying in parts" read the whole audit log to find 20 lines of history, and was cut off when the log grew.
-- Pages that ask for one kind of action now go straight to it.
-- Down: supabase/rollbacks/20261211000497_audit_action_index.down.sql
create index if not exists audit_log_action_idx on public.audit_log (action, created_at desc);
