/** Scenario 647: the reminder before the WhatsApp window closes, and its two buttons (migration 562). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { makeWorld } from '../p13x-fixtures.mjs';
import { row, rpc } from '../p44-fixtures.mjs';
import { service } from '../p45-fixtures.mjs';
import { newNumber, waPhone } from '../wa-client.mjs';

export const title = 'The window reminder: once for each time, only for people with something open, and it stops when they say so';
export const ownDatabase = true;

const KEY = 'whatsapp_window_reminder_enabled';
const turn = (ctx, on) => ctx.admin.query('update public.feature_switches set enabled = $2 where key = $1', [KEY, on]);
const run = (ctx) => service(ctx, 'select public.whatsapp_window_remind() as r');
const left = (ctx, id, minutes) => ctx.admin.query("update public.whatsapp_identities set last_inbound_at = date_trunc('second', now()) - interval '24 hours' + make_interval(mins => $2) where id = $1", [id, minutes]);
const reach = (ctx, mode, keys = []) => ctx.as({ role: 'service_role' }, (c) => c.query('select public.record_whatsapp_reach($1, $2)', [mode, keys]));
const sent = (ctx, id) => ctx.admin.query("select payload from public.whatsapp_outbox where identity_id = $1 and idempotency_key like 'window-reminder:%' order by created_at", [id]).then((r) => r.rows.map((x) => x.payload));
/** Quiet hours that are always, or never, now. */
const quiet = async (ctx, userId, yes) => {
  const h = new Date(Date.now() + 3600_000).getUTCHours();
  const hours = JSON.stringify(yes ? { startHour: h, endHour: (h + 2) % 24 } : { startHour: (h + 3) % 24, endHour: (h + 4) % 24 });
  await ctx.admin.query('insert into public.notification_preferences (user_id, quiet_hours) values ($1, $2) on conflict (user_id) do update set quiet_hours = excluded.quiet_hours', [userId, hours]);
};
async function onWhatsApp(ctx, userId) {
  const phone = `+${newNumber()}`;
  await ctx.admin.query('insert into public.verified_phones (user_id, phone_e164) values ($1, $2)', [userId, phone]);
  const { id } = await row(ctx, "insert into public.whatsapp_identities (phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at, identity_state) values ($1, 'h647-' || $1, $2, now(), now(), 'linked') returning id", [phone, userId]);
  return { id, phone };
}

export async function setup(ctx) {
  const made = await makeWorld(ctx);
  const { rows: [idle] } = await ctx.admin.query('insert into auth.users (id, email) values (gen_random_uuid(), gen_random_uuid() || $1) returning id', ['@example.test']);
  const buyer = await onWhatsApp(ctx, made.buyer);
  const other = await onWhatsApp(ctx, idle.id);
  await quiet(ctx, made.buyer, false);
  await quiet(ctx, idle.id, false);
  await reach(ctx, 'live');
  return { buyer, other, buyerUser: made.buyer, boss: await createAdmin(ctx.admin, 'admin_super') };
}

