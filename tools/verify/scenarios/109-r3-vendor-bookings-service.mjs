/**
 * Scenario 109: the vendor's booking list says which service each job is for, so it can be filtered.
 */
import assert from 'node:assert/strict';
import { FEE, addQuote, call, choose, makeWorld } from '../p13x-fixtures.mjs';

export const title = 'Vendor bookings: each row carries its service slug and name';

export const tests = [
  {
    name: 'the vendor list returns the service of every booking, and only the vendor sees it',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
      const { bookingId } = await choose(ctx, w, q);
      const slug = (
        await ctx.admin.query(
          `select r.category_slug from public.bookings b
             join public.missions m on m.id = b.mission_id
             join public.requests r on r.id = m.request_id where b.id = $1`,
          [bookingId],
        )
      ).rows[0]?.category_slug;
      // The category may not be in the categories table in the test database: give it a name.
      await ctx.admin.query(
        `insert into public.categories (slug, name, icon) values ($1, 'Test service', 'wrench')
         on conflict (slug) do update set name = 'Test service'`,
        [slug],
      );

      const list = (await call(ctx.as, q.vendor, 'select public.vendor_list_bookings() as r')).rows[0].r;
      const mine = list.filter((row) => row.service_slug === slug);
      assert.ok(mine.length > 0, 'a row with the request service slug');
      assert.equal(mine[0].service_name, 'Test service');

      const other = (await call(ctx.as, w.buyer, 'select public.vendor_list_bookings() as r')).rows[0].r;
      assert.equal(other.length, 0, 'a buyer has no vendor bookings');
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed so later scenarios start from no catalog',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
      await admin.query("delete from public.categories where name = 'Test service' and slug like 'p13x-%'");
    },
  },
];
