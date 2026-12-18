import assert from 'node:assert/strict';
import { world, harness } from './144-moderator-whatsapp-path.mjs';

export const title = 'Buyer Free on WhatsApp: a vendor message only inside the open 24-hour window';

const relays = async (admin, identityId) =>
  (await admin.query("select payload from public.whatsapp_outbox where identity_id = $1 and idempotency_key like 'relay:%' order by created_at", [identityId])).rows;
const appNotices = async (admin, userId) =>
  (await admin.query("select count(*)::int as n from public.notifications where user_id = $1 and event_type = 'chat_message'", [userId])).rows[0].n;

/** The buyer's own phone on the request, last heard from `ago` hours back. */
async function buyerNumber(admin, w, ago) {
  const id = (await admin.query(
    `insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at)
     values (gen_random_uuid(), $1, $1, $2, now(), now() - make_interval(hours => $3)) returning id`,
    [`+2348${Math.floor(10000000 + Math.random() * 89999999)}`, w.buyer, ago])).rows[0].id;
  await admin.query('update public.requests set whatsapp_identity_id = $2 where id = $1', [w.requestId, id]);
  return id;
}

async function ask(admin, as, ago) {
  const w = await world(admin, as);
  const identity = await buyerNumber(admin, w, ago);
  await admin.query('insert into public.vendor_whatsapp_links (vendor_profile_id, identity_id, verified_at) values ($1, $2, now()) on conflict do nothing', [w.vendor.profileId, w.identityId]);
  const vendor = await harness(admin, as, w);
  const asked = await vendor.send('ask', 'What time should I come?');
  assert.equal(asked.delivered, true);
  return { w, identity };
}

export const tests = [
  {
    name: 'window open: the message is queued for WhatsApp, marked window-only, with no allowance spent',
    async run({ admin, as }) {
      const { w, identity } = await ask(admin, as, 1);
      const rows = await relays(admin, identity);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].payload.serviceWindowOnly, true);
      assert.equal(rows[0].payload.templateName, undefined);
      const spent = await admin.query("select count(*)::int as n from public.usage_events where user_id = $1 and action like 'send_whatsapp%'", [w.buyer]);
      assert.equal(spent.rows[0].n, 0);
      assert.equal(await appNotices(admin, w.buyer), 1);
    },
  },
  {
    name: 'window closed: nothing for WhatsApp, the app notification is there',
    async run({ admin, as }) {
      const { w, identity } = await ask(admin, as, 30);
      assert.equal((await relays(admin, identity)).length, 0);
      assert.equal(await appNotices(admin, w.buyer), 1);
    },
  },
  {
    name: 'cleanup',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p144 moderator'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p144-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p144-%'");
    },
  },
];