export const tests = [
  {
    name: 'off: nothing. On: one message for each time, with two buttons, and never twice',
    async run(ctx) {
      await left(ctx, ctx.buyer.id, 118);
      assert.equal(await run(ctx), 0);
      await turn(ctx, true);
      await left(ctx, ctx.other.id, 118);
      assert.equal(await run(ctx), 1, 'the person with nothing open is left alone');
      assert.equal(await run(ctx), 0);
      const [first] = await sent(ctx, ctx.buyer.id);
      assert.deepEqual([first.kind, first.serviceWindowOnly, first.buttons.map((b) => b.title)], ['buttons', true, ['Keep chat open', 'Stop reminders']]);
      assert.match(first.body, /In 1 hour 58 minutes AskAlert can no longer/);
      assert.equal((await sent(ctx, ctx.other.id)).length, 0);
      await left(ctx, ctx.buyer.id, 200);
      assert.equal(await run(ctx), 0, 'too early');
    },
  },
  {
    name: 'not in quiet hours, not outside the allowlist, not after STOP',
    async run(ctx) {
      await left(ctx, ctx.buyer.id, 110);
      await quiet(ctx, ctx.buyerUser, true);
      assert.equal(await run(ctx), 0);
      await quiet(ctx, ctx.buyerUser, false);
      await reach(ctx, 'allowlist', ['+2348000000000']);
      assert.equal(await run(ctx), 0);
      await reach(ctx, 'allowlist', [ctx.buyer.phone]);
      await ctx.admin.query('update public.whatsapp_identities set opted_out_at = now() where id = $1', [ctx.buyer.id]);
      assert.equal(await run(ctx), 0);
      await ctx.admin.query('update public.whatsapp_identities set opted_out_at = null where id = $1', [ctx.buyer.id]);
      assert.equal(await run(ctx), 1);
    },
  },
  {
    name: 'the tap opens a new 24 hours and gets a short answer; the 60-minute one comes only without a tap; three taps in a row and it stops',
    async run(ctx) {
      await reach(ctx, 'live');
      await ctx.admin.query('delete from public.whatsapp_window_reminders');
      const wa = await waPhone(ctx.admin, { waId: ctx.buyer.phone.slice(1) });
      try {
        for (let i = 1; i <= 3; i += 1) {
          if (i === 1) { await left(ctx, ctx.buyer.id, 119); assert.equal(await run(ctx), 1); }
          if (i > 1) {
            await ctx.admin.query("update public.whatsapp_window_streaks set last_tap_inbound = date_trunc('second', now()) - interval '23 hours' where identity_id = $1", [ctx.buyer.id]);
            await left(ctx, ctx.buyer.id, 50 + i); // another window each time
            assert.equal(await run(ctx), 1, `reminder ${i}`);
          }
          const said = await wa.tap('window:keep', 'Keep chat open');
          assert.match(said.text, /^Done\. We will keep this chat open until \d{1,2}:\d{2} [ap]m tomorrow\.$/);
          assert.equal((await row(ctx, 'select taps from public.whatsapp_window_streaks where identity_id = $1', [ctx.buyer.id])).taps, i);
          assert.equal((await row(ctx, "select w.last_inbound_at > now() - interval '5 minutes' and s.last_tap_inbound = w.last_inbound_at as fresh from public.whatsapp_identities w join public.whatsapp_window_streaks s on s.identity_id = w.id where w.id = $1", [ctx.buyer.id])).fresh, true);
        }
        await ctx.admin.query("update public.whatsapp_window_streaks set last_tap_inbound = date_trunc('second', now()) - interval '23 hours' where identity_id = $1", [ctx.buyer.id]);
        await left(ctx, ctx.buyer.id, 60);
        assert.equal(await run(ctx), 0, 'three in a row');
        await left(ctx, ctx.buyer.id, 61);
        assert.equal(await run(ctx), 1, 'they wrote something after the last tap');
      } finally { await wa.close(); }
    },
  },
  {
    name: '"Stop reminders" is kept, shows in the app, and is counted; staff change the times with a reason',
    async run(ctx) {
      const wa = await waPhone(ctx.admin, { waId: ctx.buyer.phone.slice(1) });
      try { assert.match((await wa.tap('window:stop', 'Stop reminders')).text, /^Done\. We will not remind you again/); } finally { await wa.close(); }
      await left(ctx, ctx.buyer.id, 55);
      assert.equal(await run(ctx), 0);
      assert.equal((await rpc(ctx, { userId: ctx.buyerUser }, "select public.my_whatsapp_window('buyer') as r")).muted, true);
      const view = await rpc(ctx, ctx.boss, 'select public.admin_window_reminders() as r');
      assert.deepEqual([view.offsets, view.max, view.opted_out, view.spans[1].tapped, view.spans[1].stopped], [[120, 60], 3, 1, 3, 1]);
      const save = (offsets, why) => rpc(ctx, ctx.boss, 'select public.admin_save_window_reminders($1, $2) as r', [offsets, why]);
      await assert.rejects(save([5], 'A test of it'), /offsets_invalid/);
      await assert.rejects(save([90], ''), /note_required/);
      await save([30, 90, 90], 'Fewer messages');
      assert.deepEqual((await rpc(ctx, ctx.boss, 'select public.admin_window_reminders() as r')).offsets, [90, 30]);
      await assert.rejects(rpc(ctx, { userId: ctx.buyerUser }, 'select public.admin_window_reminders() as r'), /not_authorised/);
    },
  },
  {
    name: 'the rollback works, and the file runs again',
    async run(ctx) {
      const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000562_window_reminder${end}`, import.meta.url), 'utf8').replace(/\r/g, '');
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      await ctx.admin.query(file('migrations', '.sql'));
      assert.equal(await run(ctx), 0);
    },
  },
];
