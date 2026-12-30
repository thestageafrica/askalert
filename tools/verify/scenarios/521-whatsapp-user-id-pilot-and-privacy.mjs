import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { clearTestCatalog } from '../p13x-fixtures.mjs';
import { createAdmin, signedIn } from '../helpers.mjs';
import { answerCapture, newNumber, supabaseClient, serviceConnection, waConfig, waPhone } from '../wa-client.mjs';

const sql = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000445_whatsapp_user_ids${ext}`, import.meta.url), 'utf8');
const load = (file) => import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '../../../supabase/functions/process-jobs', file)).href);

export const title = 'WhatsApp user IDs: the pilot list, STOP, the 90-day deletion, the send switch, masking and what staff see';

export async function setup({ admin: db }) {
  // Other scenarios leave a catalogue of made-up services published; this one asks for a real one.
  await clearTestCatalog(db);
  return {};
}

const newUserId = () => `NG.${BigInt(`0x${randomBytes(8).toString('hex')}`)}7`;
const q = async (ctx, text, values) => (await ctx.admin.query(text, values)).rows;
const one = async (ctx, text, values) => (await q(ctx, text, values))[0];
const service = (ctx, text, values) => ctx.as({ role: 'service_role' }, (c) => c.query(text, values));
const latest = (ctx) => one(ctx, 'select * from public.whatsapp_identities order by created_at desc limit 1');
const people = async (ctx) => (await one(ctx, 'select count(*)::int n from public.whatsapp_identities')).n;
const listed = async (entries) => (await load('whatsapp-bundle.js')).allowlistKeys(entries, waConfig().phoneHashSecret);

/** Sends what is queued, with a stand-in for Meta. Returns the bodies posted. */
async function drain(ctx, over = {}) {
  const { processWhatsAppOutboxBatch } = await load('whatsapp-outbound-bundle.js');
  const { createSupabaseOutboxStore } = await load('outbox-store.ts');
  const { openWhatsAppUserId } = await load('whatsapp-bundle.js');
  const { enabled } = await one(ctx, "select enabled from public.feature_switches where key = 'whatsapp_bsuid_send'");
  const db = await serviceConnection(ctx.admin);
  const logs = [];
  const store = createSupabaseOutboxStore(supabaseClient(db), (fields) => logs.push(fields), enabled ? (sealed) => openWhatsAppUserId(sealed, waConfig().phoneHashSecret) : undefined);
  const posted = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    posted.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ messages: [{ id: `wamid.${posted.length}` }] }), { status: 200 });
  };
  try {
    await processWhatsAppOutboxBatch(store, { liveEnabled: true, replyMode: 'live', allowlist: [], batchSize: 50, graph: { accessToken: 'test-token', phoneNumberId: 'PNID' }, ...over });
  } finally {
    globalThis.fetch = real;
    await db.end();
  }
  return { posted: posted.filter((p) => p.type), logs };
}

export const tests = [
  {
    name: 'the pilot list takes numbers and user IDs; anyone else leaves no row and gets no reply',
    async run(ctx) {
      const [waId, userId] = [newNumber(), newUserId()];
      const allowlist = await listed([`+${waId}`, userId]);
      assert.ok(!allowlist.join().includes(userId.slice(3)));
      const config = { replyMode: 'allowlist', allowlist };
      for (const who of [{ waId }, { waId: null, userId }, { waId: newNumber(), userId }]) {
        const p = await waPhone(ctx.admin, { ...who, config });
        assert.equal((await p.say('hi')).replies[0]?.status, 'queued', JSON.stringify(Object.keys(who)));
        await p.close();
      }
      const before = await people(ctx);
      for (const who of [{ waId: null, userId: newUserId() }, { waId: newNumber(), userId: newUserId() }, { waId: newNumber() }]) {
        const p = await waPhone(ctx.admin, { ...who, config });
        assert.equal((await p.say('hi')).replies.length, 0);
        await p.close();
      }
      assert.equal(await people(ctx), before);
      // An ID made only of digits after the dot is not mistaken for the number with those digits.
      const digits = await waPhone(ctx.admin, { waId: '2348012345678', config: { replyMode: 'allowlist', allowlist: await listed(['NG.2348012345678']) } });
      assert.equal((await digits.say('hi')).replies.length, 0);
      await digits.close();
      // A tester listed by number who takes a username is still that tester.
      const [n, u] = [newNumber(), newUserId()];
      const byNumber = { replyMode: 'allowlist', allowlist: await listed([`+${n}`]) };
      const both = await waPhone(ctx.admin, { waId: n, userId: u, config: byNumber });
      await both.say('hi');
      const hidden = await waPhone(ctx.admin, { waId: null, userId: u, config: byNumber });
      assert.equal((await hidden.say('MENU')).replies.length > 0, true);
      await both.close();
      await hidden.close();
    },
  },
  {
    name: 'STOP and START work for a username account, and STOP is kept through the 90-day deletion',
    async run(ctx) {
      const userId = newUserId();
      const p = await waPhone(ctx.admin, { waId: null, userId });
      await answerCapture(p, await p.say('I need AC repair in Lekki'));
      const row = await latest(ctx);
      await p.say('STOP');
      assert.ok((await latest(ctx)).opted_out_at);
      const purge = async (days) => (await service(ctx, 'select public.whatsapp_purge_unregistered(now() + make_interval(days => $1)) r', [days])).rows[0].r.deleted;
      await purge(89);
      assert.equal((await q(ctx, 'select 1 from public.whatsapp_identities where id = $1', [row.id])).length, 1);
      await purge(91);
      assert.equal((await q(ctx, 'select 1 from public.whatsapp_identities where id = $1', [row.id])).length, 0);
      assert.equal((await q(ctx, 'select 1 from public.whatsapp_optouts where phone_hash = $1', [row.bsuid_hash])).length, 1);
      await p.say('hi');
      assert.ok((await latest(ctx)).opted_out_at, 'still stopped when they come back');
      await p.say('START');
      assert.equal((await latest(ctx)).opted_out_at, null);
      assert.equal((await q(ctx, 'select 1 from public.whatsapp_optouts where phone_hash = $1', [row.bsuid_hash])).length, 0);
      // STOP while AskAlert is not answering is still honoured.
      const off = await waPhone(ctx.admin, { waId: null, userId, config: { replyMode: 'off' } });
      await off.say('STOP');
      assert.ok((await latest(ctx)).opted_out_at);
      await p.close();
      await off.close();
    },
  },
  {
    name: 'nothing goes to a user ID while the switch is off; on, it goes in the recipient field; the pilot modes still stop it',
    async run(ctx) {
      const userId = newUserId();
      const p = await waPhone(ctx.admin, { waId: null, userId });
      await q(ctx, 'delete from public.whatsapp_outbox');
      await p.say('hi');
      const { id } = await latest(ctx);
      const off = await drain(ctx);
      assert.deepEqual(off.posted, []);
      assert.deepEqual(await q(ctx, 'select status, error_code from public.whatsapp_outbox where identity_id = $1', [id]), [{ status: 'skipped', error_code: 'username_send_off' }]);
      const { userId: root } = await createAdmin(ctx.admin, 'admin_super');
      const { userId: ops } = await createAdmin(ctx.admin, 'admin_operations');
      await assert.rejects(ctx.as(signedIn(ops), (c) => c.query("select public.admin_set_feature_switch('whatsapp_bsuid_send', true, 'trying it')")), /super_admin_required/);
      await ctx.as(signedIn(root), (c) => c.query("select public.admin_set_feature_switch('whatsapp_bsuid_send', true, 'field confirmed')"));
      for (const [mode, status] of [['shadow', 'shadow'], ['off', 'skipped'], ['allowlist', 'skipped']]) {
        await p.say('MENU');
        assert.deepEqual((await drain(ctx, { replyMode: mode })).posted, [], mode);
        assert.equal((await one(ctx, 'select status from public.whatsapp_outbox where identity_id = $1 order by created_at desc limit 1', [id])).status, status);
      }
      await p.say('MENU');
      const on = await drain(ctx);
      assert.ok(on.posted.length > 0 && on.posted.every((m) => m.recipient === userId && m.to === undefined));
      assert.equal(on.posted[0].recipient, userId);
      assert.equal(on.posted[0].to, undefined);
      assert.ok(!JSON.stringify(on.logs).includes(userId.slice(3)));
      await ctx.as(signedIn(root), (c) => c.query("select public.admin_set_feature_switch('whatsapp_bsuid_send', false, 'back to off')"));
      // A number is still sent to as before.
      const number = await waPhone(ctx.admin);
      await number.say('hi');
      assert.equal((await drain(ctx)).posted[0].to, number.waId);
      await number.close();
      await p.close();
    },
  },
  {
    name: 'before payment a user ID, an @handle and a named username are contact details, in the database and in the job',
    async run(ctx) {
      const { decideSendGate } = await load('whatsapp-outbound-bundle.js');
      const gate = (body) => decideSendGate({ config: { liveEnabled: true, replyMode: 'live', allowlist: [] }, identity: { phoneE164: '+2348000000001', optedOutAt: null, blocked: false, unreachable: false, lastInboundAt: new Date().toISOString() }, body, planState: null, skipEntitlement: true }).body;
      for (const [text, secret] of [
        ['Find me: NG.13491208655302741918 now', '13491208655302741918'], ['message US.ENT.4f7a9b2c1d3e please', '4f7a9b2c1d3e'],
        ['I am @chidi.home there', 'chidi.home'], ['my WhatsApp username is chidi_home', 'chidi_home'], ['WhatsApp username: chidi.fix9', 'chidi.fix9'],
      ]) {
        const masked = (await one(ctx, 'select public.mask_contact_text($1) t', [text])).t;
        assert.ok(!masked.includes(secret), masked);
        assert.ok(!gate(text).includes(secret), gate(text));
      }
      for (const text of ['The A.C. unit is 1.5HP, I will come at 10.30', 'No. 12 Admiralty Way, LG.Refrigerator model', 'Do you have WhatsApp? A username is not needed']) {
        assert.equal((await one(ctx, 'select public.mask_contact_text($1) t', [text])).t, text);
        assert.equal(gate(text), text);
      }
    },
  },
  {
    name: 'staff see a neutral word, never the ID, its hash or a made-up number',
    async run(ctx) {
      const p = await waPhone(ctx.admin, { waId: null, userId: newUserId() });
      await answerCapture(p, await p.say('I need AC repair in Lekki'));
      const row = await latest(ctx);
      const { userId: admin } = await createAdmin(ctx.admin, 'admin_super');
      const last4 = (await one(ctx, 'select public.request_buyer_last4(r) l from public.requests r where whatsapp_identity_id = $1', [row.id])).l;
      assert.equal(last4, 'user');
      const desk = JSON.stringify((await ctx.as(signedIn(admin), (c) => c.query('select public.desk_poll() r'))).rows);
      for (const secret of [row.bsuid_hash, row.bsuid_sealed, row.phone_e164]) assert.ok(!desk.includes(secret));
      assert.equal((await one(ctx, "select public.wa_last4('+2348012345678') l")).l, '5678');
      await p.close();
    },
  },
  {
    name: 'migration 445 stops while username accounts exist, then rolls back and applies again',
    async run(ctx) {
      await assert.rejects(ctx.admin.query(sql('rollbacks', '.down.sql')), /username_accounts_exist/);
      await ctx.admin.query("update public.whatsapp_identities set phone_hash = 'gone:' || id::text where phone_hash is null");
      await ctx.admin.query("update public.verified_phones set released_at = now() where phone_e164 like '+999%'");
      // 507 changed a function of 445 and 481 has a trigger on its column. Both step aside, and go back as they were.
      const window = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000507_whatsapp_window${ext}`, import.meta.url), 'utf8');
      const trigger = await one(ctx, "select pg_get_triggerdef(oid) as def from pg_trigger where tgname = 'plug_remember_user_id' and tgrelid = 'public.whatsapp_identities'::regclass");
      await ctx.admin.query('drop trigger plug_remember_user_id on public.whatsapp_identities');
      await ctx.admin.query(window('rollbacks', '.down.sql'));
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      const old = await waPhone(ctx.admin);
      assert.equal((await one(ctx, "select count(*)::int n from information_schema.columns where table_name = 'whatsapp_identities' and column_name like 'bsuid%'")).n, 0);
      await ctx.admin.query(sql('migrations', '.sql'));
      await ctx.admin.query(window('migrations', '.sql'));
      await ctx.admin.query(trigger.def);
      await old.say('hi');
      assert.ok(await old.identity());
      await old.close();
    },
  },
];
