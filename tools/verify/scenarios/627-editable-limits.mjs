/** Scenario 627: every limit of 537 to 543 is a setting that a super admin can change (migration 544). */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin } from '../helpers.mjs';
import { row, rpc } from '../p44-fixtures.mjs';
import { person, service } from '../p45-fixtures.mjs';

export const title = 'Editable limits: each default is the old number, bounds and roles on the server, an audit row, the email provider ceiling, reset, and the new value works at once';
export const ownDatabase = true;

/** key: [default, smallest, largest] */
const LIMITS = {
  mail_daily_cap: [40, 0, 50000], mail_provider_daily_limit: [100, 1, 100000], mail_staff_hour: [30, 1, 500], mail_many_people: [20, 1, 500], mail_keep_months: [12, 3, 24],
  announcement_popup_days: [3, 1, 90], announcement_approval_over: [0, 0, 1000000], announcement_batch: [200, 10, 1000], announcement_whatsapp_days: [1, 1, 30], announcement_banner_days: [7, 1, 90],
  support_restrict_days: [30, 1, 365], support_suspend_days: [7, 1, 90], appeal_text_max: [1000, 200, 4000], appeal_photos_max: [3, 0, 5],
  trust_raw_days: [30, 1, 90], trust_keep_months: [12, 1, 24], trust_quiet_days: [30, 1, 365], trust_block_minutes: [60, 5, 1440], trust_step_up_days: [7, 1, 30], trust_restrict_days: [1, 1, 30], trust_suspend_days: [7, 1, 30],
  blog_revisions: [10, 1, 50], blog_revision_minutes: [10, 1, 120], blog_autosave_seconds: [4, 2, 60], blog_preview_days: [7, 1, 30], blog_drafts_per_hour: [30, 1, 200],
  vendor_older_days: [90, 30, 365], home_vendors_max: [6, 1, 10], refund_stale_hours: [24, 1, 720],
};
const GROUPS = ['mail', 'announcements', 'accounts', 'trust', 'blog', 'lists', 'refunds'];
const save = (ctx, who, key, value, reason = 'Trying another number') => rpc(ctx, who, 'select public.admin_save_usage_setting($1, $2, $3) as r', [key, value, reason]);
const reset = (ctx, who, key) => rpc(ctx, who, "select public.admin_reset_usage_setting($1, 'Back to the start value') as r", [key]);
const value = async (ctx, key) => (await row(ctx, 'select value_minor as v from public.price_settings where key = $1', [key])).v;
const mail = (ctx, who, people) => rpc(ctx, who, 'select public.admin_mail_send($1) as r', [JSON.stringify({ subject: 'About your account', body: 'All is well.', category: 'account', audience: { who: 'people', people: people.map((p) => p.userId) } })]);
const days = (iso) => (Date.parse(iso) - Date.now()) / 86400e3;

export async function setup(ctx) {
  await ctx.admin.query("update public.feature_switches set enabled = true where key in ('admin_mail_enabled', 'blog_enabled', 'account_enforcement')");
  const staff = {};
  for (const role of ['admin_super', 'admin_support', 'admin_operations', 'admin_finance', 'admin_readonly']) staff[role] = await createAdmin(ctx.admin, role);
  return { boss: staff.admin_super, support: staff.admin_support, staff };
}

