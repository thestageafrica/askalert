import assert from 'node:assert/strict';
import { createVendor } from '../helpers.mjs';
import { makeWorld, seedLead } from '../p13x-fixtures.mjs';

export const title = 'Vendor event emails: the facts lookup returns service, area, time left and the inspection ask, never a budget, a message or another vendor\'s lead';

const service = { role: 'service_role' };

const notify = (admin, userId, eventType, data = {}, body = 'Body text.') =>
  admin
    .query(
      `insert into public.notifications (user_id, event_type, title, body, url, mode, data)
       values ($1, $2, 'A notice', $3, '/vendor/', 'vendor', $4::jsonb) returning id`,
      [String(userId), eventType, body, JSON.stringify(data)],
    )
    .then((r) => r.rows[0].id);

const outboxFor = async (admin, notificationId) =>
  (await admin.query('select id, kind from public.vendor_status_emails where notification_id = $1', [notificationId])).rows[0];

const facts = (as, outboxId) =>
  as(service, (c) => c.query('select public.vendor_event_email_facts($1) as f', [outboxId])).then((r) => r.rows[0].f);

async function leadFixture(ctx) {
  const world = await makeWorld(ctx, { budgetMax: 6000000 });
  const vendor = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
  const leadId = await seedLead(ctx.admin, world.created, vendor.profileId);
  return { world, vendor, leadId };
}

// makeWorld publishes a throw-away catalog category (p13x). Leave the live catalog as it was found.
const cleanupWorld = async (admin) => {
  await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
  await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
  await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
};

const allTests = [
  {
    name: 'a new lead gives service and quantity, area, time left and the buyer first name, and no budget anywhere',
    async run(ctx) {
      const { world, vendor, leadId } = await leadFixture(ctx);
      await ctx.admin.query("update public.profiles set display_name = 'Ada Okafor' where id = $1", [world.buyer]);
      // The app writes each item with its display name; the lookup uses it.
      await ctx.admin.query(
        `update public.requests
            set need_payload = jsonb_set(need_payload, '{structured,items,0,serviceName}', '"Service one"'::jsonb, true)
          where id = $1`,
        [world.created.request_id],
      );
      const nid = await notify(ctx.admin, vendor.userId, 'vendor_lead', { request_id: world.created.request_id, lead_id: leadId },
        'Plumbing\nBudget: ₦45,000');
      const out = await outboxFor(ctx.admin, nid);
      assert.equal(out.kind, 'new_lead');
      const f = await facts(ctx.as, out.id);
      assert.equal(f.leadId, leadId);
      assert.match(f.service, /Service one × 1/);
      assert.ok(f.area && f.area.length > 1, 'an area name');
      assert.equal(f.requestTitle, 'AC servicing');
      assert.equal(f.buyerFirstName, 'Ada');
      assert.match(f.expiresAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      const json = JSON.stringify(f);
      assert.doesNotMatch(json, /budget|minimum|maximum|range|4000000|6000000|45,000/i);
    },
  },
  {
    name: 'the inspection ask and its preferred day and time come through, written for people',
    async run(ctx) {
      const { world, vendor, leadId } = await leadFixture(ctx);
      await ctx.admin.query(
        `update public.requests
            set need_payload = jsonb_set(need_payload, '{structured,attributes}',
              '{"inspection_requested":"true","inspection_date":"2026-12-17","inspection_time":"10:30"}'::jsonb, true)
          where id = $1`,
        [world.created.request_id],
      );
      const nid = await notify(ctx.admin, vendor.userId, 'vendor_lead', { lead_id: leadId });
      const f = await facts(ctx.as, (await outboxFor(ctx.admin, nid)).id);
      assert.equal(f.inspectionRequested, true);
      assert.equal(f.inspectionWhen, 'Thu 17 Dec 2026, 10:30');
    },
  },
  {
    name: 'a lead that belongs to another vendor is not used, and a chat message text never appears',
    async run(ctx) {
      const { leadId } = await leadFixture(ctx);
      const other = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
      const nid = await notify(ctx.admin, other.userId, 'chat_message', { lead_id: leadId }, 'my private message text');
      const out = await outboxFor(ctx.admin, nid);
      assert.equal(out.kind, 'buyer_message');
      const f = await facts(ctx.as, out.id);
      assert.equal(f.leadId, undefined);
      assert.doesNotMatch(JSON.stringify(f), /private message text/);
    },
  },
  {
    name: 'only the service role can read facts; an unknown row gives an empty object',
    async run(ctx) {
      const { vendor, leadId } = await leadFixture(ctx);
      const nid = await notify(ctx.admin, vendor.userId, 'vendor_lead', { lead_id: leadId });
      const out = await outboxFor(ctx.admin, nid);
      await assert.rejects(
        ctx.as({ role: 'authenticated', sub: vendor.userId }, (c) => c.query('select public.vendor_event_email_facts($1)', [out.id])),
        /permission denied|not_authorised|42501/,
      );
      const none = await facts(ctx.as, '00000000-0000-4000-8000-000000000000');
      assert.deepEqual(none, {});
    },
  },
];

export const tests = allTests.map((t) => ({
  ...t,
  run: async (ctx) => {
    try {
      return await t.run(ctx);
    } finally {
      await cleanupWorld(ctx.admin);
    }
  },
}));
