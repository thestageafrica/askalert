/**
 * Scenario 205: vendor copies of the WhatsApp templates whose button opens the buyer area (migration 155).
 * Flag off (the default): a vendor gets the original template, as today. Flag on: the vendor copy, with the booking id as the button value.
 * The flag is super-admin only and audited. The copies are drafts with no amount, budget or rate. All values are made up.
 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { FEE, addQuote, choose, makeWorld } from '../p13x-fixtures.mjs';
import { createAdmin, createVendor, run as runAs } from '../helpers.mjs';

export const title = 'Vendor WhatsApp template copies: flag off keeps the original, flag on sends the copy with the booking id; super admin only, audited';

const repo = join(import.meta.dirname, '..', '..', '..');
const BUYER_MODE_NAME = 'Qwerty Fakebuyerprofile';
const loadModule = async (file) => {
  globalThis.Deno = { env: { get: (k) => process.env[k] } };
  return import(pathToFileURL(join(repo, 'supabase/functions/process-jobs', file)).href);
};

/** The part of supabase-js the two drains use. */
function client(admin, as) {
  return {
    async rpc(fn, args = {}) {
      const keys = Object.keys(args);
      const values = keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]));
      try {
        const res = await as({ role: 'service_role' }, (c) => c.query(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, values));
        let data = res.rows[0].r;
        // Quiet hours must not make the test depend on the hour it runs.
        if (fn === 'global_switches_get' && data) data = { ...data, quiet_hours_whatsapp: false };
        return { data, error: null };
      } catch (e) {
        return { data: null, error: { message: e.message } };
      }
    },
    from(table) {
      assert.equal(table, 'whatsapp_outbox');
      return {
        async upsert(row) {
          try {
            await admin.query(
              `insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status) values ($1, $2, $3::jsonb, $4)
               on conflict (idempotency_key) do nothing`,
              [row.identity_id, row.idempotency_key, JSON.stringify(row.payload), row.status]);
            return { error: null };
          } catch (e) {
            return { error: { message: e.message } };
          }
        },
      };
    },
  };
}

async function link(admin, userId) {
  const id = randomUUID();
  await admin.query(
    `insert into public.whatsapp_identities (id, phone_e164, phone_hash, user_id, opted_in_at, last_inbound_at)
     values ($1, $2, $3, $4, now(), now())`,
    [id, `+2348${Math.floor(10000000 + Math.random() * 89999999)}`, `p200-${id}`, userId]);
  return id;
}

async function bookingWorld(ctx, businessName) {
  const w = await makeWorld(ctx);
  const q = await addQuote(ctx, w, { type: 'inspection', amount: FEE });
  const chosen = await choose(ctx, w, q);
  await ctx.admin.query('update public.profiles set display_name = $2 where id = $1', [w.buyer, BUYER_MODE_NAME]);
  // The same account's buyer-mode profile name, next to its vendor business name.
  await ctx.admin.query('update public.profiles set display_name = $2 where id = $1', [q.vendor.userId, BUYER_MODE_NAME]);
  await ctx.admin.query('update public.vendor_profiles set business_name = $2 where user_id = $1', [q.vendor.userId, businessName]);
  const buyerIdentity = await link(ctx.admin, w.buyer);
  const vendorIdentity = await link(ctx.admin, q.vendor.userId);
  await ctx.admin.query("update public.booking_wa_queue set status = 'done'");
  return { w, vendor: q.vendor, bookingId: chosen.bookingId, buyerIdentity, vendorIdentity };
}

async function sendBooking(ctx, x, eventKey) {
  process.env.BOOKING_BUTTON_SECRET = 'verify-secret-not-real';
  const { drainBookingWhatsApp } = await loadModule('booking-deliveries.ts');
  await ctx.admin.query("update public.booking_wa_queue set status = 'done'");
  await ctx.admin.query(`select public.booking_write_event($1, $2, 'system', null, '{}'::jsonb, $3)`, [x.bookingId, eventKey, `p200:${eventKey}:${randomUUID()}`]);
  const logs = [];
  await drainBookingWhatsApp(client(ctx.admin, ctx.as), (f) => logs.push(f), 'https://example.test');
  assert.deepEqual(logs, [], 'no log lines');
  const rows = (await ctx.admin.query(
    'select identity_id, payload from public.whatsapp_outbox where identity_id = any($1::uuid[]) and idempotency_key like $2 order by created_at desc',
    [[x.buyerIdentity, x.vendorIdentity], 'booking:%'])).rows;
  return { vendor: rows.find((r) => r.identity_id === x.vendorIdentity)?.payload, buyer: rows.find((r) => r.identity_id === x.buyerIdentity)?.payload };
}


const flagOn = (as, who, name, on) => runAs(as, who, 'select public.set_wa_vendor_template_approved($1, $2)', [name, on]);
const COPY = 'askalert_inspection_reminder_vendor';

