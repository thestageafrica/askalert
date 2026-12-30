import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { signedIn } from '../helpers.mjs';
import { clearTestCatalog, newBuyer } from '../p13x-fixtures.mjs';
import { answerCapture, newNumber, serviceConnection, waPhone } from '../wa-client.mjs';

export const title = 'WhatsApp accounts that hide their number: known by a hashed user ID, linked by code, joined to a number safely';

export async function setup({ admin: db }) {
  // Other scenarios leave a catalogue of made-up services published; this one asks for a real one.
  await clearTestCatalog(db);
  return {};
}

const newUserId = () => `NG.${BigInt(`0x${randomBytes(8).toString('hex')}`)}7`;
const q = async (ctx, text, values) => (await ctx.admin.query(text, values)).rows;
const one = async (ctx, text, values) => (await q(ctx, text, values))[0];
const service = async (ctx, text, values) => (await ctx.as({ role: 'service_role' }, (c) => c.query(text, values))).rows[0].r;
const latest = (ctx) => one(ctx, 'select * from public.whatsapp_identities order by created_at desc limit 1');
const verified = async (ctx, user) => (await q(ctx, 'select phone_e164 from public.verified_phones where user_id = $1 and released_at is null', [user])).map((r) => r.phone_e164);

async function code(ctx, user) {
  const profile = await one(ctx, 'select phone_e164 from public.profiles where id = $1', [user]);
  await ctx.admin.query("insert into public.number_change_grants (user_id, expires_at) values ($1, now() + interval '10 minutes') on conflict (user_id) do update set expires_at = excluded.expires_at", [user]);
  return (await ctx.as(signedIn(user), (c) => c.query('select public.request_phone_verification($1) r', [profile.phone_e164 ?? `+${newNumber()}`]))).rows[0].r.code;
}
async function link(ctx, user, person) {
  await person.say(`VERIFY ${await code(ctx, user)}`);
}

/** Every text or JSON value in the public tables that contains one of the strings. */
async function rowsHolding(ctx, strings) {
  const found = [];
  const columns = await q(ctx, `select c.table_name t, c.column_name k from information_schema.columns c join information_schema.tables x using (table_schema, table_name)
    where c.table_schema = 'public' and x.table_type = 'BASE TABLE' and c.data_type in ('text', 'jsonb', 'json', 'character varying')`);
  for (const { t, k } of columns) {
    const hit = await one(ctx, `select exists (select 1 from public."${t}" where ${strings.map((_, i) => `position($${i + 1} in "${k}"::text) > 0`).join(' or ')}) y`, strings);
    if (hit.y) found.push(`${t}.${k}`);
  }
  return found;
}

