import assert from 'node:assert/strict';
import * as club from '../p38-fixtures.mjs';
import { cleanup } from '../p35-fixtures.mjs';
export const title = 'Ivy Club product page: details, options, progress, time left, arrival steps, wishlist and the Export side';

const DETAILS = {
  about: 'A lamp with three light levels.', supplier_country: 'China', hub_address: 'Admiralty Way, Lekki', pickup_hours: 'Monday to Friday, 9 to 5',
  if_not_filled: 'We return your payment.', if_damaged: 'Tell us within 48 hours.', specs: [{ label: 'Height', value: '40 cm' }, { label: '', value: 'dropped' }],
  checks: ['Sample tested'], faq: [{ q: 'Is a bulb included?', a: 'Yes.' }], secret_margin: 'never stored',
};
const item = (ctx, who, id) => club.one(ctx, who, 'select public.club_item($1) as r', [id]);
const saveProduct = (ctx, who, id, data) => club.one(ctx, who, 'select public.admin_save_club_product($1, $2) as r', [id, data]);
const saveBatch = (ctx, who, id, data) => club.one(ctx, who, 'select public.admin_save_club_batch($1, $2) as r', [id, data]);

export const tests = [
  {
    name: 'saving one part keeps the rest, unknown parts are dropped, and a shipment’s own words win',
    async run(ctx) {
      await club.flip(ctx, 'club_enabled', true);
      const made = await club.makeBatch(ctx);
      const ops = await club.staff(ctx, 'admin_operations');
      await saveProduct(ctx, ops, made.productId, { details: DETAILS });
      await saveProduct(ctx, ops, made.productId, { description: 'For a desk' });
      await saveBatch(ctx, ops, made.batchId, { details: { pickup_hours: 'Saturday, 10 to 2', expected: { shipped: '2027-02-01', nothing: '2027-02-02' } }, show_interest_count: true });
      const me = await club.buyer(ctx);
      const page = await item(ctx, me, made.batchId);
      assert.deepEqual([page.name, page.description, page.category, page.details.supplier_country, page.details.pickup_hours], ['Scenario lamp', 'For a desk', 'Home', 'China', 'Saturday, 10 to 2']);
      assert.deepEqual([page.details.specs.length, 'secret_margin' in page.details], [1, false]);
      assert.equal(page.timeline.length, 7);
      assert.equal(page.timeline.find((t) => t.step === 'shipped').expected, '2027-02-01');
      assert.doesNotMatch(JSON.stringify(page), /supplier_id|usd|fee_minor|margin|buffer/);
      for (const words of ['Insider price today', 'Lower than the retail price', '20% off', 'Paid into escrow']) {
        await assert.rejects(() => saveProduct(ctx, ops, made.productId, { details: { about: words } }), /wording_refused/, words);
      }
    },
  },
  {
    name: 'progress and time left are worked out by the database',
    async run(ctx) {
      const made = await club.makeBatch(ctx, { target: 8, maxUnits: 5 });
      const [a, b] = [await club.buyer(ctx), await club.buyer(ctx)];
      await club.interest(ctx, a, made.batchId, 3);
      assert.equal((await item(ctx, b, made.batchId)).progress, null);
      await saveBatch(ctx, made.sup, made.batchId, { show_interest_count: true, interest_closes_at: new Date(Date.now() + 3_600_000).toISOString() });
      const page = await item(ctx, b, made.batchId);
      assert.deepEqual(page.progress, { units: 3, target: 8, percent: 37, paid: false });
      assert.ok(page.deadline.seconds_left > 3500 && page.deadline.seconds_left <= 3600);
      const card = (await club.one(ctx, b, 'select public.club_list_open() as r', [])).batches.find((x) => x.id === made.batchId);
      assert.deepEqual(card.progress, page.progress);
      await saveBatch(ctx, made.sup, made.batchId, { interest_closes_at: new Date(Date.now() - 1000).toISOString() });
      await assert.rejects(() => club.interest(ctx, b, made.batchId), /interest_closed/);
      assert.equal((await item(ctx, b, made.batchId)).deadline.seconds_left, 0);
      const paid = await club.openBatch(ctx, { target: 4 }, [a]);
      await club.pay(ctx, (await club.checkout(ctx, a, paid.batchId)).payment_id);
      assert.deepEqual((await item(ctx, b, paid.batchId)).progress, { units: 1, target: 4, percent: 25, paid: true });
    },
  },
  {
    name: 'an option must be chosen, and its limit per member holds across orders',
    async run(ctx) {
      const me = await club.buyer(ctx);
      const made = await club.openBatch(ctx, { target: 9, maxUnits: 6 }, [me]);
      await saveProduct(ctx, made.sup, made.productId, { variants: [{ size: 'M', colour: 'Black', max_per_member: 2 }, { size: 'L', colour: 'Black' }] });
      const [m, l] = (await item(ctx, me, made.batchId)).variants;
      const buy = (units, variant) => club.one(ctx, me, "select public.club_checkout($1, $2, 'preorder-v1', $3) as r", [made.batchId, units, variant]);
      await assert.rejects(() => buy(1, null), /variant_required/);
      await assert.rejects(() => buy(1, made.productId), /variant_required/);
      await assert.rejects(() => buy(3, m.id), /variant_limit/);
      const first = await buy(2, m.id);
      await club.pay(ctx, first.payment_id);
      await assert.rejects(() => buy(1, m.id), /variant_limit/);
      await buy(2, l.id);
      const order = (await club.one(ctx, me, 'select public.club_my_orders() as r', [])).find((o) => o.id === first.order_id);
      assert.deepEqual([order.option, order.timeline.length], ['M, Black', 7]);
      assert.match((await club.row(ctx, 'payments', first.payment_id)).description, /M, Black/);
      await saveProduct(ctx, made.sup, made.productId, { variants: [{ size: 'L', colour: 'Black' }] });
      assert.deepEqual((await item(ctx, me, made.batchId)).variants.map((v) => v.size), ['L']);
      await assert.rejects(() => saveProduct(ctx, made.sup, made.productId, { variants: [{ size: '', colour: '' }] }), /variants_invalid/);
    },
  },
  {
    name: 'a wish is one member’s own; drafts, hidden shipments and unpublished products cannot be opened',
    async run(ctx) {
      const made = await club.makeBatch(ctx);
      const [me, other] = [await club.buyer(ctx), await club.buyer(ctx)];
      await club.one(ctx, me, 'select public.club_wish($1, true) as r', [made.productId]);
      assert.deepEqual([(await item(ctx, me, made.productId)).wished, (await item(ctx, other, made.batchId)).wished], [true, false]);
      await ctx.admin.query('update public.club_batches set hidden = true where id = $1', [made.batchId]);
      await assert.rejects(() => item(ctx, me, made.batchId), /item_not_found/);
      const list = await club.one(ctx, me, 'select public.club_list_open() as r', []);
      assert.ok(!list.batches.some((b) => b.id === made.batchId) && list.wishes.some((w) => w.product_id === made.productId));
      await saveProduct(ctx, made.sup, made.productId, { published: false });
      await assert.rejects(() => item(ctx, me, made.productId), /item_not_found/);
      await assert.rejects(() => club.one(ctx, me, 'select public.club_wish($1, true) as r', [made.productId]), /item_not_found/);
    },
  },
  {
    name: 'Export products are for vendors, have no price, and cannot become a shipment',
    async run(ctx) {
      const sup = await club.staff(ctx, 'admin_super');
      const id = await saveProduct(ctx, sup, null, { name: 'Dried hibiscus', category: 'Farm produce', side: 'export', published: true, details: { about: 'Sold by the bag.' } });
      const vendor = await club.vendor(ctx);
      const buyer = await club.buyer(ctx);
      assert.ok((await club.one(ctx, vendor, 'select public.club_export_list() as r', [])).some((p) => p.product_id === id));
      assert.equal('price' in (await item(ctx, vendor, id)), false);
      await assert.rejects(() => item(ctx, buyer, id), /not_a_vendor/);
      assert.ok(!JSON.stringify(await club.one(ctx, buyer, 'select public.club_list_open() as r', [])).includes(id));
      await assert.rejects(() => saveBatch(ctx, sup, null, { product_id: id, target_units: 5, cost: club.COST, rate_kobo_per_usd: 150000, rate_source: 'scenario' }), /export_not_sold/);
      await club.flip(ctx, 'club_payments', false);
      await club.flip(ctx, 'club_enabled', false);
    },
  },
  cleanup,
];
