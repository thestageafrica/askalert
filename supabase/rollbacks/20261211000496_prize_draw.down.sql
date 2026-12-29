-- Down for 20261211000496_prize_draw.sql. Draws and winners stay stored. Delivery details and the record of steps are lost: export them first.
select cron.unschedule('askalert-prize-draw');
drop function if exists public.prize_public(uuid), public.my_prize(text), public.admin_prize_draws(), public.prize_run(), public.admin_prize_fulfil(uuid, text, text, text), public.admin_prize_details(uuid, text),
  public.my_prize_confirm(uuid, boolean, jsonb), public.admin_prize_forfeit(uuid, text), public.prize_pass_on(uuid, text, text), public.service_prize_mailed(uuid, boolean), public.service_prize_missed(uuid),
  public.service_prize_draw(uuid, bigint, text), public.service_prize_work(), public.admin_prize_draw_without(uuid, text), public.admin_prize_confirm_draw(uuid), public.admin_prize_ask_draw(uuid),
  public.prize_finish(uuid, text), public.prize_winner_add(uuid), public.prize_index(text, text, text, integer), public.prize_mode(public.prize_campaigns), public.prize_givers(text);
drop table if exists public.prize_fulfilments, public.prize_winner_details;
alter table public.prize_winners drop column if exists mailed_at, drop column if exists mail_tries;
notify pgrst, 'reload schema';
