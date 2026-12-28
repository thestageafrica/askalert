-- Undo 20261211000376_public_plan_catalog.sql
drop function if exists public.public_plan_catalog();
notify pgrst, 'reload schema';
