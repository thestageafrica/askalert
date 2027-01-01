-- Undo 20261211000556_refund_status_words.sql
select public.migration_patch('556 down', 'public.refund_status_is_paid(text)', array[
  $o$'completed-preauth', 'successful')$o$, $n$'completed-preauth')$n$]);
drop function if exists public.service_refund_saved_message(uuid);
notify pgrst, 'reload schema';
