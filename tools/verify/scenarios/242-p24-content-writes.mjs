import assert from 'node:assert/strict';
import { asAnon, asUser, newUser, staffUser, sweep } from '../p24x-fixtures.mjs';

export const title = 'Lockdown: site pages, saved replies, budgets and catalogue writes';

const DENIED = /permission denied|row-level security/;
const changed = async (promise) => {
  try {
    return (await promise).rowCount;
  } catch (error) {
    assert.match(error.message, DENIED);
    return 0;
  }
};

export const tests = [
  ...sweep('content', 'content writes'),
  {
    name: 'anon and a signed-in non-admin can read public pages but not write them, saved replies, budgets or site files',
    async run({ admin, as }) {
      const user = await newUser(admin);
      await admin.query("insert into public.site_pages (slug, content) values ('contact', '{}'::jsonb) on conflict (slug) do nothing");
      for (const run of [(q, p) => asAnon(as, q, p), (q, p) => asUser(as, user, q, p)]) {
        assert.equal((await run("select 1 from public.site_pages where slug = 'contact'")).rowCount, 1);
        assert.equal(await changed(run("update public.site_pages set content = '{\"x\":1}'::jsonb where slug = 'contact'")), 0, 'page rewritten');
        assert.equal(await changed(run("delete from public.site_pages where slug = 'contact'")), 0, 'page deleted');
        assert.equal(await changed(run("insert into public.site_pages (slug, content) values ('p242', '{}'::jsonb)")), 0, 'page added');
        for (const table of ['saved_replies', 'message_budgets']) {
          await assert.rejects(run(`insert into public.${table} default values`), DENIED, `${table} insert`);
        }
        assert.equal(await changed(run("insert into storage.objects (bucket_id, name) values ('site-assets', 'p242.png')")), 0, 'site file added');
      }
    },
  },
  {
    name: 'an admin still saves a site page and uploads a site file',
    async run({ admin, as }) {
      const staff = await staffUser(admin);
      await asUser(as, staff, "insert into public.site_pages (slug, content) values ('terms', '{}'::jsonb) on conflict (slug) do update set content = '{\"ok\":1}'::jsonb");
      assert.equal((await asUser(as, staff, "insert into storage.objects (bucket_id, name) values ('site-assets', $1)", [`p242-${staff}.png`])).rowCount, 1);
    },
  },
];
