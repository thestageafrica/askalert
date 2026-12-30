/** Scenario 599: Google Places with a fake Google. Only the place id is ever stored (migration 512, functions/_shared/places.ts). */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createVendor, setLocked } from '../helpers.mjs';
import { newBuyer } from '../p13x-fixtures.mjs';
import { row, rpc, staff } from '../p44-fixtures.mjs';
import { handlePlaces } from '../../../supabase/functions/_shared/places.ts';

export const title = 'Google Places: switches and caps stop it, a session ends with the id alone, and nothing else from Google is stored';
const RUN = randomUUID().slice(0, 8);
const PLACE = `ChIJ_fakePlace_${RUN}_1`;
const SESSION = '3b241101-e2bb-4255-8caf-4136c566a962';
const KEY = 'fake-key-for-the-test';
// Words that exist nowhere else, so finding one in the database proves it came from Google.
const G = { name: 'Zyxgoogle Cooling Works', address: 'Zyxgoogle Close 77', phone: '0809 555 0177', provider: 'Zyxprovider' };

const on = (ctx, key, enabled = true) => ctx.admin.query('update public.feature_switches set enabled = $2 where key = $1', [key, enabled]);
const set = (ctx, key, value) => ctx.admin.query('update public.price_settings set value_minor = $2 where key = $1', [key, value]);
const used = async (ctx, sku) => (await row(ctx, 'select coalesce(sum(requests), 0)::int as n from public.places_usage where sku = $1', [sku])).n;

function google(asked, over = {}) {
  return async (url, init) => {
    asked.push({ url, mask: init.headers['X-Goog-FieldMask'], key: init.headers['X-Goog-Api-Key'], body: init.body ? JSON.parse(init.body) : null });
    const answer = url.includes(':autocomplete') ? { suggestions: [{ placePrediction: { placeId: PLACE, structuredFormat: { mainText: { text: G.name }, secondaryText: { text: G.address } } } }] }
      : url.includes(':searchText') ? { places: [{ id: PLACE, displayName: { text: G.name }, formattedAddress: G.address, attributions: [{ provider: G.provider }] }] }
        : { id: PLACE, nationalPhoneNumber: G.phone, ...over };
    return new Response(JSON.stringify(answer), { status: 200 });
  };
}
const ask = (ctx, who, body, asked, over) => handlePlaces(body, {
  userId: who.userId, key: KEY, fetch: google(asked, over),
  service: async (fn, args) => run(ctx.admin, fn, args),
  asCaller: async (fn, args) => ctx.as({ role: 'authenticated', sub: who.userId }, (c) => run(c, fn, args)),
});
async function run(client, fn, args) {
  const keys = Object.keys(args);
  try {
    const { rows } = await client.query(`select to_jsonb(public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})) as r`, Object.values(args));
    return { data: rows[0]?.r ?? null, error: null };
  } catch (error) {
    return { data: null, error: { message: error.message } };
  }
}
/** Every text and json column of every table in public. */
async function findInDatabase(ctx, word) {
  const { rows } = await ctx.admin.query(`select table_name as t, string_agg(format('%I::text', column_name), ' || '' '' || ') as cols from (
      select c.table_name, c.column_name from information_schema.columns c join information_schema.tables x using (table_schema, table_name)
       where c.table_schema = 'public' and x.table_type = 'BASE TABLE' and c.data_type in ('text', 'jsonb', 'json', 'character varying', 'ARRAY')) q group by 1`);
  const parts = rows.map((r) => `select '${r.t}' as t where exists (select 1 from public."${r.t}" where concat_ws(' ', ${r.cols.replaceAll(" || ' ' || ", ', ')}) ilike '%' || $1 || '%')`);
  return (await ctx.admin.query(parts.join(' union all '), [word])).rows.map((r) => r.t);
}

