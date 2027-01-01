import { z } from 'zod';

export const featureSwitchesSchema = z.array(z.object({ key: z.string(), enabled: z.boolean(), reason: z.string().nullable(), updated_at: z.string() }));
export type FeatureSwitch = z.infer<typeof featureSwitchesSchema>[number];

const SWITCH_NAMES: Record<string, string> = {
  whatsapp_window_reminder_enabled: 'WhatsApp: a short reminder before the 24-hour window closes, with a “Keep chat open” button (each one can cost a WhatsApp message; see Health, WhatsApp window)',
  security_monitor_enabled: 'Security: watch for attacks and write them in the security log',
  security_auto_block_enabled: 'Security: block by itself, only for detectors set to “Block by itself” (needs the security log on)',
  admin_push_enabled: 'Push notices for staff: bell notices and security alerts on their own devices (needs the two ADMIN_VAPID keys on the server)',
  buyer_home_export_section: 'Ivy Club Export on the buyer home screen: “Made in Nigeria” with pictures, and the full list in the app',
  public_export_page: 'Public page askalert.com/export: anyone can look at Export products without signing in (needs Ivy Club on)',
  public_import_page: 'Public page askalert.com/import: anyone can look at open shipments without signing in (needs Ivy Club on)',
  public_home_export_import_sections: 'askalert.com homepage: the “Ivy Club Import” and “Ivy Club Export” parts (needs Ivy Club on; the links show only while each page is on)',
  export_requires_plan: 'Export: joining and showing products needs a paid vendor plan (works only once Export is open; turn it on before you open Export)',
  export_open: 'Export is open. Leave it off: the pages where vendors list products are not built yet, and the vendor page says “Coming soon”',
  export_open_notice: 'Export: tell interested vendors that Ivy Club Export is open (in-app notice, sent by a button under Ivy Club, Export, Interest)',
  export_open_buyer_notice: 'Export: tell interested buyers that Ivy Club Export is open (in-app notice, sent by a button under Ivy Club, Export, Interest)',
  vendor_rate_cards_page: 'Old “Rate cards” page for vendors: it does not save, so it is hidden (prices are on the Services page)',
  blog_enabled: 'Blog: the public blog, the homepage section and “From AskAlert” in the apps',
  admin_mail_enabled: 'Admin mail: staff can write an email to one person, a few people or an audience',
  announcements_enabled: 'Announcements: bell notices, banners, popups and WhatsApp to people whose 24-hour window is open',
  announcements_whatsapp_promo: 'Offers on WhatsApp: only to people who turned on “Offers and news” (needs approved wording)',
  trust_enabled: 'Trust signals: note sign-ins and rank flags in the Trust center. Watching only (needs approved privacy wording)',
  trust_enforce: 'Act on trust flags: rewards wait, the second step is asked again, an address with many failed sign-ins is blocked for an hour',
  trust_auto_suspend: 'Suspend by itself: only for a Critical trust flag with two strong signals. Staff still see every one',
  account_enforcement: 'Account actions: restrictions, suspensions and bans really block (try the preview on the Appeals page first; needs approved wording)',
  whatsapp_bsuid_send: 'Send WhatsApp messages to accounts that hide their number (turn on only after Meta’s send field is confirmed)',
  floating_whatsapp_enabled: 'askalert.com: the round green WhatsApp button in the corner (words and pages under Settings, Website)',
  install_prompt_enabled: 'askalert.com: the Install AskAlert pull-up for visitors whose browser can install it',
  newsletter_enabled: 'askalert.com: the newsletter box (needs the office address and a mail check: use Check and turn on under Settings, Website)',
  buyer_banner_art: 'Buyer home screen: the soft picture behind the top banner (words and buttons do not change)',
  contact_draft_banner: 'Contact page: keep the DRAFT notice at the top until the wording is approved',
  staged_payout: 'Let buyers pay in two parts (see Paying in parts; needs approved terms)',
  sandbox_purchases: 'Test purchases with no payment (sandbox only)',
  window_prompt_enabled: 'WhatsApp window: the card, the pull-up and the short answer to "Hi"',
  credit_packs: 'Credit packs',
  usage_history: 'Usage screens',
  chat_photos_buyer: 'Chat photos: buyers',
  chat_photos_vendor: 'Chat photos: vendors',
  chat_photo_retention: 'Delete old chat photos (not while a claim is open). The number of days is under Usage costs and limits',
  lead_pricing: 'Charge vendors a lead price when they quote',
  club_enabled: 'Ivy Business Club (Import in buyer mode, Export in vendor mode)',
  chat_media_into_whatsapp: 'Send the checked copy of a WhatsApp photo into the other person’s WhatsApp (senders on a paid plan; needs approved privacy wording)',
  chat_image_text_check: 'Read words in chat photos to find numbers and links (needs approved privacy wording and a connected reader)',
  assist_reads_images: 'Assist and Autopilot read photos (needs approved consent wording; not built)',
  assist_reads_voice: 'Assist and Autopilot read voice notes (needs approved consent wording; not built)',
  club_payments: 'Ivy Business Club payments (sandbox only)',
  club_whatsapp_join: 'Ivy Club: join with a WhatsApp code and get the group link (off: join in the app, no link)',
  club_savings_claims: 'Ivy Club: show price comparisons (needs approved wording; each needs stored evidence)',
  club_uncollected_policy: 'Ivy Club: reminders and a "Not collected" list for goods left past the last day (needs approved wording)',
  club_dollar_payments: 'Ivy Club: pay in dollars (test mode only; needs legal approval)',
  plug_enabled: 'Plug Track: invite codes, links and rewards (needs approved terms and privacy wording)',
  prize_draw_enabled: 'Prize Draw (cannot go on before the legal sign-off is recorded)',
  places_autocomplete_enabled: 'Google Places: vendors can find their business when they sign up (needs the key and a cap)',
  places_check_enabled: 'Google Places: staff can check a vendor’s listing (needs the key and a cap)',
  places_research_enabled: 'Google Places: staff can search for businesses (needs the key and a cap)',
  channel_enabled: 'WhatsApp Channel: the public address and the invitations (see Community and Channel; needs the link)',
  recruit_tasks_enabled: 'Finding vendors: recruiting tasks open by themselves where requests wait',
  demand_rematch_enabled: 'Finding vendors: when a vendor is approved, send them the requests that still wait',
  manual_match_enabled: 'Match by hand: staff pick vendors for requests that wait, and the buyer can ask',
  recruiter_rewards_enabled: 'Recruiter rewards: cash for people who bring vendors (needs approved terms and a budget)',
  vendor_nominations_enabled: 'Finding vendors: an approved vendor can share invite links with colleagues',
  plug_referral_code_field: 'Plug Track: referral code box on the sign-up page',
};
/** The names shown on the Features tab, for its search. */
export const FEATURE_NAMES: readonly string[] = Object.values(SWITCH_NAMES);
export const featureName = (key: string): string => SWITCH_NAMES[key] ?? key.replaceAll('_', ' ');

export const creditPacksSchema = z.array(z.object({
  id: z.string(),
  mode: z.enum(['buyer', 'vendor']),
  price_minor: z.number().int(),
  bonus_minor: z.number().int(),
  label: z.string(),
  sort_order: z.number().int(),
  enabled: z.boolean(),
  popular: z.boolean(),
  version: z.number().int(),
}));
export type AdminCreditPack = z.infer<typeof creditPacksSchema>[number];

export const walletLedgerSchema = z.object({
  balance_minor: z.number().int(),
  rows: z.array(z.object({ id: z.string(), entry_type: z.string(), amount_credits: z.number().int(), balance_after: z.number().int(), reason: z.string(), created_at: z.string(), staff_id: z.string().nullish() })),
});
export type WalletLedger = z.infer<typeof walletLedgerSchema>;
