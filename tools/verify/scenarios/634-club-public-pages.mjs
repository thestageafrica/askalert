/** Scenario 634: what a signed-out visitor and a buyer see of Ivy Club Export and Import (migration 551). */
import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';

export const title = 'Ivy Club public pages: named safe fields only, no demonstration item, nothing while the switches are off; buyers can look at Export';

const SWITCHES = ['buyer_home_export_section', 'public_export_page', 'public_import_page', 'public_home_export_import_sections'];
const SHARED = ['category', 'description', 'min_order', 'name', 'pictures', 'ref', 'unit'];
const EXPORT = [...SHARED, 'origin_state'].sort();
const IMPORT = [...SHARED, 'closes_at', 'stage', 'total', 'unit_price_minor', 'wanted'].sort();
const anon = (ctx, sql, args = []) => ctx.as({ role: 'anon' }, async (c) => (await c.query(sql, args)).rows);
const shop = async (ctx, side) => (await anon(ctx, 'select public.club_public($1) as r', [side]))[0].r;
const opens = async (ctx, path) => (await anon(ctx, "select 1 from storage.objects where bucket_id = 'club-media' and name = $1", [path])).length === 1;
const flip = async (ctx, ...on) => { for (const key of SWITCHES) await club.flip(ctx, key, on.includes(key)); };
const product = (ctx, who, data = {}) => club.one(ctx, who, 'select public.admin_save_club_product(null, $1) as r', [{
  name: 'Scenario cocoa beans', category: 'Food', side: 'export', published: true, unit_label: 'kg', min_units: 500, max_units: 5000, description: 'Dried beans. Call 08031234567 or ada@example.com',
  details: { origin_state: 'Ogun', about: 'Internal long text', hub_address: '12 Secret Street', supplier_country: 'Nigeria' }, ...data }]);
const showcase = (ctx, who, n = 200) => club.one(ctx, who, 'select public.club_export_showcase($1) as r', [n]);
const rule = async (ctx, on) => { for (const key of ['export_requires_plan', 'export_open']) await club.flip(ctx, key, on); };
const start = async (ctx) => { await club.flip(ctx, 'club_enabled', true); await rule(ctx, false); await flip(ctx); };

