/**
 * Scenario 136: a request made in the app has a summary with its details, so the vendor's WhatsApp
 * lead card, the lead card and the booking card are not just "House · Plumbing". Any service in any
 * category gets the same, and a request that already has a summary is left alone.
 */
import assert from 'node:assert/strict';
import { makeWorld } from '../p13x-fixtures.mjs';

export const title = 'Rich request summary: details for the vendor alert, lead card and booking card';

const one = async (ctx, sql, params) => (await ctx.admin.query(sql, params)).rows[0];

const structured = (slug, name, extra = {}) => ({
  typeName: 'Apartment',
  items: [{ serviceSlug: slug, serviceName: name, quantity: 1, attributes: {} }],
  attributes: { problem: 'Kitchen sink is leaking under the tap.', inspection_date: '2026-12-10' },
  startDate: '2026-12-10',
  startTime: '09:00',
  venueText: '12 Admiralty Way',
  locationSlug: 'lagos:lekki-phase-1',
  budgetMaxMinor: 4500000,
  ...extra,
});

export const tests = [
  {
    name: 'the summary names the service, the problem, the date and the place, and never the budget',
    async run(ctx) {
      const s = (await one(ctx, 'select public.request_build_summary($1,$2,$3,$4::jsonb) as s',
        ['home-care', 'lagos:lekki', 4500000, JSON.stringify({ categoryName: 'Home care', structured: structured('plumbing', 'Plumbing') })])).s;
      const lines = s.split('\n');
      assert.equal(lines[0], 'Home care · Apartment');
      assert.ok(lines.includes('Plumbing'), 'a service that is not counted is named without a number');
      assert.ok(lines.includes('Problem: Kitchen sink is leaking under the tap.'));
      assert.ok(lines.includes('Needed: 10 Dec 2026, 09:00'));
      assert.ok(lines.includes('Lekki Phase 1, Lagos'));
      assert.ok(!/Admiralty/.test(s), 'the street address stays private');
      assert.ok(!/budget|45,000/i.test(s), 'the buyer\'s limit is not in the text vendors read');
      assert.ok(!s.includes('inspection_date') && !/Inspection/.test(s), 'internal fields stay out');
    },
  },
  {
    name: 'other services and categories get the same, and a request with no details gets nothing invented',
    async run(ctx) {
      const b = (await one(ctx, 'select public.request_build_summary($1,$2,$3,$4::jsonb) as s',
        ['beauty-at-home', 'lagos:victoria-island', null, JSON.stringify({ structured: structured('barbing', 'Barbing / Haircut', { typeName: 'Everyday', budgetMaxMinor: null, attributes: {} }) })])).s;
      assert.match(b, /^Beauty at home|^Beauty At Home/);
      assert.ok(b.includes('1 person of Barbing / Haircut'));
      assert.ok(!/budget/i.test(b));
      const none = (await one(ctx, 'select public.request_build_summary($1,$2,$3,$4::jsonb) as s', ['home-care', 'lagos:lekki', null, '{}'])).s;
      assert.equal(none, null);
    },
  },
  {
    name: 'a request saved with only a title gets a summary; a request with its own summary keeps it; an edit rebuilds it',
    async run(ctx) {
      const w = await makeWorld(ctx);
      const id = w.created.request_id;
      await ctx.admin.query(
        `update public.requests set need_payload = (need_payload - 'summary' - 'summaryAuto') || $2::jsonb where id = $1`,
        [id, JSON.stringify({ title: 'House · Plumbing', structured: structured('plumbing', 'Plumbing') })]);
      let r = await one(ctx, `select need_payload->>'summary' as s, need_payload->>'summaryAuto' as auto from public.requests where id = $1`, [id]);
      assert.match(r.s, /Plumbing × 1/);
      assert.equal(r.auto, 'true');

      await ctx.admin.query(
        `update public.requests set need_payload = need_payload || $2::jsonb where id = $1`,
        [id, JSON.stringify({ structured: structured('plumbing', 'Plumbing', { startDate: '2026-12-20' }) })]);
      r = await one(ctx, `select need_payload->>'summary' as s from public.requests where id = $1`, [id]);
      assert.match(r.s, /Needed: 20 Dec 2026/, 'an edit rebuilds the summary: ' + r.s);

      await ctx.admin.query(
        `update public.requests set need_payload = (need_payload - 'summaryAuto') || '{"summary":"My own words"}'::jsonb where id = $1`, [id]);
      r = await one(ctx, `select need_payload->>'summary' as s from public.requests where id = $1`, [id]);
      assert.equal(r.s, 'My own words', 'a summary somebody wrote is never replaced');
    },
  },
  {
    name: 'the WhatsApp lead alert is the lead card: title, ref, details, then Quote, Ask and Decline',
    async run(ctx) {
      const phone = '+2348031112233';
      const wi = await one(ctx, `insert into public.whatsapp_identities (phone_e164, phone_hash, last_inbound_at)
                                 values ($1, 'h-136', timezone('utc', now())) returning id`, [phone]);
      const lead = '11111111-1111-4111-8111-111111111136';
      const summary = 'Home care · Apartment\nPlumbing × 1\nProblem: Kitchen sink is leaking.\nNeeded: 2026-12-10';
      const out = (await one(ctx, 'select public.request_enqueue_vendor_lead_whatsapp($1,$2,$3,$4,$5,$6,$7) as r',
        [lead, wi.id, 'LD-ABC123', summary, 'plumbing', 'lagos:lekki', 1])).r;
      assert.equal(out.ok, true);
      const p = (await one(ctx, 'select payload from public.whatsapp_outbox where id = $1', [out.outboxId])).payload;
      const lines = p.body.split('\n');
      assert.equal(lines[0], 'New AskAlert lead');
      assert.equal(lines[1], 'Ref: LD-ABC123');
      assert.ok(lines.includes('Plumbing × 1') && lines.includes('Problem: Kitchen sink is leaking.'));
      assert.deepEqual(p.buttons.map((b) => b.title), ['Quote', 'Ask', 'Decline']);
      assert.ok(p.body.length <= 900);
      await ctx.admin.query('delete from public.whatsapp_outbox where id = $1', [out.outboxId]);
      await ctx.admin.query('delete from public.whatsapp_identities where id = $1', [wi.id]);
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed so later scenarios start from no catalog',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
