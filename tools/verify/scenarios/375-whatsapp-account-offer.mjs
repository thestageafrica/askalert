import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createVendor } from '../helpers.mjs';
import { clearTestCatalog, newBuyer } from '../p13x-fixtures.mjs';
import { answerCapture, waPhone } from '../wa-client.mjs';

const sql = (dir, ext) => readFileSync(new URL(`../../../supabase/${dir}/20261211000314_whatsapp_account_offer${ext}`, import.meta.url), 'utf8');

export const title = 'A new WhatsApp number is offered an account; after linking, the saved request reaches vendors';

export async function setup({ admin: db }) {
  // Other scenarios leave a catalogue of made-up services published; this one asks for a real one.
  await clearTestCatalog(db);
  return {};
}

const one = async (ctx, q, values) => (await ctx.admin.query(q, values)).rows[0];
const count = async (ctx, q, values) => Number((await one(ctx, q, values)).n);
const tokenIn = (text) => /auth\/claim\/\?token=([0-9a-f]+)/.exec(text)?.[1];
const remind = async (ctx, at) => (await ctx.as({ role: 'service_role' }, (c) => c.query('select public.whatsapp_run_account_reminders($1) n', [at]))).rows[0].n;
/** Ten in the morning in Lagos, so many days from today. */
const morning = (days) => new Date(`${new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10)}T09:00:00Z`);

export const tests = [
  {
    name: 'end to end: hi, Create my account, a request held, linked, sent to vendors, and a quote tells the buyer',
    async run(ctx) {
      await ctx.admin.query(`insert into public.app_settings (key, value) values ('requests.leads_live', '{"enabled": true}')
        on conflict (key) do update set value = excluded.value`);
      const vendor = await createVendor(ctx.admin, ctx.as, { status: 'approved', services: { 'home-care': ['ac-repair'] } });
      const phone = await waPhone(ctx.admin);

      const welcome = await phone.say('hi');
      const choices = (await phone.choices()).map((c) => c.title);
      assert.deepEqual(choices, ['Make a request', 'Create my account', 'I am a vendor', 'Talk to a person'], welcome.text);
      assert.doesNotMatch(welcome.text, /escrow|\bhold\b|\bheld\b|budget ceiling/i);

      const saved = await answerCapture(phone, await phone.say('I need AC repair in Lekki'));
      assert.match(saved.text, /is saved .*will go to vendors once your account is linked/);
      const identity = await phone.identity();
      const request = await one(ctx, 'select * from public.requests where whatsapp_identity_id = $1', [identity.id]);
      assert.equal(request.status, 'waiting_for_account');
      for (const table of ['missions', 'vendor_leads', 'request_matches']) {
        assert.equal(await count(ctx, `select count(*) n from public.${table} where request_id = $1`, [request.id]), 0, table);
      }

      const user = await newBuyer(ctx.admin);
      await ctx.as({ role: 'authenticated', sub: user }, (c) => c.query('select public.redeem_whatsapp_claim_token($1)', [tokenIn(saved.text)]));
      const live = await one(ctx, 'select * from public.requests where id = $1', [request.id]);
      assert.equal(live.status, 'active');
      assert.equal(live.request_ref, request.request_ref);
      await ctx.as({ role: 'service_role' }, (c) => c.query('select public.request_run_timers(50)'));
      assert.ok(await count(ctx, 'select count(*) n from public.vendor_leads where request_id = $1 and vendor_profile_id = $2', [request.id, vendor.profileId]) >= 1,
        'the vendor has the request');

      const lead = await one(ctx, 'select * from public.vendor_leads where request_id = $1 and vendor_profile_id = $2', [request.id, vendor.profileId]);
      await ctx.as({ role: 'service_role' }, (c) => c.query(
        "select public.vendor_send_quote_internal($1, 'custom', 2500000, '{}'::jsonb, '', null, 48, 'system', null)", [lead.id]));
      const told = (await ctx.admin.query("select channel from public.buyer_update_deliveries where request_id = $1 and milestone = 'vendor_offer'", [request.id])).rows.map((r) => r.channel);
      assert.ok(told.includes('in_app'), 'the buyer is told about the quote');
      assert.equal((await one(ctx, "select count(*)::int n from public.notifications where user_id = $1 and data->>'milestone' = 'vendor_offer'", [user])).n, 1);
      await phone.close();
    },
  },
  {
    name: 'LINK, account and MENU each send a new link that lasts 7 days; a linked number is told it is linked',
    async run(ctx) {
      const phone = await waPhone(ctx.admin);
      await phone.say('hi');
      const tokens = new Set();
      for (const word of ['LINK', 'account', 'menu']) {
        const reply = await phone.say(word);
        assert.ok(tokenIn(reply.text), `${word}: ${reply.text}`);
        tokens.add(tokenIn(reply.text));
      }
      assert.equal(tokens.size, 3);
      const identity = await phone.identity();
      const life = await one(ctx, "select max(expires_at - now()) > interval '6 days 23 hours' as week from public.whatsapp_claim_tokens where whatsapp_identity_id = $1", [identity.id]);
      assert.equal(life.week, true);
      const user = await newBuyer(ctx.admin);
      await ctx.as({ role: 'authenticated', sub: user }, (c) => c.query('select public.redeem_whatsapp_claim_token($1)', [[...tokens][0]]));
      assert.match((await phone.say('LINK')).text, /already linked/);
      await phone.close();
    },
  },
  {
    name: 'one reminder after 24 hours, one after 72, none at night, then nothing',
    async run(ctx) {
      const phone = await waPhone(ctx.admin);
      await answerCapture(phone, await phone.say('I need AC repair in Lekki'));
      const identity = await phone.identity();
      const reminders = () => count(ctx, "select count(*) n from public.whatsapp_outbox where identity_id = $1 and idempotency_key like 'account-reminder:%'", [identity.id]);
      await remind(ctx, new Date());
      assert.equal(await reminders(), 0, 'not before 24 hours');
      const night = new Date(`${morning(2).toISOString().slice(0, 10)}T22:30:00Z`);
      await remind(ctx, night);
      assert.equal(await reminders(), 0, 'not at night');
      await remind(ctx, morning(2));
      await remind(ctx, morning(2));
      assert.equal(await reminders(), 1);
      await ctx.admin.query("update public.requests set waiting_expires_at = now() + interval '30 days' where whatsapp_identity_id = $1", [identity.id]);
      await remind(ctx, morning(4));
      await remind(ctx, morning(6));
      assert.equal(await reminders(), 2, 'then it stops');
      const last = await one(ctx, "select payload from public.whatsapp_outbox where identity_id = $1 and idempotency_key like 'account-reminder:%' limit 1", [identity.id]);
      assert.ok(tokenIn(last.payload.body));
      await assert.rejects(ctx.as({ role: 'authenticated' }, (c) => c.query('select public.whatsapp_run_account_reminders()')), /permission denied/);
      await phone.close();
    },
  },
  {
    name: 'migration 314 rolls back and applies again',
    async run(ctx) {
      const has = async () => (await one(ctx, "select count(*)::int n from pg_proc where proname = 'whatsapp_run_account_reminders'")).n;
      await ctx.admin.query(sql('rollbacks', '.down.sql'));
      assert.equal(await has(), 0);
      await ctx.admin.query(sql('migrations', '.sql'));
      assert.equal(await has(), 1);
    },
  },
];
