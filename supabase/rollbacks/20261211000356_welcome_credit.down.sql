drop trigger if exists vendor_profiles_welcome_credit on public.vendor_profiles;
drop function if exists public.give_welcome_credit();
notify pgrst, 'reload schema';
