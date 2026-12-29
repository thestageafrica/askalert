import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { newBuyer } from '../p13x-fixtures.mjs';
import { outbox, phone, send } from '../p40-fixtures.mjs';
export const title = 'WhatsApp messages that cannot be delivered are failed with "no template" and counted in Admin by reason only';

const count = (ctx, claims, days = 7) => ctx.as(claims, (c) => c.query('select public.admin_whatsapp_undelivered($1) as r', [days])).then((r) => r.rows[0].r);

export const tests = [
  {
    name: 'a waiting-request message to someone without an account fails with no_template, and Admin counts it without details',
    async run(ctx) {
      await ctx.admin.query('delete from public.whatsapp_outbox');
      const staff = await newBuyer(ctx.admin);
      await ctx.admin.query("insert into public.user_roles (user_id, role) values ($1, 'admin_support') on conflict do nothing", [staff]);
      const me = { role: 'authenticated', sub: staff };
      const before = await count(ctx, me);
      const identity = await phone(ctx, null, 30);
      const add = (key, payload) => ctx.admin.query("insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status) values ($1, $2, $3, 'queued')", [identity, key, JSON.stringify(payload)]);
      await add(`waiting:${randomUUID()}`, { channel: 'whatsapp', kind: 'text', body: 'Private words', templateName: 'askalert_waiting_expired', notificationEvent: 'waiting_expired', templateValues: { name: 'Zuleikha', request_ref: 'WA-1' } });
      await add(`waiting:${randomUUID()}`, { channel: 'whatsapp', kind: 'text', body: 'Private words' });
      assert.equal((await send(ctx)).length, 0);
      for (const row of await outbox(ctx, identity)) assert.deepEqual([row.status, row.error], ['failed', 'no_template']);
      const after = await count(ctx, me);
      assert.deepEqual(before.reasons, []);
      assert.deepEqual(after, { waiting: 0, reasons: [{ reason: 'no_template', count: 2 }] });
      assert.doesNotMatch(JSON.stringify(after), /Zuleikha|Private|\+234/);
      // An unknown code never shows as it is.
      await ctx.admin.query("update public.whatsapp_outbox set error_code = 'Zuleikha said no', status = 'skipped'");
      assert.deepEqual((await count(ctx, me)).reasons, [{ reason: 'other', count: 2 }]);
    },
  },
  {
    name: 'only staff can read the counts, and a missing template does not turn the WhatsApp health area red',
    async run(ctx) {
      const buyer = await newBuyer(ctx.admin);
      await assert.rejects(count(ctx, { role: 'authenticated', sub: buyer }), /permission_denied/);
      await assert.rejects(count(ctx, { role: 'anon' }), /permission denied/);
      await ctx.admin.query("update public.whatsapp_outbox set error_code = 'no_template', status = 'failed'");
      const rows = (await ctx.admin.query('select public.health_rows() as r')).rows[0].r;
      assert.match(rows.find((r) => r.area === 'whatsapp').summary, /^0 failed of 0/);
    },
  },
];
