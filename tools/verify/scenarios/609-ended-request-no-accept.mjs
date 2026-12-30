import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { call } from '../p13x-fixtures.mjs';
import { world } from './144-moderator-whatsapp-path.mjs';

export const title = 'An ended request never takes a quote: expired, cancelled and closed are refused in the app, at checkout and on WhatsApp, and nothing is booked (migration 523)';
export const ownDatabase = true;

const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const sql = (dir, end) => readFileSync(new URL(`../../../supabase/${dir}/20261211000523_ended_request_no_accept${end}`, import.meta.url), 'utf8');

async function quoted(admin, as) {
  const w = await world(admin, as);
  await admin.query("update public.requests set status = 'active' where id = $1", [w.requestId]);
  await admin.query('update public.vendor_leads set mission_id = (select m.id from public.missions m where m.request_id = $1 limit 1) where id = $2', [w.requestId, w.leadId]);
  await svc(as, "select public.vendor_send_quote_internal($1, 'custom', 14500000, '{}'::jsonb, '', null, 48, 'system', null)", [w.leadId]);
  const quote = (await admin.query("select id from public.quotes where request_id = $1 and status = 'sent'", [w.requestId])).rows[0].id;
  return { ...w, quote };
}
// Only the lifecycle is set here: the point is that it is refused even while the quote itself still looks open.
const end = (admin, w, state) => admin.query(`begin; set local session_replication_role = replica; update public.requests set lifecycle = '${state}' where id = '${w.requestId}'; commit;`);
const accept = (as, w) => call(as, w.buyer, 'select public.buyer_accept_quote($1) as r', [w.quote]);
const checkout = (as, w) => call(as, w.buyer, 'select public.buyer_checkout_quote($1, null) as r', [w.quote]);
const state = async (admin, w) => (await admin.query(`select (select status::text from public.quotes where id = $1) as quote,
  (select count(*)::int from public.bookings where quote_id = $1) as booked,
  (select count(*)::int from public.payments p join public.bookings b on b.id = p.booking_id where b.quote_id = $1) as payments`, [w.quote])).rows[0];

export const tests = [
  {
    name: 'expired, cancelled and closed are refused with request_ended, in the app and at checkout; the quote stays as it was',
    async run({ admin, as }) {
      for (const lifecycle of ['EXPIRED', 'CANCELLED', 'CLOSED']) {
        const w = await quoted(admin, as);
        await end(admin, w, lifecycle);
        await assert.rejects(accept(as, w), /request_ended/, lifecycle);
        await assert.rejects(checkout(as, w), /request_ended/, lifecycle);
        assert.deepEqual(await state(admin, w), { quote: 'sent', booked: 0, payments: 0 }, lifecycle);
      }
    },
  },
  {
    name: 'WhatsApp: the Choose button on an expired request answers that it is closed',
    async run({ admin, as }) {
      const w = await quoted(admin, as);
      await end(admin, w, 'EXPIRED');
      const r = (await svc(as, 'select public.service_buyer_accept_quote_choice($1, 1, $2, $3, null) as r', [w.requestId, w.buyer, w.quote])).rows[0].r;
      assert.deepEqual([r.ok, r.why], [false, 'request_closed'], JSON.stringify(r));
      assert.equal((await state(admin, w)).booked, 0);
    },
  },
  {
    name: 'an open request still books, and tapping again returns the same booking',
    async run({ admin, as }) {
      const w = await quoted(admin, as);
      await accept(as, w);
      await accept(as, w);
      assert.deepEqual(await state(admin, w), { quote: 'accepted', booked: 1, payments: 0 });
    },
  },
  {
    name: 'the rollback brings back the old behaviour (which was the fault) and the migration applies again',
    async run({ admin, as }) {
      await admin.query(sql('rollbacks', '.down.sql'));
      const w = await quoted(admin, as);
      await end(admin, w, 'EXPIRED');
      await assert.doesNotReject(accept(as, w));
      await admin.query(sql('migrations', '.sql'));
      const again = await quoted(admin, as);
      await end(admin, again, 'EXPIRED');
      await assert.rejects(accept(as, again), /request_ended/);
    },
  },
  {
    name: 'the read-only catalog query in docs/REQUEST_FLOW_AUDIT.md runs, finds nothing in a good catalog, and names each fault in a broken one',
    async run({ admin }) {
      const doc = readFileSync(new URL('../../../docs/REQUEST_FLOW_AUDIT.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
      const query = doc.split('<!-- catalog-check -->\n```sql\n')[1].split('```')[0];
      assert.doesNotMatch(query, /\b(insert|update|delete|alter|drop|create)\b/i);
      const run = (categories) => admin.query(query.replace('public.catalog_get_published()', '$1::jsonb').replace(/;\s*$/, ''), [JSON.stringify({ categories })]).then((r) => r.rows);
      const good = { category_slug: 'good', status: 'live', unit_plural: 'guests', types: [{ slug: 't' }], services: [{ slug: 'a' }], attributes: [{ key: 'day', label: 'Day', type: 'date', required: true }] };
      assert.deepEqual(await run([good]), []);
      const broken = await run([
        { category_slug: 'bad', status: 'live', types: [{ slug: 't', attributes: [{ label: 'Colour', type: 'select' }] }], services: [{ slug: 'a' }],
          attributes: [{ label: 'One', type: 'date', required: true }, { label: 'Two', type: 'date', required: true }] },
        { category_slug: 'empty', status: 'live', types: [{ slug: 't' }], services: [{ slug: 'a', status: 'archived' }] },
        { ...good, category_slug: 'hidden', status: 'archived', unit_plural: undefined },
      ]);
      assert.deepEqual(broken.map((r) => [r.category, r.service, r.problem.split(':')[0]]).sort(), [
        ['bad', '', 'Two required dates, only the first is asked'], ['bad', 'a', 'Counted, but with no word for what is counted'],
        ['bad', 'type t', 'A pick-one question with no choices'], ['empty', '', 'No service can be asked for'],
      ].sort());
      await admin.query(query);
    },
  },
];
