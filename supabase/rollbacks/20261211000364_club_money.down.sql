drop function if exists public.admin_list_club_orders(uuid);
drop function if exists public.admin_club_order_evidence(uuid);
drop function if exists public.admin_add_club_cost(uuid, text, integer, text);
drop function if exists public.admin_club_batch_money(uuid);
alter table public.club_settings drop column if exists refund_reserve_pct;
notify pgrst, 'reload schema';
