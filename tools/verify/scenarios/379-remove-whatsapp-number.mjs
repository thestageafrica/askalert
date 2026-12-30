import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdmin, signedIn } from '../helpers.mjs';
import { clearTestCatalog, newBuyer } from '../p13x-fixtures.mjs';
import { answerCapture, waPhone } from '../wa-client.mjs';

const sql = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000318_remove_whatsapp_number${ext}`, import.meta.url), 'utf8');

const later = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000330_sign_in_lock_limits${ext}`, import.meta.url), 'utf8');

export const title = 'Removing a WhatsApp number: the number is new again, the account keeps its requests';

export async function setup({ admin: db }) {
  // Other scenarios leave a catalogue of made-up services published; this one asks for a real one.
  await clearTestCatalog(db);
  return {};
}

const q = async (ctx, text, values) => (await ctx.admin.query(text, values)).rows;
const service = (ctx, text, values) => ctx.as({ role: 'service_role' }, (c) => c.query(text, values));
const remove = async (ctx, user) => (await service(ctx, 'select public.service_remove_whatsapp_number($1) r', [user])).rows[0].r;

/** A number that has asked for something and then linked to an account. */
async function linked(ctx) {
  const phone = await waPhone(ctx.admin);
  await answerCapture(phone, await phone.say('I need AC repair in Lekki'));
  const identity = (await phone.identity()).id;
  const [claim] = await q(ctx, 'select id from public.whatsapp_claim_tokens where whatsapp_identity_id = $1 limit 1', [identity]);
  assert.ok(claim, 'a claim link was made');
  const user = await newBuyer(ctx.admin);
  await ctx.admin.query("insert into public.verified_phones (phone_e164, user_id, method) values ($1, $2, 'whatsapp_signup')", [phone.phoneE164, user]);
  await ctx.admin.query('update public.profiles set phone_e164 = $1, phone_verified_at = now() where id = $2', [phone.phoneE164, user]);
  await service(ctx, 'select public.link_whatsapp_identity_to_user($1, $2)', [identity, user]);
  return { phone, identity, user };
}

export const tests = [
  {
    name: 'remove, then message again: a new number with the welcome and Create my account',
    async run(ctx) {
      const { phone, identity, user } = await linked(ctx);
      const [request] = await q(ctx, 'select id from public.requests where buyer_user_id = $1', [user]);
      assert.ok(request);
      assert.deepEqual(await remove(ctx, user), { ok: true });

      const [after] = await q(ctx, `select i.user_id, i.phone_e164, b.claimed_user_id, p.phone_e164 as profile_phone, p.phone_verified_at
        from public.whatsapp_identities i join public.whatsapp_buyers b on b.whatsapp_identity_id = i.id, public.profiles p
        where i.id = $1 and p.id = $2`, [identity, user]);
      assert.equal(after.user_id, null);
      assert.ok(after.phone_e164.startsWith('+999'));
      assert.deepEqual([after.claimed_user_id, after.profile_phone, after.phone_verified_at], [null, null, null]);
      assert.equal((await q(ctx, 'select 1 from public.verified_phones where user_id = $1 and released_at is null', [user])).length, 0);
      assert.equal((await q(ctx, 'select 1 from public.conversation_participants where whatsapp_identity_id = $1', [identity])).length, 0);
      assert.equal((await q(ctx, "select 1 from public.consents where user_id = $1 and type = 'whatsapp_optin' and granted", [user])).length, 0);
      assert.equal((await q(ctx, 'select 1 from public.requests where id = $1 and buyer_user_id = $2', [request.id, user])).length, 1, 'the request keeps its owner');
      const [late] = await q(ctx, `insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)
        values ($1, 'late-379', '{"kind":"text","body":"x"}', 'queued') returning status`, [identity]);
      assert.equal(late.status, 'skipped');

      const again = await waPhone(ctx.admin, { waId: phone.waId });
      const reply = await again.say('hi');
      const fresh = await again.identity();
      assert.notEqual(fresh.id, identity);
      assert.equal(fresh.user_id, null);
      assert.ok(JSON.stringify(reply.replies.map((r) => r.payload)).includes('Create my account'));
      await again.close();
      await phone.close();
    },
  },
  {
    name: 'a paid booking that is not finished keeps the number on',
    async run(ctx) {
      const { phone, user } = await linked(ctx);
      await ctx.admin.query(`insert into public.inspection_bookings (buyer_user_id, service_slug, state, fee_minor) values ($1, 'ac-repair', 'FEE_PAID', 500000)`, [user]);
      assert.deepEqual(await remove(ctx, user), { ok: false, reason: 'active_booking' });
      assert.equal((await q(ctx, 'select 1 from public.verified_phones where user_id = $1 and released_at is null', [user])).length, 1);
      await phone.close();
    },
  },
  {
    name: 'the test-number tool: owner only, last 4 and a reason, refused for an account with a payment',
    async run(ctx) {
      const boss = await createAdmin(ctx.admin, 'admin_super');
      const support = await createAdmin(ctx.admin, 'admin_support');
      const { phone, user } = await linked(ctx);
      const last4 = phone.phoneE164.slice(-4);
      const tool = (who, digits, reason = 'testing the onboarding') =>
        ctx.as(signedIn(who), (c) => c.query('select public.admin_unlink_test_number($1, $2, $3) r', [user, digits, reason])).then((res) => res.rows[0].r);
      await assert.rejects(tool(support.userId, last4), /not_authorised/);
      await assert.rejects(tool(user, last4), /not_authorised/);
      assert.equal((await tool(boss.userId, '0000' === last4 ? '1111' : '0000')).reason, 'no_match');
      assert.equal((await tool(boss.userId, last4, 'x')).reason, 'reason_needed');
      await ctx.admin.query("insert into public.payments (buyer_user_id, purpose, amount_minor, status) values ($1, 'plan', 100000, 'paid')", [user]);
      assert.equal((await tool(boss.userId, last4)).reason, 'has_money_or_bookings');
      // A paid payment has a processor fee record that points to it, so that goes first.
      await ctx.admin.query('delete from public.processor_fees where payment_id in (select id from public.payments where buyer_user_id = $1)', [user]);
      await ctx.admin.query('delete from public.payments where buyer_user_id = $1', [user]);
      assert.deepEqual(await tool(boss.userId, last4), { ok: true });
      assert.equal((await q(ctx, "select 1 from public.audit_log where action = 'whatsapp_number_removed' and record_id = $1", [user])).length, 1);
      await phone.close();
    },
  },
  {
    name: 'no browser role can call the server functions; 318 and 330 roll back and apply again',
    async run(ctx) {
      for (const call of ['select public.service_remove_whatsapp_number(gen_random_uuid())', "select public.unlink_whatsapp_number(gen_random_uuid(), 'x')",
        "select public.auth_throttle_begin(array['a'])", "select public.account_code_consume(gen_random_uuid(), 'x')"]) {
        await assert.rejects(ctx.as(signedIn(await newBuyer(ctx.admin)), (c) => c.query(call)), /permission denied/);
      }
      // 330 replaced 318's throttle function, so it comes off first and goes back on after.
      await ctx.admin.query(later('rollbacks', '.down.sql'));
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      await ctx.admin.query(sql('migrations', '.sql'));
      await ctx.admin.query(later('migrations', '.sql'));
    },
  },
];
