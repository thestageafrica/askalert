/** Scenario 646: staff profiles and photos, and push notices for staff (migration 561). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin } from '../helpers.mjs';
import { row, rpc } from '../p44-fixtures.mjs';
import { person, service } from '../p45-fixtures.mjs';

export const title = 'Staff profile and push: everyone edits only their own, the log never holds the phone number, and a push goes only to staff who may see the notice';
export const ownDatabase = true;

const turn = (ctx, key, on) => ctx.admin.query('update public.feature_switches set enabled = $2 where key = $1', [key, on]);
const call = (ctx, who, fn, ...args) => rpc(ctx, who, `select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args);
const device = (ctx, who, n) => call(ctx, who, 'admin_push_save', `https://push.test/${n}`, JSON.stringify({ p256dh: 'p', auth: 'a' }), `Chrome ${n}`);
const claim = async (ctx) => (await service(ctx, 'select public.admin_push_claim(20) as r')).map((n) => [n.kind, n.title, n.devices.map((d) => d.endpoint.split('/').pop()).sort()]);
const notice = (ctx, title, audience = 'all', role = null, admin = null) => ctx.admin.query("insert into public.admin_notifications (type, severity, title, body, audience, audience_role, audience_admin_id, dedupe_key) values ('system', 'info', $1, 'Secret body', $2, $3, $4, gen_random_uuid()::text)", [title, audience, role, admin]);
const photo = (ctx, who, folder) => ctx.as({ role: 'authenticated', sub: who.userId, aal: 'aal2' }, (c) => c.query("insert into storage.objects (bucket_id, name) values ('staff-photos', $1)", [`${folder}/${Math.random()}.webp`]));

export async function setup(ctx) {
  const who = {};
  for (const [key, role] of [['boss', 'admin_super'], ['support', 'admin_support'], ['money', 'admin_finance'], ['writer', 'admin_content_writer']]) who[key] = await createAdmin(ctx.admin, role);
  who.buyer = await person(ctx);
  return who;
}

export const tests = [
  {
    name: 'a name, job title and phone: checked, only one’s own, and the log says what changed and not the number',
    async run(ctx) {
      await call(ctx, ctx.writer, 'save_my_staff_profile', ' Ngozi   Ade ', 'Writer', '0803 000 0001');
      const me = await call(ctx, ctx.writer, 'my_staff_settings');
      assert.deepEqual([me.name, me.title, me.phone, me.sees_security, me.push_on], ['Ngozi Ade', 'Writer', '+2348030000001', false, false]);
      for (const [name, title, phone, why] of [['x', '', '', /name_invalid/], ['<b>Joy</b>', '', '', /name_invalid/], ['Joy', '', '12', /phone_invalid/]]) await assert.rejects(call(ctx, ctx.writer, 'save_my_staff_profile', name, title, phone), why);
      await assert.rejects(call(ctx, ctx.buyer, 'my_staff_settings'), /permission_denied/);
      await assert.rejects(call(ctx, ctx.buyer, 'staff_faces'), /permission_denied/);
      const entry = await row(ctx, "select payload::text as p from public.audit_log where action = 'staff_profile_changed'");
      assert.deepEqual(JSON.parse(entry.p), { changed: 'name, job title, phone' });
      const face = (await call(ctx, ctx.support, 'staff_faces')).find((f) => f.id === ctx.writer.userId);
      assert.deepEqual([face.name, face.title, 'phone' in face], ['Ngozi Ade', 'Writer', false]);
    },
  },
  {
    name: 'a photo goes only in one’s own folder, also for a writer, and never for a buyer',
    async run(ctx) {
      await photo(ctx, ctx.writer, ctx.writer.userId);
      await assert.rejects(photo(ctx, ctx.boss, ctx.writer.userId), /row-level security/);
      await assert.rejects(photo(ctx, ctx.buyer, ctx.buyer.userId), /row-level security/);
      const at = (who) => `https://x.supabase.co/storage/v1/object/public/staff-photos/${who.userId}/1.webp`;
      await assert.rejects(call(ctx, ctx.writer, 'set_my_staff_avatar', at(ctx.boss)), /invalid_avatar_url/);
      assert.equal(await call(ctx, ctx.writer, 'set_my_staff_avatar', at(ctx.writer)), at(ctx.writer));
      assert.equal(await call(ctx, ctx.writer, 'my_staff_avatar'), at(ctx.writer));
      assert.equal((await row(ctx, "select count(*)::int as n from public.audit_log where action = 'staff_photo_changed'")).n, 1);
    },
  },
  {
    name: 'push: nothing waits while it is off; then each notice goes to who may see it, with the title only',
    async run(ctx) {
      for (const [who, n] of [['boss', 1], ['support', 2], ['money', 3], ['writer', 4]]) await device(ctx, ctx[who], n);
      await assert.rejects(call(ctx, ctx.buyer, 'admin_push_save', 'https://push.test/9', '{"p256dh":"p","auth":"a"}', ''), /permission_denied/);
      await notice(ctx, 'While off');
      assert.deepEqual(await claim(ctx), []);
      await turn(ctx, 'admin_push_enabled', true);
      await turn(ctx, 'security_monitor_enabled', true);
      await notice(ctx, 'To all');
      await notice(ctx, 'To money', 'role', 'admin_finance');
      await notice(ctx, 'To one', 'admin', null, ctx.support.userId);
      assert.deepEqual(await claim(ctx), [['normal', 'To all', ['1', '2']], ['normal', 'To money', ['3']], ['normal', 'To one', ['2']]]);
      assert.deepEqual(await claim(ctx), [], 'each is handed out once');
      await call(ctx, ctx.boss, 'save_my_staff_alerts', true, 0.5, false, false);
      await notice(ctx, 'Quiet for the boss');
      await call(ctx, ctx.boss, 'admin_set_security_access', ctx.money.userId, true, 'Needs to see it');
      assert.deepEqual(await claim(ctx), [['normal', 'Quiet for the boss', ['2']], ['security', 'Security: A staff role or permission changed', ['1', '3']]], 'a serious alert reaches the boss with normal notices off');
      await notice(ctx, 'Old news');
      await ctx.admin.query("update public.admin_push_outbox set created_at = now() - interval '40 minutes' where taken_at is null");
      assert.deepEqual(await claim(ctx), []);
    },
  },
  {
    name: 'devices: a gone one is removed, a person removes only their own, and a test waits ten seconds',
    async run(ctx) {
      const id = async (n) => (await row(ctx, 'select id from public.admin_push_devices where endpoint = $1', [`https://push.test/${n}`]))?.id;
      const test = (who) => service(ctx, 'select public.admin_push_test($1) as r', [who.userId]);
      assert.equal((await test(ctx.boss)).devices.length, 1);
      assert.deepEqual([await test(ctx.boss), await test(ctx.buyer)], [{ reason: 'wait' }, { reason: 'not_staff' }]);
      const other = await id(2);
      await call(ctx, ctx.boss, 'admin_push_remove', other);
      assert.equal(await id(2), other);
      await service(ctx, "select public.admin_push_result($1, 'removed') as r", [other]);
      assert.equal(await id(2), undefined);
    },
  },
  {
    name: 'the rollback works with people in place, and the file runs again',
    async run(ctx) {
      const file = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000561_staff_profile_and_push${end}`, import.meta.url), 'utf8').replace(/\r/g, '');
      await ctx.admin.query(file('rollbacks', '.down.sql'));
      await notice(ctx, 'After the rollback');
      await ctx.admin.query(file('migrations', '.sql'));
      assert.equal((await call(ctx, ctx.boss, 'my_staff_settings')).push_normal, true);
    },
  },
];
