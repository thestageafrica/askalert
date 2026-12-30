-- Takes migration 510 off. Every prospect, invite link and first-touch record is deleted with its table.
select cron.unschedule('askalert-prospects');
drop trigger if exists zz_supply_prospect on public.vendor_profiles;
drop function if exists public.admin_supply_report(text, date, date), public.prospects_run(), public.prospect_on_vendor_approved(), public.vendor_nominate(text), public.my_vendor_invites(),
  public.vendor_invite_claim(text, timestamptz), public.admin_revoke_recruit_invite(uuid, text), public.admin_list_recruit_invites(), public.admin_make_recruit_invite(text, uuid, text),
  public.admin_delete_prospect(uuid, text, boolean), public.admin_set_prospect_stage(uuid, text), public.admin_save_prospect(uuid, jsonb, jsonb, boolean), public.admin_get_prospect(uuid),
  public.admin_list_prospects(text, text, text, text, boolean, integer, integer), public.admin_save_recruit_source(text, text, boolean), public.admin_list_recruit_sources(),
  public.recruit_invite_code(), public.prospect_move(uuid, text, uuid), public.supply_audit(text, uuid, jsonb), public.prospect_phone(text), public.prospect_rank(text), public.supply_staff(text[]);
drop table if exists public.recruit_touches, public.recruit_invites, public.prospect_stages, public.prospect_do_not_contact, public.prospect_contacts, public.prospects, public.recruit_sources;
delete from public.price_changes where key in ('prospect_keep_days', 'invite_remember_days', 'vendor_nominations_max');
delete from public.price_settings where key in ('prospect_keep_days', 'invite_remember_days', 'vendor_nominations_max');
delete from public.feature_switches where key = 'vendor_nominations_enabled';
notify pgrst, 'reload schema';
