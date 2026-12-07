import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAdmin, signedIn } from '../helpers.mjs';

export const title = 'P97/P98 fix: admin usage reset + WA exhausted Free hard block';

const call = (as, who, sql, params = []) =>
  as(signedIn(typeof who === 'string' ? who : who.userId), (c) => c.query(sql, params));
const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

export const tests = [
  {
    name: 'admin_reset clears request usage and WhatsApp free asks; fanout includes whatsapp',
    async run({ admin, as }) {
      const buyer = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [
        buyer,
        `${buyer}@p83.test`,
      ]);
      await admin.query(
        `insert into public.profiles (id, display_name) values ($1, 'P83 Buyer')
         on conflict (id) do nothing`,
        [buyer],
      );

      await svc(as, `select public.ensure_plan_assignment($1::uuid, 'buyer')`, [buyer]);

      await admin.query(
        `insert into public.usage_events (user_id, type, units, est_cost_minor, mode, action)
         values ($1, 'request', 1, 0, 'buyer', 'create_request'),
                ($1, 'request', 1, 0, 'buyer', 'create_request')`,
        [buyer],
      );

      const before = await svc(
        as,
        `select public.usage_count_for_meter($1, 'buyer', 'request') as n`,
        [buyer],
      );
      assert.equal(Number(before.rows[0].n), 2);

      const identity = await admin.query(
        `insert into public.whatsapp_identities (phone_e164, phone_hash, user_id, free_requests_used, opted_in_at)
         values ($1, $2, $3, 3, timezone('utc', now()))
         returning id`,
        [
          `+23480${Math.floor(10000000 + Math.random() * 89999999)}`,
          `h-${randomUUID()}`,
          buyer,
        ],
      );

      const support = await createAdmin(admin, 'admin_support');
      const reset = await call(
        as,
        support,
        `select public.admin_reset_buyer_request_usage($1, 'support reset after p97') as r`,
        [buyer],
      );
      const payload = reset.rows[0].r;
      assert.equal(payload.ok, true);
      assert.ok(Number(payload.deleted) >= 2);
      assert.ok(Number(payload.whatsapp_free_reset) >= 1);

      const after = await svc(
        as,
        `select public.usage_count_for_meter($1, 'buyer', 'request') as n`,
        [buyer],
      );
      assert.equal(Number(after.rows[0].n), 0);

      const free = await admin.query(
        `select free_requests_used from public.whatsapp_identities where id = $1`,
        [identity.rows[0].id],
      );
      assert.equal(Number(free.rows[0].free_requests_used), 0);

      const snap = await svc(as, `select public.get_plan_state_for_user($1, 'buyer') as s`, [
        buyer,
      ]);
      assert.equal(String(snap.rows[0].s.userId), buyer);
      assert.equal(Number(snap.rows[0].s.usage.requests), 0);

      const req = await admin.query(
        `insert into public.requests (
           buyer_user_id, request_source, request_ref, category_slug, area_slug,
           need_payload, currency, status, buyer_key, lifecycle
         ) values (
           $1, 'whatsapp', 'WA-TEST83', 'home-care', 'lekki-phase-1',
           '{}'::jsonb, 'NGN', 'active', $2, 'SUBMITTED'
         ) returning id`,
        [buyer, `user:${buyer}`],
      );
      const fan = await svc(
        as,
        `select public.buyer_fanout_milestone($1, 'request_received', '{}'::jsonb, true) as r`,
        [req.rows[0].id],
      );
      const channels = fan.rows[0].r.channels ?? [];
      assert.ok(channels.includes('whatsapp'), 'request_received includes whatsapp');
      assert.ok(channels.includes('in_app'), 'request_received includes in_app');
    },
  },
  {
    name: 'whatsapp create_request blocks when Free request quota is exhausted (no credit bypass)',
    async run({ admin, as }) {
      const buyer = randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [
        buyer,
        `${buyer}@p83b.test`,
      ]);
      await admin.query(
        `insert into public.profiles (id, display_name) values ($1, 'P83B Buyer')
         on conflict (id) do nothing`,
        [buyer],
      );
      await svc(as, `select public.ensure_plan_assignment($1::uuid, 'buyer')`, [buyer]);
      await admin.query(
        `insert into public.usage_events (user_id, type, units, est_cost_minor, mode, action)
         values ($1, 'request', 1, 0, 'buyer', 'create_request'),
                ($1, 'request', 1, 0, 'buyer', 'create_request')`,
        [buyer],
      );
      // Give credits that would otherwise buy an overage on in-app create.
      await svc(
        as,
        `select public.credit_ledger_apply(
           $1::uuid, 'buyer', 'grant', 500, 'test grant for wa hard block', $2, null, '{}'::jsonb
         )`,
        [buyer, `grant-${buyer}`],
      );

      let blocked = false;
      try {
        await svc(
          as,
          `select public.request_check_entitlement('whatsapp', $1::uuid, null)`,
          [buyer],
        );
      } catch (err) {
        blocked = String(err?.message ?? err).includes('plan_limit_reached');
      }
      assert.equal(blocked, true, 'WhatsApp create must hard-block at Free quota');
    },
  },
];
