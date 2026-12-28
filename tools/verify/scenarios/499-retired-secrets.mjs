import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RETIRED_SECRETS, reportRetiredSecrets } from '../../../supabase/functions/process-jobs/retired-secrets.ts';
import { signedIn } from '../helpers.mjs';
import { staff } from '../p38-fixtures.mjs';

export const title = 'Retired secrets: the job runner reports names that are still set, never values; only a super admin sees them';

const source = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const client = (ctx, seen) => ({
  rpc: (fn, args) => {
    seen.push(args);
    return ctx.as({ role: 'service_role' }, (c) => c.query(`select public.${fn}($1) as r`, [args.p_names])).then((r) => ({ data: r.rows[0].r, error: null }));
  },
});
const list = (ctx, who) => ctx.as(signedIn(who.userId), (c) => c.query('select name from public.ops_retired_secrets order by name')).then((r) => r.rows.map((x) => x.name));

export const setup = async (ctx) => ({ ...ctx, boss: await staff(ctx, 'admin_super'), ops: await staff(ctx, 'admin_operations') });

export const tests = [
  {
    name: 'a secret that is still set shows up by name, and goes when it is removed',
    async run(ctx) {
      const env = { WHATSAPP_STT_DAILY_CAP: '37', WHATSAPP_MEDIA_PER_HOUR: ' ', WHATSAPP_MEDIA_DOWNLOAD: 'true' };
      const seen = [];
      assert.deepEqual(await reportRetiredSecrets(client(ctx, seen), (n) => env[n]), { ok: true, still_set: 1 });
      assert.deepEqual(seen, [{ p_names: ['WHATSAPP_STT_DAILY_CAP'] }], 'no value is sent');
      assert.deepEqual(await list(ctx, ctx.boss), ['WHATSAPP_STT_DAILY_CAP']);
      assert.deepEqual(await list(ctx, ctx.ops), []);
      delete env.WHATSAPP_STT_DAILY_CAP;
      await reportRetiredSecrets(client(ctx, seen), (n) => env[n]);
      assert.deepEqual(await list(ctx, ctx.boss), []);
    },
  },
  {
    name: 'every retired name is accepted, any other text is refused, and only the job may report',
    async run(ctx) {
      const all = await reportRetiredSecrets(client(ctx, []), () => '1');
      assert.equal(all.still_set, RETIRED_SECRETS.length);
      assert.equal((await list(ctx, ctx.boss)).length, RETIRED_SECRETS.length);
      await assert.rejects(() => ctx.as({ role: 'service_role' }, (c) => c.query("select public.service_report_retired_secrets(array['some value'])")), /check constraint/);
      await assert.rejects(() => ctx.as(signedIn(ctx.boss.userId), (c) => c.query("select public.service_report_retired_secrets('{}')")), /permission denied/);
      // Nothing in the functions reads them any more.
      for (const file of ['index.ts', 'media-runtime.ts']) for (const name of RETIRED_SECRETS) assert.ok(!source(`supabase/functions/process-jobs/${file}`).includes(name), `${file} ${name}`);
    },
  },
  {
    name: 'the rollback of 409 runs and the migration applies again',
    async run(ctx) {
      await ctx.admin.query('begin');
      try {
        await ctx.admin.query(source('supabase/rollbacks/20261211000409_retired_secrets.down.sql'));
        await ctx.admin.query(source('supabase/migrations/20261211000409_retired_secrets.sql'));
      } finally {
        await ctx.admin.query('rollback');
      }
    },
  },
];
