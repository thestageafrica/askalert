-- Rollback: 20261210000013_mode_separate_profile_avatars
drop function if exists public.get_my_profile_avatar(text);
