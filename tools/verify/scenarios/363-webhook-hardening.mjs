import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { svc } from '../p24x-fixtures.mjs';
import { handleIngest, ingestLimits } from '../../../supabase/functions/_shared/webhook-ingest.ts';
import { MAX_INGEST_BYTES } from '../../../supabase/functions/_shared/webhook-guard.ts';
import { refundIdFromWebhook } from '../../../supabase/functions/_shared/flw-refunds.ts';

export const title = 'Webhook hardening: ingest-webhook against the real queue and dedupe table';

const SECRET = 'stub-shared-secret';

/** The two tables and calls the handler uses, run as service_role. `fail` breaks one of them. */
function client(ctx, fail = {}) {
  return {
    from: () => ({
      insert: async (row) => {
        try {
          await svc(ctx.as, 'insert into public.webhook_events (id, source, payload, kept) values ($1, $2, $3, $4)', [
            row.id,
            row.source,
            JSON.stringify(row.payload),
            row.kept ? JSON.stringify(row.kept) : null,
          ]);
          return { error: null };
        } catch (error) {
          return { error: { code: error.code } };
        }
      },
      delete: () => ({ in: (_column, ids) => svc(ctx.as, 'delete from public.webhook_events where id = any($1)', [ids]) }),
    }),
    rpc: async (fn, args) => {
      if (fail[fn]) return { data: null, error: { code: 'XX000' } };
      const keys = Object.keys(args);
      const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
      const values = keys.map((k) => (typeof args[k] === 'object' && args[k] !== null ? JSON.stringify(args[k]) : args[k]));
      return { data: (await svc(ctx.as, sql, values)).rows[0].r, error: null };
    },
  };
}

function post(ctx, body, { headers = {}, fail, limits = ingestLimits(), kicked = [] } = {}) {
  const request = new Request('https://stub.invalid/ingest-webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-askalert-webhook-secret': SECRET, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return handleIngest(request, { sharedSecret: SECRET, client: client(ctx, fail), limits, kick: (id) => kicked.push(id) });
}

const event = (id, extra = {}) => ({ source: 'flutterwave', event: 'charge.completed', payload: { event: 'charge.completed', data: { id, status: 'successful' } }, ...extra });
const rows = async (ctx, like) => (await ctx.admin.query('select id from public.webhook_events where id like $1 order by id', [like])).rows.map((r) => r.id);

export const tests = [
  {
    name: 'a good delivery is recorded and queued once; the same event again answers 200 as a duplicate',
    async run(ctx) {
      const kicked = [];
      const first = await post(ctx, event(363001), { kicked });
      assert.equal(first.status, 200);
      assert.equal((await first.json()).enqueued, true);
      const again = await post(ctx, event(363001), { kicked });
      assert.equal(again.status, 200);
      assert.deepEqual(await again.json(), { ok: true, enqueued: false, duplicates: 1, inserted: 0 });
      assert.equal(kicked.length, 1);
      assert.deepEqual(await rows(ctx, '%363001%'), ['flutterwave:charge.completed:363001:successful']);
    },
  },
  {
    name: 'a wrong secret answers 401, and a run of them 429; a wrong type answers 415 and an oversized body 413',
    async run(ctx) {
      const limits = ingestLimits();
      const bad = { headers: { 'x-askalert-webhook-secret': 'wrong' }, limits };
      for (let i = 0; i < 20; i += 1) assert.equal((await post(ctx, event(363002), bad)).status, 401);
      assert.equal((await post(ctx, event(363002), bad)).status, 429);
      assert.equal((await post(ctx, event(363002), { headers: { 'content-type': 'text/plain' } })).status, 415);
      assert.equal((await post(ctx, 'x'.repeat(MAX_INGEST_BYTES + 1))).status, 413);
      assert.deepEqual(await rows(ctx, '%363002%'), []);
    },
  },
  {
    name: 'when queueing fails the answer is 502, nothing is kept, and the retry goes through',
    async run(ctx) {
      const failed = await post(ctx, event(363003), { fail: { enqueue_job: true } });
      assert.equal(failed.status, 502);
      assert.deepEqual(await rows(ctx, '%363003%'), []);
      const retry = await post(ctx, event(363003));
      assert.equal((await retry.json()).enqueued, true);
    },
  },
  {
    name: 'a refund message with no event name is queued under refund.unnamed, one id per refund, and its id is readable',
    async run(ctx) {
      for (const id of [363004, 363005]) {
        const payload = { id, AmountRefunded: 100, status: 'completed' };
        const res = await post(ctx, { source: 'flutterwave', event: 'refund.unnamed', payload });
        assert.equal((await res.json()).enqueued, true);
        assert.equal(refundIdFromWebhook(payload), String(id));
      }
      assert.deepEqual(await rows(ctx, 'flutterwave:refund.unnamed:36300%'), [
        'flutterwave:refund.unnamed:363004:completed',
        'flutterwave:refund.unnamed:363005:completed',
      ]);
      const worker = readFileSync(new URL('../../../supabase/functions/process-jobs/index.ts', import.meta.url), 'utf8');
      assert.match(worker, /payload\.event \?\? payload\.event_type \?\? message\.event/);
    },
  },
];