export const tests = [
  {
    name: 'every limit starts at the number it had, inside its bounds, with help and a default',
    async run(ctx) {
      const { settings } = await rpc(ctx, ctx.support, 'select public.admin_get_usage_settings() as r');
      const mine = settings.filter((s) => GROUPS.includes(s.group));
      assert.deepEqual(Object.fromEntries(mine.map((s) => [s.key, [s.default, s.min, s.max]])), LIMITS);
      for (const s of mine) {
        assert.equal(s.value, s.default, s.key);
        assert.ok(s.help.length > 5 && s.label.length > 5, s.key);
      }
      assert.match(settings.find((s) => s.key === 'mail_provider_daily_limit').help, /100 a day and 3,000 a month \(Resend free plan\)/);
      assert.ok(settings.filter((s) => s.unit === 'naira' || s.group === 'staged').every((s) => s.default === null), 'a price has Undo only');
    },
  },
  {
    name: 'out of range is refused, every other role is refused, and a change leaves an audit row with both values',
    async run(ctx) {
      for (const [key, [start, min, max]] of Object.entries(LIMITS)) {
        await assert.rejects(save(ctx, ctx.boss, key, min - 1), /out_of_bounds/, key);
        await assert.rejects(save(ctx, ctx.boss, key, max + 1), /out_of_bounds/, key);
        assert.equal(await value(ctx, key), start);
      }
      const who = await person(ctx);
      for (const other of [ctx.support, ctx.staff.admin_operations, ctx.staff.admin_finance, ctx.staff.admin_readonly, who]) {
        await assert.rejects(save(ctx, other, 'mail_staff_hour', 10), /permission_denied/);
        await assert.rejects(reset(ctx, other, 'mail_staff_hour'), /permission_denied/);
      }
      await assert.rejects(ctx.as({ role: 'anon' }, (c) => c.query("select public.admin_reset_usage_setting('mail_staff_hour', 'A long enough reason')")), /permission denied/);
      await save(ctx, ctx.boss, 'mail_staff_hour', 10);
      const audit = await row(ctx, "select actor, payload, created_at from public.audit_log where action = 'price_changed' and payload ->> 'key' = 'mail_staff_hour' order by created_at desc limit 1");
      assert.equal(audit.actor, ctx.boss.userId);
      assert.deepEqual([audit.payload.old, audit.payload.new, audit.payload.reason], ['30', '10', 'Trying another number']);
      assert.ok(audit.created_at);
      await reset(ctx, ctx.boss, 'mail_staff_hour');
      assert.equal(await value(ctx, 'mail_staff_hour'), 30);
      await assert.rejects(reset(ctx, ctx.boss, 'extra_chat_message'), /no_default/);
    },
  },
  {
    name: 'the mail cap cannot pass what the email provider allows, from either side, and 0 stops all mail',
    async run(ctx) {
      await assert.rejects(save(ctx, ctx.boss, 'mail_daily_cap', 101), /over_provider_limit/);
      await save(ctx, ctx.boss, 'mail_daily_cap', 100);
      await assert.rejects(save(ctx, ctx.boss, 'mail_provider_daily_limit', 99), /over_provider_limit/);
      await save(ctx, ctx.boss, 'mail_provider_daily_limit', 1000);
      await save(ctx, ctx.boss, 'mail_daily_cap', 1000);
      await ctx.admin.query("update public.price_settings set value_minor = 5 where key = 'mail_provider_daily_limit'");
      assert.equal((await row(ctx, "select public.mail_setting('daily_cap', 40) as v")).v, 5, 'the ceiling holds even if the row was changed by hand');
      await ctx.admin.query("update public.price_settings set value_minor = default_minor where grp = 'mail'");
      const who = await person(ctx);
      await save(ctx, ctx.boss, 'mail_daily_cap', 0);
      await mail(ctx, ctx.boss, [who]);
      assert.deepEqual(await service(ctx, 'select public.mail_claim(10) as r'), []);
      await reset(ctx, ctx.boss, 'mail_daily_cap');
      assert.equal((await service(ctx, 'select public.mail_claim(10) as r')).length, 1);
      const home = await rpc(ctx, ctx.support, 'select public.admin_mail_home() as r');
      assert.deepEqual([home.sent_today, home.settings.daily_cap, home.settings.many_people], [home.sent_today, 40, 20]);
      await save(ctx, ctx.boss, 'mail_many_people', 1);
      await assert.rejects(mail(ctx, ctx.support, [who, { userId: randomUUID() }]), /too_many_for_role/);
      await reset(ctx, ctx.boss, 'mail_many_people');
    },
  },
  {
    name: 'restrictions, appeals, posts and announcements follow a new value at once',
    async run(ctx) {
      const who = await person(ctx);
      const act = (action, length, features = []) => rpc(ctx, ctx.support, "select public.admin_account_action($1, $2, 'abuse', 'Seen in the chat report', $3, $4, '') as r", [who.userId, action, length, features]);
      await assert.rejects(act('suspend', 8), /too_long_for_role/);
      await save(ctx, ctx.boss, 'support_suspend_days', 10);
      await act('suspend', 8);
      await assert.rejects(act('restrict', 31, ['chat']), /too_long_for_role/);
      const state = await rpc(ctx, who, 'select public.my_account_state() as r');
      assert.deepEqual([state.appeal_text, state.appeal_photos], [1000, 3]);
      const appeal = (body, photos = []) => rpc(ctx, who, 'select public.my_appeal_send($1, $2, $3) as r', [state.case_id, body, photos]);
      await assert.rejects(appeal('a'.repeat(1001)), /appeal_length/);
      await save(ctx, ctx.boss, 'appeal_text_max', 4000);
      await save(ctx, ctx.boss, 'appeal_photos_max', 0);
      await assert.rejects(appeal('Please look at this again', [`${who.userId}/x.webp`]), /appeal_photos/);
      await appeal('a'.repeat(4000));

      const post = { title: 'Five questions to ask first', excerpt: 'What to ask before you hire someone.', body: 'x'.repeat(200), category: 'tips', tags: [], cover: '', cover_alt: '', byline: 'Ngozi' };
      let version = 0;
      const keep = async (id, body) => {
        const saved = await rpc(ctx, ctx.boss, 'select public.admin_post_save($1, $2, false) as r', [id, JSON.stringify({ ...post, body, version })]);
        version = saved.version;
        return saved;
      };
      const { id } = await keep(null, 'x'.repeat(200));
      await save(ctx, ctx.boss, 'blog_revisions', 2);
      for (const n of [1, 2, 3, 4]) await keep(id, `${n}`.repeat(200));
      assert.equal((await row(ctx, 'select count(*)::int as n from public.post_revisions where post_id = $1', [id])).n, 2);
      assert.ok(Math.abs(days((await rpc(ctx, ctx.boss, 'select public.admin_post_preview($1) as r', [id])).expires_at) - 7) < 0.1);
      await save(ctx, ctx.boss, 'blog_preview_days', 2);
      assert.ok(Math.abs(days((await rpc(ctx, ctx.boss, 'select public.admin_post_preview($1) as r', [id])).expires_at) - 2) < 0.1);
      assert.equal((await rpc(ctx, ctx.boss, 'select public.admin_posts(null, null) as r')).limits.preview_days, 2);

      await save(ctx, ctx.boss, 'announcement_popup_days', 9);
      assert.equal((await rpc(ctx, ctx.boss, 'select public.admin_announcements(null, 1) as r')).settings.popup_days, 9);
      const limits = await rpc(ctx, who, 'select public.app_limits() as r');
      assert.ok(JSON.stringify(limits).includes('home_vendors_max') && !JSON.stringify(limits).includes('mail_daily_cap'), 'the apps read only their own');
    },
  },
  {
    name: 'a trust rule goes back to its start values, and only a super admin can do it',
    async run(ctx) {
      const rule = async () => (await rpc(ctx, ctx.boss, 'select public.admin_trust_settings() as r')).rules.find((r) => r.key === 'failed_sign_ins');
      const start = await rule();
      const { threshold, minutes, severity, score, action, enabled } = start;
      assert.deepEqual(start.defaults, { threshold, minutes, severity, score, action, enabled });
      await rpc(ctx, ctx.boss, "select public.admin_save_trust_rule($1, $2, $3, $4, $5, $6, $7, 'Trying a higher number') as r", ['failed_sign_ins', threshold + 1, minutes, severity, score, action, enabled]);
      assert.equal((await rule()).threshold, threshold + 1);
      await assert.rejects(rpc(ctx, ctx.support, "select public.admin_reset_trust_rule('failed_sign_ins', 'Back to the start') as r"), /super_admin_required/);
      await rpc(ctx, ctx.boss, "select public.admin_reset_trust_rule('failed_sign_ins', 'Back to the start') as r");
      assert.deepEqual(await rule(), start);
    },
  },
];