export const tests = [
  {
    name: 'nothing is public, and a buyer cannot open an Export product, while the switches are off',
    async run(ctx) {
      await start(ctx);
      const boss = await club.staff(ctx, 'admin_super');
      const id = await product(ctx, boss);
      const { path } = await club.picture(ctx, boss, 'product', id);
      const me = await club.buyer(ctx);
      for (const side of ['import', 'export', 'other']) assert.deepEqual(await shop(ctx, side), { page: false, home: false, open: false, items: [] });
      assert.equal(await opens(ctx, path), false);
      assert.deepEqual([(await showcase(ctx, me)).on, (await showcase(ctx, me)).items], [false, []]);
      await assert.rejects(club.one(ctx, me, 'select public.club_item($1) as r', [id]), /not_a_vendor/);
      await assert.rejects(club.one(ctx, me, 'select public.club_export_watch(true) as r', []), /not_a_vendor/);
      // The club's own switch closes them all too.
      await flip(ctx, ...SWITCHES);
      await club.flip(ctx, 'club_enabled', false);
      assert.deepEqual([(await shop(ctx, 'export')).items, (await shop(ctx, 'import')).page, await opens(ctx, path), (await showcase(ctx, me)).on], [[], false, false, false]);
    },
  },
  {
    name: 'the public answer has the named fields and no others, with no person, contact detail, address or cost in it',
    async run(ctx) {
      await start(ctx);
      await flip(ctx, 'public_export_page', 'public_import_page');
      const { sup, productId, batchId } = await club.makeBatch(ctx, { target: 50 });
      await ctx.admin.query("update public.club_products set description = 'WhatsApp +234 803 123 4567', min_units = 2, max_units = 9 where id = $1", [productId]);
      const who = await club.vendor(ctx);
      const ref = await product(ctx, sup);
      await ctx.admin.query('update public.club_products set vendor_user_id = $2 where id = $1', [ref, who.userId]);
      await club.interest(ctx, await club.buyer(ctx), batchId, 2);
      const counts = (on) => ctx.admin.query('update public.club_batches set show_interest_count = $2 where id = $1', [batchId, on]);
      await counts(false);
      assert.equal((await shop(ctx, 'import')).items.find((i) => i.ref === batchId).wanted, null);
      await counts(true);
      const out = await shop(ctx, 'export');
      const inn = await shop(ctx, 'import');
      assert.deepEqual([Object.keys(out).sort(), out.page, out.home, out.open], [['home', 'items', 'open', 'page'], true, false, false]);
      for (const item of out.items) assert.deepEqual(Object.keys(item).sort(), EXPORT);
      for (const item of inn.items) assert.deepEqual(Object.keys(item).sort(), IMPORT);
      const cocoa = out.items.find((i) => i.ref === ref);
      assert.deepEqual(cocoa, { ref, name: 'Scenario cocoa beans', category: 'Food', description: 'Dried beans. Call [number hidden] or [email hidden]', min_order: 500, unit: 'kg', pictures: [], origin_state: 'Ogun' });
      const lamp = inn.items.find((i) => i.ref === batchId);
      assert.deepEqual([lamp.wanted, lamp.total, lamp.stage, lamp.min_order, lamp.description, Number.isInteger(lamp.unit_price_minor)], [2, 50, 'INTEREST', 2, 'WhatsApp [number hidden]', true]);
      const text = JSON.stringify([out, inn]);
      assert.doesNotMatch(text, /_id"|user|phone|email"|supplier|cost|ivy|address|Secret|Internal|@|0803|234 803/i);
      assert.equal(text.includes(who.userId) || text.includes(sup.userId), false);
    },
  },
  {
    name: 'demonstration, draft, hidden and unpublished items, and a vendor without the needed plan, are never public',
    async run(ctx) {
      await start(ctx);
      await flip(ctx, ...SWITCHES);
      const { productId, batchId, sup } = await club.makeBatch(ctx);
      const has = async () => (await shop(ctx, 'import')).items.some((i) => i.ref === batchId);
      const set = (sql, id) => ctx.admin.query(sql, [id]);
      assert.equal(await has(), true);
      for (const [off, on, id] of [
        ['update public.club_products set demo = true where id = $1', 'update public.club_products set demo = false where id = $1', productId],
        ['update public.club_products set published = false where id = $1', 'update public.club_products set published = true where id = $1', productId],
        ['update public.club_batches set hidden = true where id = $1', 'update public.club_batches set hidden = false where id = $1', batchId],
        ["update public.club_batches set state = 'LOCKED' where id = $1", "update public.club_batches set state = 'INTEREST' where id = $1", batchId],
      ]) {
        await set(off, id);
        assert.equal(await has(), false, off);
        await set(on, id);
        assert.equal(await has(), true, on);
      }
      const ref = await product(ctx, sup);
      const shown = async () => (await shop(ctx, 'export')).items.some((i) => i.ref === ref);
      await ctx.admin.query('update public.club_products set vendor_user_id = $2 where id = $1', [ref, (await club.vendor(ctx)).userId]);
      assert.equal(await shown(), true);
      await rule(ctx, true);
      assert.equal(await shown(), false);
    },
  },
  {
    name: 'a visitor opens only the first three checked pictures of an item on show',
    async run(ctx) {
      await start(ctx);
      await flip(ctx, 'public_export_page');
      const boss = await club.staff(ctx, 'admin_super');
      const id = await product(ctx, boss);
      const waiting = await club.picture(ctx, boss, 'product', id, { status: 'not_scanned' });
      const made = [];
      for (let n = 0; n < 4; n += 1) made.push(await club.picture(ctx, boss, 'product', id));
      const item = (await shop(ctx, 'export')).items.find((i) => i.ref === id);
      assert.equal(item.pictures.length, 3);
      assert.deepEqual(Object.keys(item.pictures[0]).sort(), ['path', 'small']);
      const listed = item.pictures.map((p) => p.path);
      for (const { path } of [waiting, ...made]) assert.equal(await opens(ctx, path), listed.includes(path));
      assert.equal(listed.includes(waiting.path), false);
      await ctx.admin.query('update public.club_products set published = false where id = $1', [id]);
      assert.equal(await opens(ctx, listed[0]), false);
    },
  },
  {
    name: 'a buyer sees Export, opens a product, saves it and asks to be told; nothing is sent, and leaving the club clears it',
    async run(ctx) {
      await start(ctx);
      await flip(ctx, 'buyer_home_export_section');
      const boss = await club.staff(ctx, 'admin_super');
      const id = await product(ctx, boss);
      await ctx.admin.query('update public.club_products set demo = true where id = $1', [await product(ctx, boss, { name: 'Scenario example' })]);
      const me = await club.buyer(ctx);
      const page = await showcase(ctx, me);
      assert.deepEqual([page.on, page.home, page.open, page.watching, page.items.some((i) => i.demo)], [true, true, false, false, false]);
      assert.deepEqual([page.items.find((i) => i.product_id === id).origin_state, page.categories.includes('Food')], ['Ogun', true]);
      assert.equal((await showcase(ctx, me, 1)).items.length, 1);
      assert.equal((await club.one(ctx, me, 'select public.club_item($1) as r', [id])).side, 'export');
      await club.one(ctx, me, 'select public.club_wish($1, true) as r', [id]);
      for (const on of [true, true]) await club.one(ctx, me, 'select public.club_export_watch($1) as r', [on]);
      assert.equal((await showcase(ctx, me)).watching, true);
      assert.equal((await club.notices(ctx, me)).length, 0);
      await club.flip(ctx, 'club_whatsapp_join', false);
      await club.one(ctx, me, "select public.club_join('import') as r", []);
      await club.one(ctx, me, "select public.club_leave('import') as r", []);
      assert.equal((await showcase(ctx, me)).watching, false);
      await assert.rejects(ctx.as({ role: 'authenticated', sub: me.userId }, (c) => c.query('select * from public.club_export_watchers')), /permission denied/);
      await rule(ctx, false);
      await flip(ctx);
      await club.flip(ctx, 'club_whatsapp_join', true);
      await club.clubOff(ctx);
    },
  },
  cleanup,
];
