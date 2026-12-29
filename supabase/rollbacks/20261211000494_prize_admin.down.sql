-- Down for 20261211000494_prize_admin.sql. Campaigns stay stored but nobody can change or see them.
drop function if exists public.my_prize_free_entry(uuid, boolean, integer), public.admin_record_legal_signoff(text, text), public.admin_prize_cancel(uuid, text), public.admin_prize_go_live(uuid, text),
  public.admin_prize_image_alt(uuid, text), public.admin_prize_make_seed(uuid), public.admin_save_prize_campaign(uuid, jsonb), public.admin_prize_campaigns(),
  public.prize_agree(uuid, public.prize_campaigns, boolean, integer), public.prize_entry_add(uuid, uuid, text, integer), public.prize_open(public.prize_campaigns), public.prize_eligible(uuid, public.prize_campaigns),
  public.prize_checks(public.prize_campaigns), public.prize_picture(uuid), public.prize_reason(text), public.prize_audit(text, uuid, jsonb), public.prize_closes_at(public.prize_campaigns);
delete from public.price_settings where key in ('prize_freeze_hours', 'prize_claim_days');
notify pgrst, 'reload schema';
