/** Scenario 630: the quiet hours and the offers limit a screen shows are the ones the sender obeys (migration 547). */
import assert from 'node:assert/strict';
import { svc } from '../p24x-fixtures.mjs';
import * as club from '../p38-fixtures.mjs';

export const title = 'Screens read the real quiet hours and the real offers limit';

export async function setup(ctx) {
  return { buyer: await club.buyer(ctx) };
}

const tools = (ctx) => {
  const { buyer } = ctx;
  const id = buyer.userId;
  const limits = async () => (await club.one(ctx, buyer, 'select public.app_limits() as r', []));
  const sender = async () => (await svc(ctx.as, 'select public.notification_person_quiet_hours($1) as r', [id])).rows[0].r;
  const same = async (start, end) => {
    const seen = await limits();
    assert.deepEqual([seen.quiet_start_hour, seen.quiet_end_hour], [start, end]);
    assert.deepEqual(await sender(), { startHour: start, endHour: end });
  };
  const setting = (key, value) => ctx.admin.query('insert into public.app_settings (key, value) values ($1, $2::jsonb) on conflict (key) do update set value = excluded.value', [key, JSON.stringify(value)]);
  return { buyer, id, limits, same, setting };
};

export const tests = [
  { name: 'everyone has the usual hours until they have their own', run: async (ctx) => tools(ctx).same(21, 7) },
  { name: 'a person with their own hours sees their own, and so does the sender', run: async (ctx) => {
      const { buyer, id, limits, same, setting } = tools(ctx);
      await ctx.admin.query(`insert into public.notification_preferences (user_id, quiet_hours) values ($1, '{"startHour":22,"endHour":6}') on conflict (user_id) do update set quiet_hours = excluded.quiet_hours`, [String(id)]);
      await same(22, 6);
    } },
  { name: '"on" goes to 0 only when every channel is switched off', run: async (ctx) => {
      const { buyer, id, limits, same, setting } = tools(ctx);
      const keys = ['quiet_hours_whatsapp', 'quiet_hours_push', 'quiet_hours_email'];
      const before = (await ctx.admin.query('select key, value from public.app_settings where key = any ($1)', [keys])).rows;
      try {
        assert.equal((await limits()).quiet_hours_on, 1);
        await setting(keys[0], false); await setting(keys[1], false);
        assert.equal((await limits()).quiet_hours_on, 1);
        await setting(keys[2], false);
        assert.equal((await limits()).quiet_hours_on, 0);
      } finally { for (const key of keys) await setting(key, before.find((b) => b.key === key)?.value ?? true); }
    } },
  { name: 'the offers limit is the number staff saved', run: async (ctx) => {
      const { buyer, id, limits, same, setting } = tools(ctx);
      const before = (await ctx.admin.query("select value_minor from public.price_settings where key = 'announcement_whatsapp_days'")).rows[0].value_minor;
      assert.equal((await limits()).announcement_whatsapp_days, before);
      await ctx.admin.query("update public.price_settings set value_minor = 3 where key = 'announcement_whatsapp_days'");
      try { assert.equal((await limits()).announcement_whatsapp_days, 3); } finally { await ctx.admin.query("update public.price_settings set value_minor = $1 where key = 'announcement_whatsapp_days'", [before]); }
    } },
  { name: 'nobody reads another person\'s hours, and the old page is off', run: async (ctx) => {
      const { buyer, id, limits, same, setting } = tools(ctx);
      await assert.rejects(club.one(ctx, buyer, 'select public.quiet_hours_for($1) as r', [id]), /permission denied/);
      await assert.rejects(club.one(ctx, buyer, 'select public.notification_person_quiet_hours($1) as r', [id]), /permission denied|not_authorised/);
      assert.equal((await club.one(ctx, buyer, 'select public.my_feature_switches() as r', [])).vendor_rate_cards_page, false);
    } },
];
