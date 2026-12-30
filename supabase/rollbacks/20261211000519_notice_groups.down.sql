-- Takes migration 519 off. The bell counts every notice again. What was marked as read stays read.
create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('519-down', p_sig, p_pairs);
$$;
select pg_temp.patch('public.admin_list_notifications(integer, integer, boolean, text, text)', array[
  $a$
    'groups', public.admin_notice_groups(),$a$, '']);
drop function if exists public.admin_notice_groups(), public.admin_mark_notice_kind_read(text), public.notice_kind(text, text);
notify pgrst, 'reload schema';