export const tests = [
  {
    name: 'flag off (the default): the vendor gets the original template and no button value; the buyer is unchanged',
    async run(ctx) {
      const x = await bookingWorld(ctx, 'Fakecool Services');
      const sent = await sendBooking(ctx, x, 'visit_rescheduled');
      assert.equal(sent.vendor.templateName, 'askalert_inspection_reminder');
      assert.equal(sent.vendor.templateButtonValue, undefined);
      assert.equal(sent.buyer.templateName, 'askalert_inspection_reminder');
    },
  },
  {
    name: 'flag on: the vendor gets the vendor copy with the booking id as the button value; the buyer still gets the original',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      // Since migration 160 a copy is used only when its Meta status is approved too.
      await ctx.admin.query("update public.whatsapp_templates set status = 'approved' where name = $1", [COPY]);
      await flagOn(ctx.as, sup, COPY, true);
      try {
        const x = await bookingWorld(ctx, 'Fakecool Services');
        const sent = await sendBooking(ctx, x, 'visit_rescheduled');
        assert.equal(sent.vendor.templateName, COPY);
        assert.equal(sent.vendor.notificationEvent, 'inspection_reminder_vendor');
        assert.equal(sent.vendor.templateButtonValue, x.bookingId);
        assert.equal(sent.buyer.templateName, 'askalert_inspection_reminder');
        assert.equal(sent.buyer.templateButtonValue, undefined);
        // Another vendor template whose copy is still off keeps the original.
        const choice = await sendBooking(ctx, x, 'skip_inspection_agreed');
        assert.equal(choice.vendor.templateName, 'askalert_inspection_choice');
        // The worker builds the button from the registry row: URL variable {{1}}, value the booking id.
        const { buildTemplateComponents } = await loadModule('template-build.ts');
        const row = (await ctx.admin.query('select name, language_code, variable_names, buttons from public.whatsapp_templates where name = $1', [COPY])).rows[0];
        const built = buildTemplateComponents({ name: row.name, languageCode: row.language_code, variableNames: row.variable_names, status: 'approved' },
          sent.vendor.templateValues, { buttons: row.buttons, value: sent.vendor.templateButtonValue });
        assert.equal(built.ok, true);
        const button = built.components.find((c) => c.type === 'button');
        assert.deepEqual(button, { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: x.bookingId }] });
        assert.equal(buildTemplateComponents({ name: row.name, languageCode: 'en', variableNames: row.variable_names, status: 'approved' },
          sent.vendor.templateValues, { buttons: row.buttons, value: 'x/../../app' }).ok, false, 'a value that is not an id is refused');
      } finally {
        await flagOn(ctx.as, sup, COPY, false);
        await ctx.admin.query("update public.whatsapp_templates set status = 'draft' where name = $1", [COPY]);
      }
    },
  },
  {
    name: 'the flag: super admin only, unknown names refused, one audit row per change, default off, readable by the service role only',
    async run(ctx) {
      const sup = await createAdmin(ctx.admin, 'admin_super');
      const ops = await createAdmin(ctx.admin, 'admin_operations');
      const before = (await ctx.admin.query("select count(*)::int n from public.global_switch_audit where key = $1", ['wa_vendor_template_' + COPY])).rows[0].n;
      await assert.rejects(flagOn(ctx.as, ops, COPY, true), /not_authorised/);
      await assert.rejects(flagOn(ctx.as, sup, 'askalert_inspection_reminder', true), /unknown_template/);
      await flagOn(ctx.as, sup, COPY, true);
      await flagOn(ctx.as, sup, COPY, true);
      await flagOn(ctx.as, sup, COPY, false);
      const after = (await ctx.admin.query("select count(*)::int n from public.global_switch_audit where key = $1", ['wa_vendor_template_' + COPY])).rows[0].n;
      assert.equal(after - before, 2, 'one row per real change');
      const flags = (await ctx.as({ role: 'service_role' }, (c) => c.query('select public.wa_vendor_template_flags() as f'))).rows[0].f;
      assert.equal(flags[COPY], false);
      assert.equal(Object.keys(flags).length, 4);
      await assert.rejects(runAs(ctx.as, sup, 'select public.wa_vendor_template_flags()'), /not_authorised|permission denied/);
    },
  },
  {
    name: 'the four vendor copies are drafts, take the same variables as their bodies use, have a vendor button, and carry no amount, budget, rate or banned wording',
    async run({ admin }) {
      const rows = (await admin.query("select name, status, audience, body, variable_names, buttons from public.whatsapp_templates where name like '%\\_vendor' and name in ('askalert_inspection_reminder_vendor','askalert_inspection_choice_vendor','askalert_job_price_ready_vendor','askalert_plug_reward_earned_vendor')")).rows;
      assert.equal(rows.length, 4);
      for (const r of rows) {
        assert.equal(r.status, 'draft', r.name);
        assert.equal(r.audience, 'vendor');
        assert.deepEqual([...new Set([...r.body.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]))].sort(), [...r.variable_names].sort(), r.name);
        assert.doesNotMatch(r.body, /₦|\bNGN\b|\d|budget|ceiling|commission|\brate\b|\bfee\b|escrow|\bheld?\b|\bhold\b|protected|Paystack|stages?|staged/i, r.name);
        for (const b of r.buttons) assert.match(b.url, /^https:\/\/www\.askalert\.com\/vendor\//, r.name);
      }
      assert.ok(rows.filter((r) => r.buttons[0].url.endsWith('?id={{1}}')).length >= 3);
    },
  },
];
