import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as club from '../p38-fixtures.mjs';

export const title = 'Usage costs and limits: every moved setting starts at the old figure and is read by the code that charges or checks';

/** The figure each setting replaced. */
const OLD = {
  extra_chat_message: 5,
  chat_messages_per_hour: 60,
  chat_reports_per_hour: 5,
  mistake_reports_per_hour: 10,
  min_vendor_price: 10000,
  landing_example_budget: 15000000,
  waiting_request_days: 7,
  account_reminder_1_hours: 24,
  account_reminder_2_hours: 72,
  claim_link_days: 7,
  request_search_hours: 48,
  outreach_wave_1: 3,
  outreach_wave_2: 3,
  outreach_wait_minutes: 30,
  leads_per_vendor_day: 20,
  price_changes_max: 3,
  credit_pack_preferred: 100000,
  cost_ai_call: 10,
  cost_assist_suggestion: 10,
  cost_autopilot_session: 50,
  cost_stt_minute: 8,
  cost_contact_vendors: 0,
  cost_whatsapp_lead_alert: 10,
  cost_whatsapp_service: 15,
  cost_whatsapp_template: 20,
  plan_reminder_1_days: 7,
  plan_reminder_2_days: 3,
  plan_reminder_3_days: 1,
  allowance_notice_percent: 80,
  invoice_hours: 24,
  service_invoice_hours: 168,
  chat_photo_mb: 5,
  chat_photos_per_hour: 10,
  chat_photos_per_chat: 20,
  case_photo_mb: 5,
  vendor_document_mb: 2,
  profile_photo_kb: 512,
  profile_photos_per_day: 3,
  staff_image_mb: 5,
  staff_file_mb: 16,
  whatsapp_image_mb: 5,
  whatsapp_audio_mb: 16,
  whatsapp_document_mb: 16,
  whatsapp_video_mb: 16,
  whatsapp_media_per_hour: 30,
  whatsapp_photos_per_request: 3, // 4 until migration 403
  voice_notes_per_day: 20,
  chat_photo_days: 30,
  message_media_days: 30,
  message_text_days: 90,
  whatsapp_media_days: 30,
  unlinked_number_days: 90,
  failed_job_days: 30,
  webhook_payload_days: 30,
  push_device_days: 60,
  sign_in_captcha_after: 3,
  sign_in_failures: 8,
  sign_in_lock_minutes: 15,
  sign_in_address_failures: 60,
  second_step_failures: 5,
  second_step_lock_minutes: 15,
  phone_codes_per_hour: 5,
  phone_codes_per_day: 10,
  reset_payout_lock_hours: 72,
  support_cases_per_day: 10,
  support_replies_per_hour: 20,
  quotes_per_minute: 30,
  quotes_per_hour: 200,
  instant_quotes_per_minute: 20,
  instant_quotes_per_hour: 120,
};
/** Read by the job runner through service_media_settings, or by the app through app_limits, not by a database function. */
const JOB_RUNNER = ['whatsapp_image_mb', 'whatsapp_audio_mb', 'whatsapp_document_mb', 'whatsapp_video_mb', 'whatsapp_media_per_hour', 'whatsapp_photos_per_request', 'voice_notes_per_day', 'whatsapp_media_days'];
const APP_ONLY = ['credit_pack_preferred'];
const BUCKET = { chat_photo_mb: 'chat-media', case_photo_mb: 'case-evidence', vendor_document_mb: 'vendor-documents', profile_photo_kb: 'avatars' };

const service = (ctx, sql, params = []) => ctx.as({ role: 'service_role' }, (c) => c.query(sql, params));
const put = (ctx, key, value) => ctx.admin.query('update public.price_settings set value_minor = $2 where key = $1', [key, value]);
/** Runs fn with the setting changed, then puts the old figure back. */
async function given(ctx, key, value, fn) {
  await put(ctx, key, value);
  try { return await fn(); } finally { await put(ctx, key, OLD[key]); }
}

