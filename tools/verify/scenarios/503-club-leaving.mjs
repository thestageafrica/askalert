import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as club from '../p38-fixtures.mjs';
import * as j from '../p39-club-join.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club: leaving, the plain join, and what is never written down';

const leave = (ctx, who) => club.one(ctx, who, "select public.club_leave('import') as r", []);
const groups = async (ctx, who) => club.one(ctx, who, "select public.admin_club_groups('import') as r", []);

export const tests = [
  {
    name: 'leaving ends alerts and membership, keeps a paid order, and lists the person until staff clear them',
    async run(ctx) {
      const me = await club.buyer(ctx);
      const made = await club.openBatch(ctx, { target: 1 }, [me]);
      await j.group(ctx, made.sup, { label: 'Leavers', link: j.LINK('Leavers1') });
      const joined = await j.join(ctx, me, 'import');
      const order = await club.checkout(ctx, me, made.batchId);
      await club.pay(ctx, order.payment_id);
      await club.one(ctx, me, 'select public.club_watch(true) as r', []);
      assert.deepEqual(await leave(ctx, me), { ok: true, in_group: true });
      assert.equal((await club.one(ctx, me, "select public.my_club('import') as r", [])).joined, false);
      await assert.rejects(() => club.one(ctx, me, "select public.my_club_group('import') as r", []), /not_a_member/);
      assert.equal((await club.row(ctx, 'club_orders', order.order_id)).status, 'paid');
      assert.equal((await ctx.admin.query('select 1 from public.club_watchers where user_id = $1', [me.userId])).rowCount, 0);
      assert.match((await j.outbox(ctx, joined.identity)).at(-1).payload.body, /leave the WhatsApp group too/);
      assert.match((await j.notices(ctx, me)).at(-1).body, /leave the WhatsApp group too/);

      const ops = await club.staff(ctx, 'admin_operations');
      const code = (await ctx.admin.query('select public_code from public.profiles where id = $1', [me.userId])).rows[0].public_code;
      const item = (await groups(ctx, ops)).left.find((d) => d.code === code);
      assert.ok(item);
      assert.doesNotMatch(JSON.stringify(item), new RegExp(joined.number.slice(1)));
      await assert.rejects(async () => club.one(ctx, await club.staff(ctx, 'admin_support'), 'select public.admin_club_left_removed($1) as r', [item.id]), /permission_denied/);
      await club.one(ctx, ops, 'select public.admin_club_left_removed($1) as r', [item.id]);
      assert.ok(!(await groups(ctx, ops)).left.some((d) => d.id === item.id));
      // Coming back needs a new code, and the old one is spent.
      assert.equal((await j.send(ctx, joined.number, joined.code)).outcome, 'not_found');
      const again = await j.start(ctx, me, 'import');
      assert.equal((await j.send(ctx, joined.number, again.code, { identity: joined.identity })).outcome, 'joined');
      await leave(ctx, me);
      const back = await j.start(ctx, me, 'import');
      await j.send(ctx, joined.number, back.code, { identity: joined.identity });
      assert.ok(!(await groups(ctx, ops)).left.some((d) => d.code === code), 'someone who came back is off the list');
    },
  },
  {
    name: 'with the switch off, joining is the plain step in the app and no link is given to anyone',
    async run(ctx) {
      await club.flip(ctx, 'club_whatsapp_join', false);
      const me = await club.buyer(ctx);
      await assert.rejects(() => j.start(ctx, me, 'import'), /join_in_app/);
      assert.equal((await club.one(ctx, me, "select public.club_join('import') as r", [])).ok, true);
      assert.deepEqual(await club.one(ctx, me, "select public.my_club_group('import') as r", []), { link: null, status: 'off' });
      assert.deepEqual(await leave(ctx, me), { ok: true, in_group: false });
      await club.flip(ctx, 'club_whatsapp_join', true);
    },
  },
  {
    name: 'no record holds a code, and none but the link table holds a link',
    async run(ctx) {
      const who = await club.buyer(ctx);
      const { code, number } = await j.join(ctx, who, 'import');
      const text = code.slice(3);
      const tables = (await ctx.admin.query("select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'")).rows.map((r) => r.relname);
      const holds = async (needle, names) => {
        const out = [];
        for (const t of names) if ((await ctx.admin.query(`select 1 from public."${t}" x where x::text like $1 limit 1`, [`%${needle}%`])).rowCount) out.push(t);
        return out;
      };
      assert.deepEqual(await holds(text, tables), []);
      assert.deepEqual(await holds('chat.whatsapp.com', tables), ['club_groups']);
      assert.deepEqual(await holds(number, tables.filter((t) => t.startsWith('club_') || t === 'audit_log')), []);
      await club.flip(ctx, 'club_enabled', false);
      await club.flip(ctx, 'club_payments', false);
    },
  },
  {
    name: 'the repo check fails on a Groups API call or an unofficial library',
    async run() {
      const root = mkdtempSync(join(tmpdir(), 'wa-guard-'));
      const check = () => spawnSync(process.execPath, ['scripts/whatsapp-guard.mjs'], { cwd: join(import.meta.dirname, '../../..'), env: { ...process.env, WHATSAPP_GUARD_ROOT: root }, encoding: 'utf8' });
      try {
        mkdirSync(join(root, 'packages/a'), { recursive: true });
        const file = join(root, 'packages/a/x.ts');
        writeFileSync(file, 'export const ok = 1;\n');
        assert.equal(check().status, 0);
        for (const bad of ['await fetch(`https://graph.facebook.com/v20.0/${id}/groups`);', "const b = { recipient_type: 'group' };", 'post(`${base}/${phoneNumberId}/groups`)', "import x from '@whiskeysockets/baileys';"]) {
          writeFileSync(file, `${bad}\n`);
          const out = check();
          assert.equal(out.status, 1, bad);
          assert.match(out.stderr, /packages\/a\/x\.ts:1/);
        }
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  },
  cleanup,
];
