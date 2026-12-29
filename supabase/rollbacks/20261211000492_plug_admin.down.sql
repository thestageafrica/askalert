-- Down for 20261211000492_plug_admin.sql. Staff lose the Plug screens; nothing stored is lost.
drop trigger if exists plug_budget_warn on public.plug_budget;
drop function if exists public.admin_plug_export(text, date, date), public.admin_plug_report(date, date), public.admin_plug_rewards(text, text, date, date, integer, integer),
  public.admin_plug_revoke_code(uuid, text), public.admin_plug_find_code(text), public.admin_plug_end_referral(uuid, text), public.admin_plug_reviews(text, integer),
  public.admin_plug_referrals(text, text, text, date, date, integer, integer), public.plug_budget_warn(), public.plug_budget_state(), public.plug_day(date, boolean), public.plug_staff(boolean);
notify pgrst, 'reload schema';