export const tests = [
  {
    name: 'a number only, a user ID only, and both: one row each, with the hashes that are known',
    async run(ctx) {
      const number = await waPhone(ctx.admin);
      await number.say('hi');
      const a = await number.identity();
      assert.ok(a.phone_hash && !a.bsuid_hash);

      const userId = newUserId();
      const hidden = await waPhone(ctx.admin, { waId: null, userId });
      const reply = await hidden.say('hi');
      const b = await latest(ctx);
      assert.ok(b.bsuid_hash && !b.phone_hash && b.bsuid_sealed);
      assert.match(b.phone_e164, /^\+999\d{12}$/);
      assert.equal(reply.replies.length, 1, 'answered like anyone else');
      await hidden.say('hello again');
      assert.equal((await q(ctx, 'select 1 from public.whatsapp_identities where bsuid_hash = $1', [b.bsuid_hash])).length, 1);

      const both = await waPhone(ctx.admin, { userId: newUserId() });
      await both.say('hi');
      const c = await both.identity();
      assert.ok(c.phone_hash && c.bsuid_hash);
      for (const p of [number, hidden, both]) await p.close();
    },
  },
  {
    name: 'an ID first seen beside a number still means that number when the number is hidden',
    async run(ctx) {
      const userId = newUserId();
      const both = await waPhone(ctx.admin, { userId });
      await both.say('hi');
      const before = await both.identity();
      const hidden = await waPhone(ctx.admin, { waId: null, userId });
      await hidden.say('hi');
      assert.equal((await latest(ctx)).id, before.id);
      await both.close();
      await hidden.close();
    },
  },
  {
    name: 'no row and no log line holds a user ID, and the number is only where numbers already were',
    async run(ctx) {
      const userId = newUserId();
      const hidden = await waPhone(ctx.admin, { waId: null, userId });
      await answerCapture(hidden, await hidden.say('I need AC repair in Lekki'));
      const user = await newBuyer(ctx.admin);
      await link(ctx, user, hidden);
      assert.deepEqual(await rowsHolding(ctx, [userId, userId.slice(3)]), []);
      assert.ok(!JSON.stringify(hidden.logs).includes(userId.slice(3)));
      const number = await waPhone(ctx.admin, { userId: newUserId() });
      await number.say('hi');
      assert.ok(!JSON.stringify(number.logs).includes(number.waId));
      await hidden.close();
      await number.close();
    },
  },
  {
    name: 'the code links the account, its request starts, sign-in by LOGIN code works, and no made-up number is shown',
    async run(ctx) {
      const hidden = await waPhone(ctx.admin, { waId: null, userId: newUserId() });
      await answerCapture(hidden, await hidden.say('I need AC repair in Lekki'));
      const row = await latest(ctx);
      const user = await newBuyer(ctx.admin);
      await link(ctx, user, hidden);
      const after = await one(ctx, 'select i.user_id, p.phone_e164, p.phone_verified_at, r.buyer_user_id, r.status::text status from public.whatsapp_identities i join public.profiles p on p.id = $2 join public.requests r on r.whatsapp_identity_id = i.id where i.id = $1', [row.id, user]);
      assert.equal(after.user_id, user);
      assert.equal(after.buyer_user_id, user);
      assert.equal(after.status, 'active');
      assert.ok(after.phone_verified_at);
      assert.equal(after.phone_e164, null);
      const status = (await ctx.as(signedIn(user), (c) => c.query('select public.phone_verification_status() r'))).rows[0].r;
      assert.equal(status.username_account, true);
      assert.ok(!JSON.stringify(status).includes('+999'));

      const [attempt, login] = [randomUUID(), randomUUID()];
      await service(ctx, "select public.wa_login_start($1, $2, 'signin', null, null, 'Chrome', 'Windows', 'Nigeria', $3) r", [attempt, login, randomUUID()]);
      assert.equal((await service(ctx, 'select public.wa_login_code($1, $2, $3, $4) r', [login, row.phone_e164, `h:${row.id}`, randomUUID()])).result, 'ask');
      assert.equal((await service(ctx, 'select public.wa_login_reply($1, true, $2) r', [row.phone_e164, randomUUID()])).result, 'allowed');
      // Signing in with a password goes by email: there is no number to look up.
      assert.equal((await service(ctx, 'select public.account_password_context($1) r', [user])).phone ?? null, null);
      await hidden.close();
    },
  },
  {
    name: 'an ID that belongs to one account is refused to another; the claim link works for a username account',
    async run(ctx) {
      const hidden = await waPhone(ctx.admin, { waId: null, userId: newUserId() });
      const reply = await answerCapture(hidden, await hidden.say('I need AC repair in Lekki'));
      const token = /token=([0-9a-f]+)/.exec(reply.text)[1];
      const [first, second] = [await newBuyer(ctx.admin), await newBuyer(ctx.admin)];
      const seen = (await ctx.as({ role: 'anon' }, (c) => c.query('select public.inspect_whatsapp_claim_token($1) r', [token]))).rows[0].r;
      assert.equal(seen.masked_phone, 'Your WhatsApp account');
      const done = (await ctx.as(signedIn(first), (c) => c.query('select public.redeem_whatsapp_claim_token($1) r', [token]))).rows[0].r;
      assert.equal(done.ok, true);
      assert.equal(done.phone_e164, null);
      await link(ctx, second, hidden);
      assert.equal((await latest(ctx)).user_id, first);
      assert.deepEqual(await verified(ctx, second), []);
      await hidden.close();
    },
  },
  {
    name: 'a changed number brings a new ID: it is a new person until a code links it, and then the old one is let go',
    async run(ctx) {
      const before = await waPhone(ctx.admin, { waId: null, userId: newUserId() });
      const user = await newBuyer(ctx.admin);
      await before.say('hi');
      await link(ctx, user, before);
      const old = await latest(ctx);
      const after = await waPhone(ctx.admin, { waId: null, userId: newUserId() });
      await after.say('hi');
      const fresh = await latest(ctx);
      assert.notEqual(fresh.id, old.id);
      assert.equal(fresh.user_id, null);
      await assert.rejects(ctx.as(signedIn(user), (c) => c.query('select public.request_phone_verification($1) r', [`+${newNumber()}`])).then(async () => {
        // the grant given by link() above is still open: without one the change is refused
        await ctx.admin.query('delete from public.number_change_grants where user_id = $1', [user]);
        return ctx.as(signedIn(user), (c) => c.query('select public.request_phone_verification($1) r', [`+${newNumber()}`]));
      }), /fresh_check_needed/);
      await link(ctx, user, after);
      assert.equal((await one(ctx, 'select user_id from public.whatsapp_identities where id = $1', [fresh.id])).user_id, user);
      assert.deepEqual(await verified(ctx, user), [fresh.phone_e164]);
      await before.close();
      await after.close();
    },
  },
  {
    name: 'a number that turns up later joins the username account, with its request, STOP and account',
    async run(ctx) {
      const userId = newUserId();
      const hidden = await waPhone(ctx.admin, { waId: null, userId });
      await answerCapture(hidden, await hidden.say('I need AC repair in Lekki'));
      const row = await latest(ctx);
      const user = await newBuyer(ctx.admin);
      await link(ctx, user, hidden);
      // No row for the number yet: the row simply gains it.
      const shown = await waPhone(ctx.admin, { userId });
      await shown.say('hi');
      const gained = await shown.identity();
      assert.equal(gained.id, row.id);
      assert.deepEqual(await verified(ctx, user), [shown.phoneE164]);
      assert.equal((await one(ctx, 'select phone_e164 from public.profiles where id = $1', [user])).phone_e164, shown.phoneE164);

      // Two rows, one with a STOP: joined into the number's row.
      const [waId, other] = [newNumber(), newUserId()];
      const byNumber = await waPhone(ctx.admin, { waId });
      await byNumber.say('hi');
      const byId = await waPhone(ctx.admin, { waId: null, userId: other });
      await answerCapture(byId, await byId.say('I need AC repair in Lekki'));
      const gone = await latest(ctx);
      await byId.say('STOP');
      const together = await waPhone(ctx.admin, { waId, userId: other });
      await together.say('hello');
      const kept = await byNumber.identity();
      assert.equal(kept.bsuid_hash, gone.bsuid_hash);
      assert.ok(kept.opted_out_at, 'the STOP stands');
      assert.equal((await one(ctx, 'select count(*)::int n from public.requests where whatsapp_identity_id = $1', [kept.id])).n, 1);
      assert.match((await one(ctx, 'select phone_hash from public.whatsapp_identities where id = $1', [gone.id])).phone_hash, /^removed:/);
      for (const p of [hidden, shown, byNumber, byId, together]) await p.close();
    },
  },
  {
    name: 'two accounts are never joined, even when one message carries the number of one and the ID of the other',
    async run(ctx) {
      const [waId, userId] = [newNumber(), newUserId()];
      const [a, b] = [await newBuyer(ctx.admin), await newBuyer(ctx.admin)];
      const byNumber = await waPhone(ctx.admin, { waId });
      await ctx.admin.query('update public.profiles set phone_e164 = $2 where id = $1', [a, byNumber.phoneE164]);
      await link(ctx, a, byNumber);
      const byId = await waPhone(ctx.admin, { waId: null, userId });
      await byId.say('hi');
      const second = await latest(ctx);
      await link(ctx, b, byId);
      const mixed = await waPhone(ctx.admin, { waId, userId });
      await mixed.say('hi');
      assert.equal((await byNumber.identity()).user_id, a);
      assert.equal((await byNumber.identity()).bsuid_hash, null);
      assert.equal((await one(ctx, 'select user_id from public.whatsapp_identities where id = $1', [second.id])).user_id, b);
      assert.deepEqual([await verified(ctx, a), await verified(ctx, b)], [[byNumber.phoneE164], [second.phone_e164]]);
      for (const p of [byNumber, byId, mixed]) await p.close();
    },
  },
  {
    name: 'two first messages at once make one row; the new functions are for the job runner only',
    async run(ctx) {
      const userId = newUserId();
      const [x, y] = [await serviceConnection(ctx.admin), await serviceConnection(ctx.admin)];
      const [p, r] = [await waPhone(ctx.admin, { waId: null, userId, db: x }), await waPhone(ctx.admin, { waId: null, userId, db: y })];
      await Promise.all([p.say('hi'), r.say('hello')]);
      const { bsuid_hash } = await latest(ctx);
      assert.equal((await q(ctx, 'select 1 from public.whatsapp_identities where bsuid_hash = $1', [bsuid_hash])).length, 1);
      await x.end();
      await y.end();
      const user = await newBuyer(ctx.admin);
      for (const call of ["public.whatsapp_sender_key('x')", "public.wa_identity_join(gen_random_uuid(), gen_random_uuid())", "public.wa_identity_take_number('a', 'b')",
        "public.whatsapp_identity_ensure('+999000000000001', null, null, now(), 'v', 'h', 's')", "public.whatsapp_record_refused('reply_mode_off', null, 'h')"]) {
        for (const who of [{ role: 'anon' }, signedIn(user)]) await assert.rejects(ctx.as(who, (c) => c.query(`select ${call}`)), /permission denied/, call);
      }
      const read = await ctx.as(signedIn(user), (c) => c.query('select bsuid_sealed from public.whatsapp_identities'));
      assert.equal(read.rowCount, 0);
    },
  },
];
