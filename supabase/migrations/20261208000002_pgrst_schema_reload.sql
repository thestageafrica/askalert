-- Notify PostgREST to reload its schema cache after the payment columns
-- migration (20261208000001). Without this, selecting the new columns by name
-- from the JS client causes a 42703 "column does not exist" error until the
-- next scheduled reload (usually ~5 min). This fires it immediately.
select pg_notify('pgrst', 'reload schema');
