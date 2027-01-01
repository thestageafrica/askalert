/** Migrations 544 and 545 change functions of 295 and 538 to 543. A test that takes one of those back undoes these first, last one first. */
import { readFileSync } from 'node:fs';

const LATER = ['20261211000544_editable_limits', '20261211000545_refund_status_tracking', '20261211000546_refund_words_follow_saved_rule', '20261211000547_screen_settings', '20261211000548_club_hub_name', '20261211000549_export_interest_list', '20261211000550_export_needs_plan', '20261211000551_club_public_pages', '20261211000552_changes_after_approval', '20261211000553_background_load', '20261211000557_account_notices', '20261211000558_mail_fields_support_badge', '20261211000559_blog_manager_and_seo', '20261211000560_security_monitoring', '20261211000561_staff_profile_and_push', '20261211000562_window_reminder', '20261211000563_popup_behaviour'];
const file = (dir, name, end) => readFileSync(new URL(`../../supabase/${dir}/${name}${end}`, import.meta.url), 'utf8').replace(/\r/g, '');

export const laterOff = async (ctx) => { for (const name of [...LATER].reverse()) await ctx.admin.query(file('rollbacks', name, '.down.sql')); };
export const laterOn = async (ctx) => { for (const name of LATER) await ctx.admin.query(file('migrations', name, '.sql')); };
