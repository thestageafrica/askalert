import assert from 'node:assert/strict';
import { call, makeWorld, addQuote, choose } from '../p13x-fixtures.mjs';

export const title = "The buyer's budget never reaches a vendor";

/** The buyer's maximum in this scenario, ₦250,000, in every way it could be written. */
// Keys, labels and the figure itself. (The buyer's own sentence may keep the word, with the figure hidden.)
const LEAK = /budget[a-z_]*"|budget *:|budget up to|ceiling|25000000|20000000|250,000|250000/i;
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

export const tests = [
  {
    name: 'no vendor-facing answer, stored lead, waiting alert or template carries it; the buyer and the admin still see it',
    async run(ctx) {
      const { admin, as } = ctx;
      const w = await makeWorld(ctx, { budgetMax: 25_000_000 });
      const requestId = w.created.request_id;
      const need = {
        summary: undefined, budgetMaxMinor: 25000000, budgetMinMinor: 20000000,
        structured: { typeName: 'Apartment', items: [{ serviceSlug: 'plumbing', serviceName: 'Plumbing', quantity: 1, attributes: { budget: 250000 } }],
          attributes: { problem: 'Sink leaking. My budget is 250000 please.', budget: '250000' }, budgetMaxMinor: 25000000 },
      };
      await admin.query(`update public.requests set budget_max_minor = 25000000, need_payload = (need_payload - 'summary' - 'summaryAuto') || $2::jsonb where id = $1`, [requestId, JSON.stringify(need)]);
      const summary = (await admin.query(`select need_payload->>'summary' as s from public.requests where id = $1`, [requestId])).rows[0].s;
      assert.match(summary, /Plumbing/);
      assert.ok(!/250/.test(summary), summary);

      const quote = await addQuote(ctx, w, { type: 'fixed', amount: 4_500_000 });
      const vendor = quote.vendor;
      await choose(ctx, w, quote);
      // A lead written the old way, with the budget in it, is cleaned as it is stored.
      await admin.query(`update public.vendor_leads set payload = payload || $2::jsonb where id = $1`, [quote.leadId,
        JSON.stringify({ budgetMaxMinor: 25000000, budgetMinMinor: 20000000, summary: 'Plumbing\n• Budget up to ₦250,000\nBudget: ₦250,000' })]);

      const seen = {};
      const rpc = async (name, sql, params = []) => { seen[name] = (await call(as, vendor, sql, params)).rows; };
      await rpc('vendor_list_leads', 'select public.vendor_list_leads() as r');
      await rpc('vendor_get_lead', 'select public.vendor_get_lead($1) as r', [quote.leadId]);
      await rpc('vendor_list_bookings', 'select public.vendor_list_bookings() as r');
      await rpc('vendor_list_earnings', 'select public.vendor_list_earnings() as r');
      await rpc('support_options', 'select public.support_options($1) as r', ['vendor']);
      await rpc('vendor_leads (direct)', 'select * from public.vendor_leads');
      await rpc('messages (direct)', 'select body from public.messages');
      seen.alerts = (await admin.query(`select payload->>'body' as b, payload->'templateValues' as t from public.whatsapp_outbox where idempotency_key like 'vendor-lead:%'`)).rows;
      seen.templates = (await admin.query(`select name, body, variable_names, buttons, example_values from public.whatsapp_templates where audience = 'vendor'`)).rows;
      for (const [name, rows] of Object.entries(seen)) {
        const hit = JSON.stringify(rows).match(LEAK);
        assert.ok(!hit, `${name} shows the budget: ...${JSON.stringify(rows).slice(Math.max(0, (hit?.index ?? 0) - 120), (hit?.index ?? 0) + 60)}`);
      }
      assert.ok(seen.templates.length > 0);
      assert.equal(seen['vendor_leads (direct)'].length > 0, true, 'the vendor can read their lead, and it is clean');

      const mine = (await call(as, w.buyer, 'select budget_max_minor from public.requests where id = $1', [requestId])).rows[0];
      assert.equal(mine.budget_max_minor, 25000000, 'the buyer still sees it');
      const ops = (await call(as, w.ops, 'select public.admin_get_request($1) as r', [requestId])).rows[0].r;
      assert.match(JSON.stringify(ops), /25000000/, 'the admin still sees it');
      assert.equal((await svc(as, 'select budget_max_minor from public.requests where id = $1', [requestId])).rows[0].budget_max_minor, 25000000, 'the server keeps it for matching');
    },
  },
  {
    name: 'a signed-in vendor is refused the budget columns and the settings function',
    async run(ctx) {
      const w = await makeWorld(ctx, { budgetMax: 25_000_000 });
      const quote = await addQuote(ctx, w, { type: 'fixed', amount: 4_500_000 });
      const rows = (await call(ctx.as, quote.vendor, 'select budget_min_minor, budget_max_minor, need_payload from public.requests')).rows;
      assert.equal(rows.length, 0, 'row level security gives a vendor no request row');
      await assert.rejects(call(ctx.as, quote.vendor, 'select public.negotiation_settings_for($1)', [w.created.request_id]), /permission denied/);
      await assert.rejects(call(ctx.as, w.buyer, 'select public.negotiation_settings_for($1)', [w.created.request_id]), /permission denied/);
      await assert.rejects(call(ctx.as, quote.vendor, 'select public.negotiation_session_view($1)', [w.created.request_id]).then((r) => r), /forbidden|does not exist/);
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
