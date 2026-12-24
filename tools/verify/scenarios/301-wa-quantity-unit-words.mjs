import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

export const title = 'Unit words: database phrases match the catalog seed, the request summary uses them, admin edits are checked and audited';

const url = (path) => new URL(`../../../${path}`, import.meta.url);
const phrase = async (admin, ...args) =>
  (await admin.query('select public.catalog_quantity_phrase($1, $2, $3, $4) as p', args)).rows[0].p;

export const tests = [
  {
    name: '1. the database defaults are the seeded values',
    async run({ admin }) {
      const seeds = readdirSync(url('packages/catalog/src/seeds')).filter((f) => f.endsWith('.json'))
        .map((f) => JSON.parse(readFileSync(url(`packages/catalog/src/seeds/${f}`), 'utf8')));
      const expected = seeds.flatMap((c) => [['', c], ...c.services.map((s) => [s.slug, s])]
        .map(([slug, x]) => [c.category_slug, slug, x.quantity_mode ?? null, x.unit_singular ?? null, x.unit_plural ?? null].join('|')));
      const rows = (await admin.query('select * from public.catalog_unit_words')).rows
        .map((r) => [r.category_slug, r.service_slug, r.quantity_mode, r.unit_singular, r.unit_plural].map((v) => v ?? '').join('|'));
      assert.deepEqual(rows.sort(), expected.sort());
    },
  },
  {
    name: '2. phrases: unit word, one, not counted, unknown service',
    async run({ admin }) {
      assert.equal(await phrase(admin, 'home-care', 'ac-servicing', 'AC servicing', 3), '3 units of AC servicing');
      assert.equal(await phrase(admin, 'home-care', 'ac-servicing', 'AC servicing', 1), '1 unit of AC servicing');
      assert.equal(await phrase(admin, 'home-care', 'plumbing', 'Plumbing', 1), 'Plumbing');
      assert.equal(await phrase(admin, 'nowhere', 'nothing', 'Thing', 2), 'Thing × 2');
    },
  },
  {
    name: '3. the summary written for an app request uses the unit word',
    async run({ admin }) {
      const need = { structured: { items: [{ serviceSlug: 'ac-servicing', serviceName: 'AC servicing', quantity: 3 }] } };
      const r = await admin.query("select public.request_build_summary('home-care', 'lagos:lekki', null, $1::jsonb) as s", [JSON.stringify(need)]);
      assert.match(r.rows[0].s, /\n3 units of AC servicing\n/);
      assert.ok(!/×/.test(r.rows[0].s), r.rows[0].s);
    },
  },
  {
    name: '4. an admin edit of unit words is checked and audited; other callers are refused',
    async run({ admin, as }) {
      const doc = {
        category_slug: 'p301-units', category_name: 'P301', types: [{ slug: 't', name: 'T' }],
        services: [{ slug: 's', name: 'S', quantity_mode: 'count', unit_singular: 'seat', unit_plural: 'seats', suggested_min: 1, suggested_max: 5 }],
      };
      const bad = { ...doc, services: [{ ...doc.services[0], suggested_min: 9 }] };
      const id = (await admin.query("insert into auth.users (id, email) values (gen_random_uuid(), 'p301@example.test') returning id")).rows[0].id;
      await admin.query('insert into public.profiles (id) values ($1) on conflict do nothing', [id]);
      await admin.query("insert into public.user_roles (user_id, role) values ($1, 'admin_super') on conflict do nothing", [id]);
      const save = (d) => as({ role: 'authenticated', sub: id }, (c) => c.query('select public.admin_catalog_save_draft($1::jsonb)', [JSON.stringify(d)]));
      await assert.rejects(() => save(bad), /invalid_quantity_settings/);
      await save(doc);
      const audit = (await admin.query("select count(*)::int as n from public.audit_log where actor = $1 and action = 'catalog_draft_saved'", [id])).rows[0].n;
      assert.equal(audit, 1);
      const priv = (await admin.query("select has_function_privilege('anon', 'public.catalog_quantity_phrase(text, text, text, integer)', 'execute') as a, has_function_privilege('authenticated', 'public.catalog_quantity_phrase(text, text, text, integer)', 'execute') as u")).rows[0];
      assert.deepEqual(priv, { a: false, u: false });
      await admin.query("delete from public.catalog_drafts where category_slug = 'p301-units'");
    },
  },
  {
    name: '5. migration 241 rolls back and applies again',
    async run({ admin }) {
      const read = (dir, file) => readFileSync(url(`supabase/${dir}/${file}`), 'utf8');
      const has = async () => (await admin.query("select to_regclass('public.catalog_unit_words') is not null as h")).rows[0].h;
      await admin.query(read('rollbacks', '20261211000241_quantity_unit_words.down.sql'));
      assert.equal(await has(), false);
      await admin.query(read('migrations', '20261211000241_quantity_unit_words.sql'));
      assert.equal(await has(), true);
    },
  },
];
