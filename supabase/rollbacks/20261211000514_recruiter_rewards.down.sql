-- Takes migration 514 off. It stops if any reward was paid: those rows are the record of money that left. Export them first, then delete them.
do $$
begin
  if exists (select 1 from public.recruiter_rewards where status = 'paid') then raise exception 'recruiter rewards were paid: export recruiter_rewards first'; end if;
end;
$$;
select cron.unschedule('askalert-recruiter-rewards') where exists (select 1 from cron.job where jobname = 'askalert-recruiter-rewards');
drop trigger if exists recruiter_switch_guard on public.feature_switches;
drop function if exists public.admin_recruiter_books(), public.admin_save_recruiter_amount(text, integer, text), public.admin_save_recruiter_terms(text, text), public.admin_recruiter_setup(), public.admin_stop_recruiter(uuid, text),
  public.admin_recruiter_review(uuid, text, text), public.admin_recruiter_pay(uuid, text, text), public.admin_recruiter_rewards(text), public.recruiter_join(integer, boolean), public.my_recruiter(), public.recruiter_run(),
  public.recruiter_check(uuid), public.recruiter_cancel(uuid, text), public.recruiter_marks(uuid), public.recruiter_amount(text), public.recruiter_open(), public.recruiter_spent(), public.recruiter_tell(uuid, text, text, text),
  public.recruiter_audit(text, uuid, jsonb), public.recruiter_switch_guard();
drop table if exists public.recruiter_rewards, public.recruiter_amounts, public.recruiters, public.recruiter_terms;
delete from public.plan_notices where kind = 'recruiter';
alter table public.plan_notices drop constraint plan_notices_kind_check;
alter table public.plan_notices add constraint plan_notices_kind_check check (kind in ('reminder', 'nudge', 'receipt'));
delete from public.notifications where event_type = 'recruiter.update';
delete from public.notification_templates where event_key = 'recruiter.update';
delete from public.price_changes where key in ('recruiter_reward', 'recruiter_month_cap', 'recruiter_budget', 'recruiter_tax');
delete from public.price_settings where key in ('recruiter_reward', 'recruiter_month_cap', 'recruiter_budget', 'recruiter_tax');
delete from public.feature_switches where key = 'recruiter_rewards_enabled';
notify pgrst, 'reload schema';
