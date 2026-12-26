import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createAdmin, signedIn } from '../helpers.mjs';
import { newBuyer, clearTestCatalog } from '../p13x-fixtures.mjs';

export const title = 'Airport pickup on WhatsApp, with the deployed bundle: hidden while off, booked while on';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const load = (rel) => import(pathToFileURL(join(repo, rel)).href);

/** The switches as the job runner reads them: the public function, as service_role. */
async function sync(ctx, bundle) {
  await bundle.syncServiceSwitches({
    rpc: async () => ({ data: (await ctx.as({ role: 'service_role' }, (c) => c.query('select public.public_service_switches() as r'))).rows[0].r, error: null }),
  });
}

export async function setup({ admin }) {
  await clearTestCatalog(admin);
  return {};
}

export const tests = [
  {
    name: '1. off: the draft a buyer could still hold is refused by the server',
    async run(ctx) {
      const bundle = await load('supabase/functions/process-jobs/whatsapp-bundle.js');
      await sync(ctx, bundle);
      await assert.rejects(create(ctx, bundle), /service_not_available/);
    },
  },
  {
    name: '2. on: the WhatsApp request is stored as a scheduled service with date, time, pickup place and flight number',
    async run(ctx) {
      const boss = await createAdmin(ctx.admin, 'admin_super');
      for (const [category, service] of [['travel-tour', ''], ['auto-services', 'airport-transfer']]) {
        await ctx.as(signedIn(boss.userId), (c) => c.query("select public.admin_set_service_switch($1, $2, true, 'pilot test')", [category, service]));
      }
      const bundle = await load('supabase/functions/process-jobs/whatsapp-bundle.js');
      await sync(ctx, bundle);
      const id = await create(ctx, bundle);
      const row = (await ctx.admin.query('select booking_kind, need_payload from public.requests where id = $1', [id])).rows[0];
      assert.equal(row.booking_kind, 'scheduled_service');
      const s = row.need_payload.structured;
      assert.deepEqual([s.startDate, s.startTime, s.venueText, s.items[0].attributes.flight_number], ['2030-12-20', '15:30', 'Invented Terminal', 'AB123']);
    },
  },
];

async function create(ctx, bundle) {
  const row = bundle.buildCreateRequestRow({
    whatsappBuyerId: randomUUID(),
    whatsappIdentityId: randomUUID(),
    draft: {
      categorySlug: 'auto-services', typeSlug: 'sedan', items: [{ serviceSlug: 'airport-transfer', quantity: 2 }],
      startDate: '2030-12-20', stateSlug: 'lagos', locationSlug: 'lagos:lekki', budgetMaxMinor: null, involvement: 'match',
      startTime: '15:30', venueText: 'Invented Terminal', flightNumber: 'AB123',
    },
  });
  const wa = `23480${Math.floor(10000000 + Math.random() * 89999999)}`;
  const identity = (await ctx.admin.query(
    'insert into public.whatsapp_identities (phone_e164, phone_hash) values ($1, $2) returning id',
    [`+${wa}`, randomUUID()],
  )).rows[0].id;
  const buyer = await newBuyer(ctx.admin);
  const res = await ctx.as({ role: 'service_role' }, (c) => c.query(
    "select public.request_create('whatsapp', $4, null, $1, $2::jsonb, $3) as r",
    [identity, JSON.stringify(row.needPayload), randomUUID(), buyer],
  ));
  return res.rows[0].r.request_id;
}
