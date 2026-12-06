import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { signedIn } from '../helpers.mjs';

export const title = 'Hub per request: list + repartition WA messages by ask';

const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const call = (as, userId, sql, params = []) => as(signedIn(userId), (c) => c.query(sql, params));

export const tests = [
  {
    name: 'two owned requests appear in conversation_list_for_me with partitioned messages',
    async run({ admin, as }) {
      const buyer = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [
        buyer,
        `${buyer}@p74.test`,
      ]);
      await admin.query(
        `insert into public.profiles (id, display_name) values ($1, 'Per-req buyer') on conflict (id) do nothing`,
        [buyer],
      );

      const identity = await admin.query(
        `insert into public.whatsapp_identities (phone_e164, phone_hash, user_id)
         values ($1, $2, $3) returning id`,
        [`+23480${Math.floor(10000000 + Math.random() * 89999999)}`, `h-${randomUUID()}`, buyer],
      );
      const identityId = identity.rows[0].id;

      const req1 = await admin.query(
        `insert into public.requests (buyer_user_id, whatsapp_identity_id, request_source, request_ref, category_slug, area_slug, need_payload, currency, status, buyer_key, lifecycle, created_at)
         values ($1, $2, 'whatsapp', 'ASK-P74A', 'plumbing', 'lagos:lekki', '{}'::jsonb, 'NGN', 'active', $3, 'MATCHING', now() - interval '2 hours')
         returning id`,
        [buyer, identityId, `user:${buyer}`],
      );
      const req2 = await admin.query(
        `insert into public.requests (buyer_user_id, whatsapp_identity_id, request_source, request_ref, category_slug, area_slug, need_payload, currency, status, buyer_key, lifecycle, created_at)
         values ($1, $2, 'whatsapp', 'ASK-P74B', 'cleaning', 'lagos:lekki', '{}'::jsonb, 'NGN', 'active', $3, 'MATCHING', now() - interval '30 minutes')
         returning id`,
        [buyer, identityId, `user:${buyer}`],
      );

      const thread = await admin.query(
        `insert into public.threads (request_id, channel, status, whatsapp_identity_id)
         values ($1, 'whatsapp', 'open', $2) returning id`,
        [req2.rows[0].id, identityId],
      );
      const threadId = thread.rows[0].id;

      const c1 = (
        await svc(as, 'select public.conversation_ensure_buyer_concierge($1) as r', [req1.rows[0].id])
      ).rows[0].r.conversation_id;
      const c2 = (
        await svc(as, 'select public.conversation_ensure_buyer_concierge($1) as r', [req2.rows[0].id])
      ).rows[0].r.conversation_id;

      await admin.query(
        `insert into public.messages (thread_id, conversation_id, sender_role, channel, direction, kind, body, status, created_at)
         values ($1, $2, 'buyer', 'whatsapp', 'in', 'text', 'First ask only', 'received', now() - interval '100 minutes')`,
        [threadId, c2],
      );
      await admin.query(
        `insert into public.messages (thread_id, conversation_id, sender_role, channel, direction, kind, body, status, created_at)
         values ($1, $2, 'buyer', 'whatsapp', 'in', 'text', 'Second ask only', 'received', now() - interval '20 minutes')`,
        [threadId, c1],
      );

      await svc(as, 'select public.conversation_repartition_thread_by_request($1) as r', [threadId]);

      const list = await call(as, buyer, 'select public.conversation_list_for_me() as rows');
      const rows = list.rows[0].rows;
      const ids = rows.map((row) => row.id);
      assert.ok(ids.includes(c1));
      assert.ok(ids.includes(c2));

      const a = await admin.query(`select count(*)::int as n from public.messages where conversation_id = $1`, [c1]);
      const b = await admin.query(`select count(*)::int as n from public.messages where conversation_id = $1`, [c2]);
      assert.equal(a.rows[0].n, 1);
      assert.equal(b.rows[0].n, 1);
    },
  },
];