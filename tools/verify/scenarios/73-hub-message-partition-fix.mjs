import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { signedIn } from '../helpers.mjs';

export const title = 'Prompt 84 partition: new WA request does not drain prior chat history';

const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

export const tests = [
  {
    name: 'attach + sync keep older request messages on their concierge conversation',
    async run({ admin, as }) {
      const buyer = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [
        buyer,
        `${buyer}@p73.test`,
      ]);
      await admin.query(
        `insert into public.profiles (id, display_name) values ($1, 'Partition buyer') on conflict (id) do nothing`,
        [buyer],
      );

      const identity = await admin.query(
        `insert into public.whatsapp_identities (phone_e164, phone_hash, user_id)
         values ($1, $2, $3) returning id`,
        [`+23480${Math.floor(10000000 + Math.random() * 89999999)}`, `h-${randomUUID()}`, buyer],
      );
      const identityId = identity.rows[0].id;

      const req1 = await admin.query(
        `insert into public.requests (buyer_user_id, request_source, request_ref, category_slug, area_slug, need_payload, currency, status, buyer_key, lifecycle)
         values ($1, 'whatsapp', 'ASK-P73A', 'plumbing', 'lagos:lekki', '{}'::jsonb, 'NGN', 'active', $2, 'MATCHING')
         returning id`,
        [buyer, `user:${buyer}`],
      );
      const requestId1 = req1.rows[0].id;

      const thread = await admin.query(
        `insert into public.threads (request_id, channel, status, whatsapp_identity_id)
         values ($1, 'whatsapp', 'open', $2) returning id`,
        [requestId1, identityId],
      );
      const threadId = thread.rows[0].id;

      const ens1 = await svc(as, 'select public.conversation_ensure_buyer_concierge($1) as r', [
        requestId1,
      ]);
      const conv1 = ens1.rows[0].r.conversation_id;

      await svc(as, 'select public.conversation_attach_thread_message($1, $2, $3) as r', [
        threadId,
        null,
        identityId,
      ]);

      const oldMsg = await admin.query(
        `insert into public.messages (thread_id, conversation_id, sender_role, channel, direction, kind, body, status)
         values ($1, $2, 'buyer', 'whatsapp', 'in', 'text', 'First ask line', 'received')
         returning id`,
        [threadId, conv1],
      );

      await admin.query(
        `insert into public.messages (thread_id, conversation_id, sender_role, channel, direction, kind, body, status)
         values ($1, $2, 'bot', 'whatsapp', 'out', 'text', 'Request ASK-P73A received. We are contacting vendors and will update you here.', 'sent')`,
        [threadId, conv1],
      );

      const req2 = await admin.query(
        `insert into public.requests (buyer_user_id, request_source, request_ref, category_slug, area_slug, need_payload, currency, status, buyer_key, lifecycle, created_at)
         values ($1, 'whatsapp', 'ASK-P73B', 'cleaning', 'lagos:lekki', '{}'::jsonb, 'NGN', 'active', $2, 'MATCHING', now() + interval '1 minute')
         returning id`,
        [buyer, `user:${buyer}`],
      );
      const requestId2 = req2.rows[0].id;

      await admin.query(`update public.threads set request_id = $1 where id = $2`, [
        requestId2,
        threadId,
      ]);

      const ens2 = await svc(as, 'select public.conversation_ensure_buyer_concierge($1) as r', [
        requestId2,
      ]);
      const conv2 = ens2.rows[0].r.conversation_id;
      assert.notEqual(conv1, conv2);

      const captureLine = await admin.query(
        `insert into public.messages (thread_id, conversation_id, sender_role, channel, direction, kind, body, status)
         values ($1, $2, 'buyer', 'whatsapp', 'in', 'text', 'Second ask while capture', 'received')
         returning id`,
        [threadId, conv1],
      );

      await svc(as, 'select public.conversation_attach_thread_message($1, $2, $3) as r', [
        threadId,
        null,
        identityId,
      ]);

      const sync = await svc(as, 'select public.conversation_sync_thread_messages($1) as r', [
        threadId,
      ]);
      assert.equal(sync.rows[0].r.ok, true);

      const orphan = await admin.query(
        `insert into public.messages (thread_id, sender_role, channel, direction, kind, body, status)
         values ($1, 'bot', 'whatsapp', 'out', 'text', 'Second ask bot reply', 'sent')
         returning id`,
        [threadId],
      );

      await svc(as, 'select public.conversation_sync_thread_messages($1) as r', [threadId]);

      const rowOld = await admin.query(
        `select conversation_id from public.messages where id = $1`,
        [oldMsg.rows[0].id],
      );
      assert.equal(rowOld.rows[0].conversation_id, conv1);

      const movedCapture = await admin.query(
        `select conversation_id from public.messages where id = $1`,
        [captureLine.rows[0].id],
      );
      assert.equal(movedCapture.rows[0].conversation_id, conv2);

      const rowOrphan = await admin.query(
        `select conversation_id from public.messages where id = $1`,
        [orphan.rows[0].id],
      );
      assert.equal(rowOrphan.rows[0].conversation_id, conv2);

      const countConv1 = await admin.query(
        `select count(*)::int as n from public.messages where conversation_id = $1`,
        [conv1],
      );
      const countConv2 = await admin.query(
        `select count(*)::int as n from public.messages where conversation_id = $1`,
        [conv2],
      );
      assert.equal(countConv1.rows[0].n, 2);
      assert.equal(countConv2.rows[0].n, 2);
    },
  },
];