export const tests = [
  {
    name: 'Off, or at a cap of 0, nothing is asked of Google. At the cap it stops, and staff hear at 80%',
    async run(ctx) {
      // Its own starting point, whatever ran before on this database.
      await ctx.admin.query('delete from public.places_usage');
      await ctx.admin.query("delete from public.admin_notifications where dedupe_key like 'places80:%'");
      await ctx.admin.query("update public.price_settings set value_minor = 0 where key in ('places_autocomplete_cap', 'places_check_cap', 'places_search_cap', 'places_contact_cap')");
      await ctx.admin.query("update public.feature_switches set enabled = false where key like 'places%'");
      const vendor = { userId: await newBuyer(ctx.admin) };
      const asked = [];
      const type = { action: 'suggest', text: 'cooling', session: SESSION };
      assert.equal((await ask(ctx, vendor, type, asked)).body.code, 'off');
      await on(ctx, 'places_autocomplete_enabled');
      assert.equal((await ask(ctx, vendor, type, asked)).body.code, 'cap');
      assert.equal(asked.length, 0);
      await set(ctx, 'places_autocomplete_cap', 5);
      await set(ctx, 'places_autocomplete_cost', 450000);
      for (let i = 0; i < 5; i += 1) assert.equal((await ask(ctx, vendor, type, asked)).body.ok, true);
      assert.equal((await ask(ctx, vendor, type, asked)).body.code, 'cap');
      assert.equal(asked.length, 5);
      assert.equal(await used(ctx, 'autocomplete'), 5);
      assert.equal((await row(ctx, "select count(*)::int as n from public.admin_notifications where dedupe_key like 'places80:autocomplete:%'")).n, 1);
      const seen = await rpc(ctx, await staff(ctx, 'admin_support'), 'select public.admin_places_usage() as r');
      const sku = seen.skus.find((s) => s.sku === 'autocomplete');
      assert.deepEqual([sku.used, sku.cap, sku.est_cost_minor], [5, 5, 2250]);
      await set(ctx, 'places_autocomplete_cap', 100);
      await set(ctx, 'places_person_day_cap', 5);
      assert.equal((await ask(ctx, vendor, type, asked)).body.code, 'person_cap');
      await set(ctx, 'places_person_day_cap', 60);
    },
  },
  {
    name: 'A session ends with a request for the id alone, in the same session, and the id is all that is kept',
    async run(ctx) {
      const vendor = { userId: await newBuyer(ctx.admin) };
      const asked = [];
      await ask(ctx, vendor, { action: 'suggest', text: 'cooling', session: SESSION }, asked);
      assert.deepEqual(asked[0].body.includedRegionCodes, ['ng']);
      assert.equal(asked[0].body.sessionToken, SESSION);
      const done = await ask(ctx, vendor, { action: 'pick', place: PLACE, session: SESSION }, asked);
      assert.equal(asked[1].mask, 'id');
      assert.ok(asked[1].url.endsWith(`places/${PLACE}?sessionToken=${SESSION}`));
      assert.deepEqual(done.body, { ok: true });
      assert.equal((await row(ctx, 'select place_id from public.vendor_places where user_id = $1', [vendor.userId])).place_id, PLACE);
      assert.equal(await used(ctx, 'id_only'), 1);
    },
  },
  {
    name: 'Staff only: the check says matches or not and never the number; the search has names and addresses, and the phone is its own request with its own cap',
    async run(ctx) {
      const ops = await staff(ctx, 'admin_operations');
      const v = await createVendor(ctx.admin, ctx.as, { status: 'pending_review' });
      await setLocked(ctx.admin, "update public.profiles set phone_e164 = '+2348095550177' where id = $1", [v.userId]);
      const asked = [];
      const check = { action: 'check', vendor: v.profileId };
      for (const who of [v, await staff(ctx, 'admin_support'), await staff(ctx, 'admin_finance')]) {
        for (const body of [check, { action: 'search', text: 'cooling lekki' }, { action: 'contact', place: PLACE }]) assert.equal((await ask(ctx, who, body, asked)).status, 403);
      }
      assert.equal((await ask(ctx, ops, check, asked)).body.code, 'no_listing');
      await ctx.admin.query('select public.places_vendor_pick($1, $2)', [v.userId, PLACE]);
      assert.equal((await ask(ctx, ops, check, asked)).body.code, 'off');
      for (const key of ['places_check_enabled', 'places_research_enabled']) await on(ctx, key);
      for (const key of ['places_check_cap', 'places_search_cap']) await set(ctx, key, 10);
      const good = await ask(ctx, ops, check, asked);
      assert.equal(good.body.result, 'matches');
      assert.ok(!JSON.stringify(good).includes('555'));
      assert.equal((await ask(ctx, ops, check, asked, { nationalPhoneNumber: '0701 111 2222' })).body.result, 'does_not_match');
      assert.equal((await ask(ctx, ops, check, asked, { nationalPhoneNumber: undefined })).body.result, 'not_found');
      const found = await ask(ctx, ops, { action: 'search', text: 'cooling lekki' }, asked);
      assert.equal(found.body.places[0].name, G.name);
      assert.ok(!/phone|website/i.test(asked.at(-1).mask));
      const n = asked.length;
      assert.equal((await ask(ctx, ops, { action: 'contact', place: PLACE }, asked)).body.code, 'cap', 'its own cap is still 0');
      assert.equal(asked.length, n);
      await set(ctx, 'places_contact_cap', 10);
      assert.equal((await ask(ctx, ops, { action: 'contact', place: PLACE }, asked)).body.phone, G.phone);
      await assert.rejects(rpc(ctx, ops, "select public.places_reserve('search', $1) as r", [ops.userId]), /permission denied/);
    },
  },
  {
    name: 'After all of it, no word from Google is anywhere in the database. Only the place id is',
    async run(ctx) {
      const ops = await staff(ctx, 'admin_operations');
      const place = `ChIJ_fakePlace_${RUN}_2`;
      await assert.rejects(rpc(ctx, await staff(ctx, 'admin_support'), "select public.admin_save_found_place($1, 'x', 'not_called') as r", [place]), /permission_denied/);
      await assert.rejects(rpc(ctx, ops, 'select public.admin_save_found_place($1, $2, $3) as r', [place, `Call ${G.phone}`, 'interested']), /notes_have_contact/);
      const { id } = await rpc(ctx, ops, "select public.admin_save_found_place($1, 'Has two teams', 'interested') as r", [place]);
      const p = await rpc(ctx, ops, 'select public.admin_get_prospect($1) as r', [id]);
      assert.deepEqual([p.google_place_id, p.place_outcome, p.source, p.contact], [place, 'interested', 'google_places', null]);
      for (const word of ['Zyxgoogle', 'Zyxprovider', G.phone]) assert.deepEqual(await findInDatabase(ctx, word), [], word);
      const where = await findInDatabase(ctx, RUN);
      assert.deepEqual(where.sort(), ['prospects', 'vendor_places']);
      for (const key of ['places_autocomplete_enabled', 'places_check_enabled', 'places_research_enabled']) await on(ctx, key, false);
    },
  },
  {
    name: 'The key and Google’s address are only in the server function',
    async run() {
      const root = new URL('../../../', import.meta.url);
      const hits = [];
      const walk = (dir) => {
        for (const name of readdirSync(new URL(dir, root))) {
          const path = `${dir}${name}`;
          if (['node_modules', '.next', 'out', 'dist', '.turbo', '.wrangler', 'test-results'].includes(name)) continue;
          if (statSync(new URL(path, root)).isDirectory()) walk(`${path}/`);
          else if (/\.(tsx?|mjs|js|json)$/.test(name) && /GOOGLE_PLACES_KEY|places\.googleapis\.com|X-Goog-Api-Key/.test(readFileSync(new URL(path, root), 'utf8'))) hits.push(path);
        }
      };
      for (const dir of ['apps/', 'packages/', 'supabase/functions/']) walk(dir);
      assert.deepEqual(hits.sort(), ['supabase/functions/_shared/places.ts', 'supabase/functions/places/index.ts']);
      assert.ok(!/console\./.test(readFileSync(new URL('supabase/functions/_shared/places.ts', root), 'utf8')));
    },
  },
];
