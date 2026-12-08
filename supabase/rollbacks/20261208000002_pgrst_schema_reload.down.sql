-- No rollback needed: pg_notify is a one-shot signal with no persistent state.
select 1;