export const tests = [
  {
    name: 'defaults equal the old values',
    async run({ admin }) {
      const live = Object.fromEntries((await admin.query('select key, value_minor from public.price_settings where not on_pricing')).rows.map((r) => [r.key, r.value_minor]));
      // Settings added by later work are not this scenario's.
      for (const [key, value] of Object.entries(OLD)) assert.equal(live[key], value, key);
    },
  },
  ...Object.keys(OLD).map((key) => ({
    name: `${key} is read by its server code`,
    async run(ctx) {
      if (JOB_RUNNER.includes(key)) {
        const seen = await given(ctx, key, OLD[key] - 1, async () => (await service(ctx, 'select public.service_media_settings() as r')).rows[0].r[key]);
        assert.equal(seen, OLD[key] - 1);
        return;
      }
      if (APP_ONLY.includes(key)) {
        const buyer = await club.buyer(ctx);
        assert.equal(await given(ctx, key, 500000, async () => (await club.one(ctx, buyer, 'select public.app_limits() as r', []))[key]), 500000);
        return;
      }
      if (BUCKET[key]) {
        const { rows } = await ctx.admin.query('select 1 from public.price_settings where key = $1 and $2 = any (buckets)', [key, BUCKET[key]]);
        assert.equal(rows.length, 1, 'storage enforces it');
        return;
      }
      const { rows } = await ctx.admin.query("select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and position($1 in p.prosrc) > 0", [`usage_setting('${key}'`]);
      assert.ok(rows.length > 0, 'no function reads it');
    },
  })),
  {
    name: 'a changed cost, waiting time, round size, photo limit, sign-in lock and retention period take effect at once',
    async run(ctx) {
      const cost = async (action) => (await ctx.admin.query('select public.entitlement_credit_cost($1) as n', [action])).rows[0].n;
      for (const [key, action] of [['extra_chat_message', 'relay_message'], ['cost_ai_call', 'ai_call'], ['cost_whatsapp_template', 'send_whatsapp_template'], ['cost_autopilot_session', 'autopilot_session']]) {
        assert.equal(await cost(action), OLD[key]);
        assert.equal(await given(ctx, key, 4321, () => cost(action)), 4321);
      }
      const hours = async () => (await ctx.admin.query("select extract(epoch from public.request_waiting_deadline() - timezone('utc', now())) / 86400 as d")).rows[0].d;
      assert.equal(Math.round(await hours()), 7);
      assert.equal(Math.round(await given(ctx, 'waiting_request_days', 10, hours)), 10);
      const wave = async () => (await ctx.admin.query('select public.request_outreach_settings() as r')).rows[0].r;
      assert.deepEqual(await wave(), { wave1Size: 3, wave2Size: 3, wave2DelayMinutes: 30, dailyLeadCap: 20, secondWaveMinReplies: 1, widenNeighbourAreas: true });
      assert.equal((await given(ctx, 'outreach_wave_1', 9, wave)).wave1Size, 9);
      // Three wrong tries lock when the setting says three.
      const lock = async () => {
        const key = randomUUID();
        let status;
        for (let i = 0; i < 4; i += 1) status = (await service(ctx, "select public.auth_throttle_begin(array[$1], true) as r", [key])).rows[0].r.status;
        return status;
      };
      assert.equal(await lock(), 'ok');
      assert.equal(await given(ctx, 'sign_in_failures', 3, lock), 'locked');
    },
  },
  {
    name: 'both migrations roll back to the old functions and go on again',
    async run(ctx) {
      const { admin } = ctx;
      const A = '20261211000400_usage_settings', B = '20261211000401_usage_settings_readers', LATER = '20261211000436_chat_block_and_report';
      const reads = async () => (await admin.query("select count(*)::int as n from pg_proc where pronamespace = 'public'::regnamespace and prosrc like '%usage_setting(%'")).rows[0].n;
      const before = await reads();
      await admin.query('begin');
      try {
        // 436 changed the chat report function after 401, so it comes off first and goes on last.
        await admin.query(club.migration(LATER, true));
        await admin.query(club.migration(B, true));
        assert.equal((await admin.query("select public.entitlement_credit_cost('relay_message') as n")).rows[0].n, 5);
        await admin.query(club.migration(A, true));
        assert.equal((await admin.query("select to_regprocedure('public.usage_setting(text, integer)') as r")).rows[0].r, null);
        assert.equal((await admin.query('select count(*)::int as n from public.price_settings')).rows[0].n, 5);
        await admin.query(club.migration(A, false));
        await admin.query(club.migration(B, false));
        await admin.query(club.migration(LATER, false));
        assert.equal(await reads(), before);
      } finally {
        await admin.query('rollback');
      }
    },
  },
];
