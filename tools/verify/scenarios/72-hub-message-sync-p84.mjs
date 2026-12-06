import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { signedIn } from '../helpers.mjs';

export const title = 'Prompt 84 sync: WA bot outbound rows appear in conversation_get_messages';

const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
const call = (as, userId, sql, params = []) => as(signedIn(userId), (c) => c.query(sql, params));

export const tests = [
  {
    name: 'conversation_sync_thread_messages attaches bot outbound without conversation_id',
    async run({ admin, as }) {
      const buyer = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [
        buyer,
        `${buyer}@p72.test`,
      ]);
      await admin.query(
        `insert into public.profiles (id, display_name) values ($1, 'Sync buyer') on conflict (id) do nothing`,
        [buyer],
      );

      const request = await admin.query(
        `insert into public.requests (buyer_user_id, request_source, request_ref, category_slug, area_slug, need_payload, currency, status, buyer_key, lifecycle)
         values ($1, 'web', 'ASK-SYNC01', 'plumbing', 'lagos:lekki', '{}'::jsonb, 'NGN', 'active', $2, 'MATCHING')
         returning id`,
        [buyer, `user:${buyer}`],
      );
      const requestId = request.rows[0].id;

      const ensured = await svc(
        as,
        'select public.conversation_ensure_buyer_concierge($1) as r',
        [requestId],
      );
      const conversationId = ensured.rows[0].r.conversation_id;

      const identity = await admin.query(
        `insert into public.whatsapp_identities (phone_e164, phone_hash, user_id)
         values ($1, $2, $3) returning id`,
        [`+23480${Math.floor(10000000 + Math.random() * 89999999)}`, `h-${randomUUID()}`, buyer],
      );

      const thread = await admin.query(
        `insert into public.threads (request_id, channel, status, whatsapp_identity_id)
         values ($1, 'whatsapp', 'open', $2) returning id`,
        [requestId, identity.rows[0].id],
      );
      const threadId = thread.rows[0].id;

      await svc(as, 'select public.conversation_attach_thread_message($1, $2, $3) as r', [
        threadId,
        null,
        identity.rows[0].id,
      ]);

      const botMsg = await admin.query(
        `insert into public.messages (thread_id, sender_role, channel, direction, kind, body, status)
         values ($1, 'bot', 'whatsapp', 'out', 'text', 'Your request is saved.', 'sent')
         returning id`,
        [threadId],
      );

      const before = await admin.query(
        `select conversation_id from public.messages where id = $1`,
        [botMsg.rows[0].id],
      );
      assert.equal(before.rows[0].conversation_id, null);

      const sync = await svc(as, 'select public.conversation_sync_thread_messages($1) as r', [
        threadId,
      ]);
      assert.equal(sync.rows[0].r.ok, true);
      assert.ok(sync.rows[0].r.updated >= 1);

      const after = await admin.query(
        `select conversation_id from public.messages where id = $1`,
        [botMsg.rows[0].id],
      );
      assert.equal(after.rows[0].conversation_id, conversationId);

      const listed = await call(
        as,
        buyer,
        'select public.conversation_get_messages($1, 0) as rows',
        [conversationId],
      );
      const rows =
        typeof listed.rows[0].rows === 'string'
          ? JSON.parse(listed.rows[0].rows)
          : listed.rows[0].rows;
      assert.ok(
        Array.isArray(rows) && rows.some((row) => row.body === 'Your request is saved.'),
      );
    },
  },
];