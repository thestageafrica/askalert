import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
import { setup as chatSetup } from './141-chat-photos.mjs';

export const title = 'Usage costs and limits: the extra chat message price follows the setting; bounds, reason, history, undo and roles hold';

export const setup = chatSetup;
const WHY = 'agreed with the owner';
const save = (ctx, who, key, value, why = WHY) => club.one(ctx, who, 'select public.admin_save_usage_setting($1, $2, $3) as r', [key, value, why]);
const undo = (ctx, who, key, why = WHY) => club.one(ctx, who, 'select public.admin_undo_usage_setting($1, $2) as r', [key, why]);
const price = async (ctx, key) => (await ctx.admin.query('select value_minor from public.price_settings where key = $1', [key])).rows[0].value_minor;
const say = (ctx) => club.one(ctx, ctx.buyer, "select public.conversation_send($1, $2, 'in_app', null) as r", [ctx.conversationId, `Hello ${randomUUID().slice(0, 4)}`]);
const spends = async (ctx) => (await ctx.admin.query("select id, abs(amount_credits) as n from public.credit_ledger where user_id = $1 and entry_type = 'spend' order by created_at, id", [ctx.buyer.userId])).rows;

export const tests = [
  {
    name: 'a message past the allowance costs what the setting says now; one sent before the change keeps its charge',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      assert.equal(await price(ctx, 'extra_chat_message'), 5, 'the price in use before is unchanged');
      // The month's messages are used up and there is credit.
      const limit = (await ctx.admin.query("select (limits ->> 'relayedMessages')::int as n from public.plan_versions where plan_id = 'plan_buyer_free' order by version desc limit 1")).rows[0].n;
      await ctx.admin.query("insert into public.usage_events (user_id, mode, type, units, est_cost_minor) select $1, 'buyer', 'relay_message', 1, 0 from generate_series(1, $2)", [ctx.buyer.userId, limit]);
      await ctx.admin.query("select public.credit_ledger_apply($1, 'buyer', 'grant', 100000, 'scenario', $2, null, '{}'::jsonb)", [ctx.buyer.userId, randomUUID()]);
      await say(ctx);
      const [first] = await spends(ctx);
      assert.equal(Number(first.n), 5);
      await save(ctx, sup, 'extra_chat_message', 700);
      await say(ctx);
      const after = await spends(ctx);
      assert.deepEqual(after.map((r) => Number(r.n)), [5, 700]);
      assert.equal(after[0].id, first.id);
      const seen = await club.one(ctx, ctx.buyer, 'select public.app_limits() as r', []);
      assert.equal(seen.extra_chat_message, 700, 'the app shows the same number');
      assert.equal((await ctx.admin.query('select public.public_prices() as r')).rows[0].r.extra_chat_message_minor, 700);
    },
  },
  {
    name: 'the change is in the history with who, old, new and reason; undo puts the old value back as a new change',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      const top = async () => (await club.one(ctx, sup, 'select public.admin_get_usage_settings() as r', [])).history[0];
      const h = await top();
      assert.deepEqual([h.key, h.old, h.new, h.reason], ['extra_chat_message', '5', '700', WHY]);
      assert.ok(h.by && h.at);
      const audit = (await ctx.admin.query("select payload from public.audit_log where action = 'price_changed' and payload ->> 'key' = 'extra_chat_message' order by created_at desc limit 1")).rows[0].payload;
      assert.deepEqual(Object.keys(audit).sort(), ['key', 'new', 'old', 'reason']);
      await assert.rejects(() => undo(ctx, sup, 'extra_chat_message', 'short'), /reason_required/);
      await undo(ctx, sup, 'extra_chat_message', 'back to the old price');
      assert.equal(await price(ctx, 'extra_chat_message'), 5);
      assert.deepEqual([(await top()).old, (await top()).new], ['700', '5']);
      await assert.rejects(() => undo(ctx, sup, 'cost_ai_call'), /nothing_to_undo/);
    },
  },
  {
    name: 'only a super admin changes a setting; the rest of staff read it; nobody else sees it',
    async run(ctx) {
      for (const role of ['admin_operations', 'admin_finance', 'admin_support', 'admin_readonly']) {
        const who = await club.staff(ctx, role);
        await assert.rejects(() => save(ctx, who, 'extra_chat_message', 800), /permission_denied/);
        await assert.rejects(() => undo(ctx, who, 'extra_chat_message'), /permission_denied/);
        assert.ok((await club.one(ctx, who, 'select public.admin_get_usage_settings() as r', [])).settings.length >= 70);
      }
      await assert.rejects(() => save(ctx, ctx.buyer, 'extra_chat_message', 800), /permission_denied/);
      await assert.rejects(() => club.one(ctx, ctx.buyer, 'select public.admin_get_usage_settings() as r', []), /permission_denied/);
      await assert.rejects(() => club.one(ctx, ctx.buyer, "select public.usage_setting('sign_in_failures', 1) as r", []), /permission denied/);
      await assert.rejects(() => club.one(ctx, ctx.buyer, 'select value_minor as r from public.price_settings limit 1', []), /permission denied/);
      const app = await club.one(ctx, ctx.buyer, 'select public.app_limits() as r', []);
      assert.ok(!Object.keys(app).some((k) => /failures|per_hour|address|captcha/.test(k)), 'no safety limit reaches the app');
      for (const fn of ['app_limits()', 'admin_get_usage_settings()', 'admin_save_usage_setting(text, integer, text)', 'admin_undo_usage_setting(text, text)', 'service_media_settings()'])
        assert.equal((await ctx.admin.query("select has_function_privilege('anon', $1::regprocedure, 'execute') as r", ['public.' + fn])).rows[0].r, false, fn);
    },
  },
  {
    name: 'a value outside the bounds, a missing reason, an unknown setting and a wrong order are refused; file sizes reach storage',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      await assert.rejects(() => save(ctx, sup, 'extra_chat_message', 100001), /out_of_bounds/);
      await assert.rejects(() => save(ctx, sup, 'extra_chat_message', -1), /out_of_bounds/);
      await assert.rejects(() => save(ctx, sup, 'extra_chat_message', null), /out_of_bounds/);
      await assert.rejects(() => save(ctx, sup, 'buyer_extra_request', 20050), /out_of_bounds/);
      await assert.rejects(() => save(ctx, sup, 'extra_chat_message', 100, 'why'), /reason_required/);
      await assert.rejects(() => save(ctx, sup, 'no_such_setting', 1), /setting_unknown/);
      await assert.rejects(() => save(ctx, sup, 'account_reminder_1_hours', 72), /wrong_order/);
      await assert.rejects(() => save(ctx, sup, 'plan_reminder_2_days', 7), /wrong_order/);
      const size = async () => Number((await ctx.admin.query("select file_size_limit as n from storage.buckets where id = 'chat-media'")).rows[0].n);
      assert.equal(await size(), 5242880);
      await save(ctx, sup, 'chat_photo_mb', 2);
      assert.equal(await size(), 2097152);
      await undo(ctx, sup, 'chat_photo_mb');
      assert.equal(await size(), 5242880);
      // Pricing and plans still lists its own prices only.
      const pricing = await club.one(ctx, sup, 'select public.admin_get_pricing() as r', []);
      assert.deepEqual(pricing.fields.map((f) => f.key).sort(), ['buyer_extra_request', 'buyer_free_requests', 'buyer_starter_requests', 'lead_everyday', 'lead_home_trades', 'lead_larger_jobs', 'welcome_credit']);
      assert.ok(!pricing.history.some((h) => h.key === 'chat_photo_mb'));
    },
  },
  cleanup,
];
