-- Rollback: 20261210000011_fix_list_avatar_queue_and_counts
drop function if exists public.avatar_queue_counts();
-- list_avatar_queue / trigger body restored by redeploying prior migrations if needed.
