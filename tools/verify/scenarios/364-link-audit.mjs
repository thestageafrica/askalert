/**
 * Scenario 364: links kept in the database use the one web origin, carry no personal data, and are served pages.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

export const title = 'Database links: payment return origin and WhatsApp template buttons';

const repo = join(import.meta.dirname, '..', '..', '..');
const ORIGIN = 'https://www.askalert.com';
const sql = (kind, end) =>
  readFileSync(new URL(`../../../supabase/${kind}/20261211000301_canonical_payment_redirect${end}`, import.meta.url), 'utf8');
const base = async (admin) =>
  (await admin.query("select redirect_base_url as u from public.payment_provider_settings where id = 'default'")).rows[0].u;

export const tests = [
  {
    name: 'payment pages return to the canonical origin, and the rollback restores what was there',
    async run({ admin }) {
      assert.equal(await base(admin), ORIGIN);
      await admin.query(sql('rollbacks', '.down.sql'));
      assert.notEqual(await base(admin), ORIGIN);
      await admin.query(sql('migrations', '.sql'));
      assert.equal(await base(admin), ORIGIN);
    },
  },
  {
    name: 'every WhatsApp template button opens a served page on the canonical origin with ids only',
    async run({ admin }) {
      const { normalizeWebPath } = await import(pathToFileURL(join(repo, 'supabase/functions/_shared/auth-email/web-links.ts')).href);
      const { rows } = await admin.query(
        `select t.name, b->>'url' as url from public.whatsapp_templates t
          cross join lateral jsonb_array_elements(coalesce(t.buttons, '[]'::jsonb)) b where b ? 'url'`,
      );
      assert.ok(rows.length > 10);
      const bad = rows.filter(({ url }) => {
        const link = new URL(url.replaceAll('{{1}}', 'x1'));
        const params = [...link.searchParams.keys()];
        return link.origin !== ORIGIN || params.some((p) => p !== 'id') || !normalizeWebPath(link.pathname + link.search);
      });
      assert.deepEqual(bad.map((r) => `${r.name} ${r.url}`), []);
    },
  },
];
