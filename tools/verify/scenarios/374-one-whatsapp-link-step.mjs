import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin, signedIn } from '../helpers.mjs';
import { clearTestCatalog, newBuyer } from '../p13x-fixtures.mjs';
import { answerCapture, newNumber, waPhone } from '../wa-client.mjs';

const sql = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000313_one_whatsapp_link_step${ext}`, import.meta.url), 'utf8');

export const title = 'Linking a WhatsApp number: one set of steps for both paths, and only on a verified number';

export async function setup({ admin: db }) {
  // Other scenarios leave a catalogue of made-up services published; this one asks for a real one.
  await clearTestCatalog(db);
  return {};
}

const one = async (ctx, q, values) => (await ctx.admin.query(q, values)).rows[0];
const count = async (ctx, q, values) => Number((await one(ctx, q, values)).n);
const as = (ctx, userId, q, values) => ctx.as(signedIn(userId), (c) => c.query(q, values));

async function withRequest(ctx) {
  const phone = await waPhone(ctx.admin);
  const reply = await answerCapture(phone, await phone.say('I need AC repair in Lekki'));
  const identity = await phone.identity();
  const request = await one(ctx, 'select * from public.requests where whatsapp_identity_id = $1', [identity.id]);
  return { phone, identity, request, token: /token=([0-9a-f]+)/.exec(reply.text)?.[1] };
}

async function assertLinked(ctx, { identity, request }, userId) {
  const after = await one(ctx, `select i.user_id, i.identity_state, b.claimed_user_id, p.phone_verified_at, p.phone_e164,
      r.buyer_user_id, r.status::text status, r.request_ref
      from public.whatsapp_identities i
      join public.whatsapp_buyers b on b.whatsapp_identity_id = i.id
      join public.requests r on r.id = $2
      join public.profiles p on p.id = $3
      where i.id = $1`, [identity.id, request.id, userId]);
  assert.equal(after.user_id, userId);
  assert.equal(after.identity_state, 'linked');
  assert.equal(after.claimed_user_id, userId);
  assert.equal(after.phone_e164, identity.phoneE164 ?? identity.phone_e164);
  assert.ok(after.phone_verified_at);
  assert.equal(after.buyer_user_id, userId);
  assert.equal(after.status, 'active');
  assert.equal(after.request_ref, request.request_ref);
  assert.equal(await count(ctx, 'select count(*) n from public.missions where request_id = $1', [request.id]), 1);
  assert.equal(await count(ctx, 'select count(*) n from public.conversation_participants where whatsapp_identity_id = $1 and user_id is distinct from $2', [identity.id, userId]), 0);
  const copied = await count(ctx, `select count(*) n from public.whatsapp_identity_consents c where c.identity_id = $1
      and not exists (select 1 from public.consents u where u.user_id = $2 and u.type = c.type and u.version = c.version)`, [identity.id, userId]);
  assert.equal(copied, 0);
}

export const tests = [
  {
    name: 'the account link: identity, buyer, consents, conversations and the waiting request, in one step',
    async run(ctx) {
      const w = await withRequest(ctx);
      const user = await newBuyer(ctx.admin);
      const done = (await as(ctx, user, 'select public.redeem_whatsapp_claim_token($1) r', [w.token])).rows[0].r;
      assert.equal(done.ok, true);
      assert.equal(done.merged_requests, 1);
      await assertLinked(ctx, w, user);
      await w.phone.close();
    },
  },
  {
    name: 'the VERIFY code sent from WhatsApp does the same steps',
    async run(ctx) {
      const w = await withRequest(ctx);
      const user = await newBuyer(ctx.admin);
      const asked = (await as(ctx, user, 'select public.request_phone_verification($1) r', [w.phone.phoneE164])).rows[0].r;
      const reply = await w.phone.say(`VERIFY ${asked.code}`);
      assert.match(reply.text, /verified/i);
      await assertLinked(ctx, w, user);
      await w.phone.close();
    },
  },
  {
    name: 'a number already verified on an account is linked when it first writes in, without link or code',
    async run(ctx) {
      const waId = newNumber();
      const user = await newBuyer(ctx.admin);
      await ctx.admin.query("insert into public.verified_phones (phone_e164, user_id, method) values ($1, $2, 'whatsapp_signup')", [`+${waId}`, user]);
      const phone = await waPhone(ctx.admin, { waId });
      await phone.say('hi');
      const identity = await one(ctx, 'select user_id, identity_state from public.whatsapp_identities where phone_e164 = $1', [`+${waId}`]);
      assert.equal(identity.user_id, user);
      assert.equal(identity.identity_state, 'linked');
      await phone.close();
    },
  },
  {
    name: 'never on an unverified number, and only the server may call the linking step',
    async run(ctx) {
      const w = await withRequest(ctx);
      const user = await newBuyer(ctx.admin);
      await ctx.admin.query('update public.profiles set phone_e164 = $1 where id = $2', [w.phone.phoneE164, user]);
      const direct = (await ctx.as({ role: 'service_role' }, (c) => c.query('select public.link_whatsapp_identity_to_user($1, $2) r', [w.identity.id, user]))).rows[0].r;
      assert.deepEqual(direct, { ok: false, reason: 'not_verified' });
      await assert.rejects(as(ctx, user, 'select public.link_whatsapp_identity_to_user($1, $2)', [w.identity.id, user]), /permission denied/);
      assert.equal((await one(ctx, 'select user_id from public.whatsapp_identities where id = $1', [w.identity.id])).user_id, null);
      await w.phone.close();
    },
  },
  {
    name: 'an app request and a WhatsApp one for the same thing on the same day are shown as a possible duplicate, not merged',
    async run(ctx) {
      const boss = await createAdmin(ctx.admin, 'admin_super');
      const w = await withRequest(ctx);
      const user = await newBuyer(ctx.admin);
      await as(ctx, user, 'select public.redeem_whatsapp_claim_token($1)', [w.token]);
      const copy = await one(ctx, `insert into public.requests (buyer_user_id, category_slug, area_slug, need_payload, status, request_source, catalog_version_id)
          select buyer_user_id, category_slug, area_slug, need_payload, 'active', 'web', catalog_version_id from public.requests where id = $1 returning id`, [w.request.id]);
      await ctx.admin.query('insert into public.request_items (request_id, service_slug, quantity) select $1, service_slug, quantity from public.request_items where request_id = $2', [copy.id, w.request.id]);
      const found = (await as(ctx, boss.userId, 'select * from public.admin_request_duplicates($1::uuid[])', [[w.request.id, copy.id]])).rows;
      assert.equal(found.length, 2);
      assert.equal(await count(ctx, 'select count(*) n from public.requests where buyer_user_id = $1', [user]), 2);
      await assert.rejects(as(ctx, user, 'select * from public.admin_request_duplicates($1::uuid[])', [[copy.id]]), /not_admin/);
      await w.phone.close();
    },
  },
  {
    name: 'migration 313 rolls back and applies again',
    async run(ctx) {
      const has = async (name) => (await one(ctx, 'select count(*)::int n from pg_proc where proname = $1', [name])).n;
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      assert.equal(await has('link_whatsapp_identity_to_user'), 0);
      assert.equal(await has('claim_whatsapp_identity_for_user'), 1);
      await ctx.admin.query(sql('migrations', '.sql'));
      assert.equal(await has('link_whatsapp_identity_to_user'), 1);
      assert.equal(await has('claim_whatsapp_identity_for_user'), 0);
    },
  },
];
