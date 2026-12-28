-- Undo 20261211000379_plan_restore_and_cost_report.sql
drop function if exists public.admin_restore_plan_version(text, integer, integer, text);
drop function if exists public.admin_plan_versions();
drop trigger if exists plan_versions_keep_price on public.plan_versions;
drop function if exists public.plan_version_keep_price();
drop function if exists public.plan_version_price(public.plan_versions);
alter table public.plan_versions drop column if exists charged_minor;

notify pgrst, 'reload schema';
