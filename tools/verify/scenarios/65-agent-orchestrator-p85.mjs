import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, signedIn } from '../helpers.mjs';

export const title = 'Prompt 85: agent kill switch, concierge facts, decision log';

const call = (as, userId, sql, params = []) => as(signedIn(userId), (c) => c.query(sql, params));
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

const doc = (slug) => ({
  category_slug: slug,
  category_name: `Category ${slug}`,
  type_label: 'Type',
  status: 'live',
  types: [{ slug: 't1', name: 'Type one' }],
  services: [{ slug: 's1', name: 'Service one', type_slugs: ['t1'] }],
});

const basePayload = (categorySlug) => ({
  categorySlug,
  locationSlug: 'lagos:lekki',
  typeSlug: 't1',
  items: [{ serviceSlug: 's1', quantity: 1 }],
  involvement: 'assist',
  startDate: '2030-05-01',
  summary: 'Need a plumber',
});

async function newBuyer(admin) {
  const userId = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [
    userId,
    `${userId}@p85.test`,
  ]);
  await admin.query(
    `insert into public.profiles (id, display_name) values ($1, 'P85 Buyer') on conflict (id) do nothing`,
    [userId],
  );
  return userId;
}

export const tests = [
  {
    name: 'concierge answers status from real request facts; kill switch blocks sends',
    async run({ admin, as }) {
      const ops = await createAdmin(admin, 'admin_operations');
      const slug = `p85-${randomUUID().slice(0, 8)}`;
      await call(as, ops.userId, 'select public.admin_catalog_save_draft($1::jsonb)', [
        JSON.stringify(doc(slug)),
      ]);
      await call(as, ops.userId, "select public.admin_catalog_publish('p85') as r");

      const buyer = await newBuyer(admin);
      const created = await svc(
        as,
        'select public.request_create($1, $2, $3, $4, $5::jsonb, $6) as res',
        ['app', buyer, null, null, JSON.stringify(basePayload(slug)), null],
      );
      const requestId = created.rows[0].res.request_id;
      // Only the server opens the chat. Migration 192 closed this function to browsers.
      await assert.rejects(call(as, buyer, 'select public.conversation_ensure_buyer_concierge($1) as r', [requestId]), /permission denied/);
      const ensured = await svc(
        as,
        'select public.conversation_ensure_buyer_concierge($1) as r',
        [requestId],
      );
      const conversationId = ensured.rows[0].r.conversation_id;

      const turn = await svc(
        as,
        'select public.agent_hub_concierge_turn($1, $2, true) as r',
        [conversationId, 'any update on my plumber?'],
      );
      assert.equal(turn.rows[0].r.ok, true);
      assert.equal(turn.rows[0].r.kind, 'status');
      assert.match(turn.rows[0].r.body, /quote/i);

      const msgs = await call(
        as,
        buyer,
        'select public.conversation_get_messages($1, 0) as rows',
        [conversationId],
      );
      assert.ok((msgs.rows[0].rows ?? []).length >= 1);

      await call(as, ops.userId, 'select public.admin_set_agent_kill_switch(true, $1::uuid[])', [
        [],
      ]);
      const killed = await svc(
        as,
        'select public.agent_hub_concierge_turn($1, $2, true) as r',
        [conversationId, 'status please'],
      );
      assert.equal(killed.rows[0].r.killed, true);

      await call(as, ops.userId, 'select public.admin_set_agent_kill_switch(false, $1::uuid[])', [
        [],
      ]);

      const listed = await call(as, ops.userId, 'select public.admin_list_agent_decisions(20) as r');
      assert.ok((listed.rows[0].r.decisions ?? []).length >= 1);
      assert.equal(listed.rows[0].r.kill_switch.enabled, false);
    },
  },
  {
    name: 'injection-like vendor text is recorded as blocked by moderator decision helper',
    async run({ admin, as }) {
      const decision = await svc(
        as,
        `select public.agent_record_decision(
          'moderator', 'blocked', null, null, null, null, 'rules', 0, 0,
          '["prompt_injection"]'::jsonb, 'Injection blocked', '{}'::jsonb
        ) as id`,
      );
      assert.ok(decision.rows[0].id);
      const row = await admin.query(
        'select outcome, flags from public.agent_decisions where id = $1',
        [decision.rows[0].id],
      );
      assert.equal(row.rows[0].outcome, 'blocked');
      assert.ok(row.rows[0].flags.includes('prompt_injection'));
    },
  },
];
