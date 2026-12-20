-- Rollback for migration 130. Restores the browser's access to notification_send_test (migration 110).
grant execute on function public.notification_send_test(text) to authenticated;
drop function if exists public.notification_test_push_begin(uuid, text);
drop table if exists public.notification_test_pushes;
