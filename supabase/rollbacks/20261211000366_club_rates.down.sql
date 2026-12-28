drop function if exists public.admin_club_rates();
drop function if exists public.admin_set_club_rate(integer, text, text);
alter table public.club_settings drop column if exists reprice_threshold_pct;
drop table if exists public.club_rates;
notify pgrst, 'reload schema';
