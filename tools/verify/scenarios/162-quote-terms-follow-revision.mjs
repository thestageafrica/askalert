import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createVendor } from '../helpers.mjs';
import { JOB, call, makeWorld, seedLead } from '../p13x-fixtures.mjs';

export const title = 'A revised quote replaces its terms: new terms, no terms, by WhatsApp and by web';

const repo = join(import.meta.dirname, '..', '..', '..');
const read = (dir, name) => readFileSync(join(repo, 'supabase', dir, name), 'utf8');

async function freshQuote(ctx, channel, breakdown) {
  const world = await makeWorld(ctx);
  const vendor = await createVendor(ctx.admin, ctx.as, { status: 'approved' });
  const leadId = await seedLead(ctx.admin, world.created, vendor.profileId);
  const sent = channel === 'whatsapp'
    ? (await ctx.admin.query("select public.vendor_send_quote_internal($1, 'custom', $2, $3::jsonb, '', null, 48, 'whatsapp', $4) as r", [leadId, JOB, JSON.stringify(breakdown), vendor.userId])).rows[0].r
    : (await call(ctx.as, vendor, "select public.vendor_send_quote($1, 'custom', $2, $3::jsonb, '', null, 48, 'app') as r", [leadId, JOB, JSON.stringify(breakdown)])).rows[0].r;
  return { vendor, id: sent.quote_id };
}
const terms = async (admin, id) => (await admin.query('select conditions, includes_materials, includes_transport, earliest_availability from public.quotes where id = $1', [id])).rows[0];
const revise = (ctx, vendor, id, breakdown, channel) =>
  call(ctx.as, vendor, 'select public.vendor_revise_quote($1, $2, $3::jsonb, \'\', $4) as r', [id, JOB + 100, JSON.stringify(breakdown), channel]);

const first = { lines: [{ name: 'Labour', amount_minor: JOB }], conditions: 'materials included, transport not', includesMaterials: true, includesTransport: false, earliestAvailability: 'tomorrow' };

export const tests = [
  {
    name: 'a quote first sent with terms stores them; revising with new terms replaces every one of them (web)',
    async run(ctx) {
      await ctx.admin.query(read('migrations', '20261211000104_quote_terms_follow_revision.sql'));
      const { vendor, id } = await freshQuote(ctx, 'app', first);
      assert.deepEqual(await terms(ctx.admin, id), { conditions: 'materials included, transport not', includes_materials: true, includes_transport: false, earliest_availability: 'tomorrow' });
      await revise(ctx, vendor, id, { lines: [{ name: 'Labour', amount_minor: JOB + 100 }], conditions: 'workmanship not, can start Monday', includesMaterials: false, includesTransport: true, earliestAvailability: 'Monday' }, 'app');
      assert.deepEqual(await terms(ctx.admin, id), { conditions: 'workmanship not, can start Monday', includes_materials: false, includes_transport: true, earliest_availability: 'Monday' });
    },
  },
  {
    name: 'a revision that carries no terms clears them, and a later one can set them again',
    async run(ctx) {
      const { vendor, id } = await freshQuote(ctx, 'app', first);
      await revise(ctx, vendor, id, { lines: [{ name: 'Labour', amount_minor: JOB + 100 }] }, 'app');
      assert.deepEqual(await terms(ctx.admin, id), { conditions: null, includes_materials: null, includes_transport: null, earliest_availability: null });
      await revise(ctx, vendor, id, { lines: [{ name: 'Labour', amount_minor: JOB + 100 }], conditions: 'back again' }, 'app');
      assert.equal((await terms(ctx.admin, id)).conditions, 'back again');
    },
  },
  {
    name: 'a revision from WhatsApp replaces the terms the same way',
    async run(ctx) {
      const { vendor, id } = await freshQuote(ctx, 'whatsapp', first);
      await revise(ctx, vendor, id, { conditions: 'materials included, transport not, workmanship not, can start tomorrow', includesMaterials: true, includesTransport: false, earliestAvailability: 'tomorrow' }, 'whatsapp');
      const t = await terms(ctx.admin, id);
      assert.equal(t.conditions, 'materials included, transport not, workmanship not, can start tomorrow');
      assert.equal(t.earliest_availability, 'tomorrow');
    },
  },
  {
    name: 'changing something other than the breakdown (a status change) leaves the terms alone, and an old quote with no terms stays without',
    async run(ctx) {
      const { id } = await freshQuote(ctx, 'app', first);
      await ctx.admin.query("update public.quotes set updated_at = now() where id = $1", [id]);
      assert.equal((await terms(ctx.admin, id)).conditions, 'materials included, transport not');
      const old = await freshQuote(ctx, 'app', { lines: [{ name: 'Labour', amount_minor: JOB }] });
      assert.deepEqual(await terms(ctx.admin, old.id), { conditions: null, includes_materials: null, includes_transport: null, earliest_availability: null });
    },
  },
  {
    name: 'the rollback removes the trigger and the function; applying again works',
    async run(ctx) {
      await ctx.admin.query(read('rollbacks', '20261211000104_quote_terms_follow_revision.down.sql'));
      assert.equal((await ctx.admin.query("select count(*)::int as n from pg_trigger where tgname = 'quotes_terms_follow_breakdown'")).rows[0].n, 0);
      await ctx.admin.query(read('migrations', '20261211000104_quote_terms_follow_revision.sql'));
      assert.equal((await ctx.admin.query("select count(*)::int as n from pg_trigger where tgname = 'quotes_terms_follow_breakdown'")).rows[0].n, 1);
    },
  },
  {
    name: 'cleanup',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p13x'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p13x-%'");
      await admin.query('delete from public.buyer_update_deliveries');
    },
  },
];
