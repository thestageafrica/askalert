import assert from 'node:assert/strict';
import { createAdmin, run, signedIn } from '../helpers.mjs';

export const title = 'Prompt 79: WhatsApp template pack 2, marketing opt-in and caps, fallbacks, template health';

const PACK_2 = [
  'askalert_account_verified',
  'askalert_inspection_scheduled',
  'askalert_inspection_quote_ready',
  'askalert_request_expired',
  'askalert_balance_due',
  'askalert_review_request',
  'askalert_vendor_approved',
  'askalert_vendor_needs_info',
  'askalert_quote_accepted',
  'askalert_payment_received_vendor',
  'askalert_payout_sent',
  'askalert_vendor_lead_digest',
  'askalert_vendor_document_expiring',
  'askalert_plug_reward_earned',
];

const PROMO = /\b(offer|discount|sale|limited time|free gift|promo|deal|exclusive)\b/i;

async function createUser(admin, suffix) {
  const { rows } = await admin.query(
    `insert into auth.users (id, email)
     values (gen_random_uuid(), $1)
     returning id`,
    [`p79-${suffix}-${Math.random().toString(36).slice(2, 7)}@verify.test`],
  );
  return rows[0].id;
}

async function withPhone(admin, userId, phone) {
  await admin.query(
    `insert into public.profiles (id, phone_e164)
     values ($1, $2)
     on conflict (id) do update set phone_e164 = excluded.phone_e164`,
    [userId, phone],
  );
}

export const tests = [
  {
    name: 'pack 2 registry is seeded as drafts, Utility-safe, and the sign-in template carries no code',
    async run({ admin }) {
      const { rows } = await admin.query(
        `select name, category, audience, status, body, variable_names
           from public.whatsapp_templates
          where name = any($1::text[])`,
        [PACK_2],
      );
      assert.equal(rows.length, PACK_2.length, 'all 14 pack 2 templates exist');

      for (const row of rows) {
        assert.equal(row.category, 'UTILITY', `${row.name} is Utility`);
        assert.equal(row.status, 'draft', `${row.name} starts as draft`);
        assert.ok(!PROMO.test(row.body), `${row.name} has no promo wording`);
        assert.ok(!/\bescrow\b|held funds|hold payment/i.test(row.body), `${row.name} has no banned payment wording`);
      }

      const both = rows.find((r) => r.name === 'askalert_plug_reward_earned');
      assert.equal(both.audience, 'both');

      const signin = await admin.query(
        `select body, variable_names, category from public.whatsapp_templates
          where name = 'askalert_signin_link' and language_code = 'en'`,
      );
      assert.deepEqual(signin.rows[0].variable_names, ['request_ref', 'name']);
      assert.equal(signin.rows[0].category, 'UTILITY');
      assert.ok(!/\bcode\b|one-time|otp/i.test(signin.rows[0].body), 'sign-in body carries no code');
    },
  },
  {
    name: 'marketing needs opt-in, respects the weekly cap, and stops after opt-out',
    async run({ admin, as }) {
      const u = await createUser(admin, 'mkt');
      const phone = `+2348037${Math.floor(100000 + Math.random() * 899999)}`;
      await withPhone(admin, u, phone);
      const who = { userId: u };

      const service = (sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

      const before = await service('select public.can_send_marketing_template($1, 2) as r', [phone]);
      assert.deepEqual(before.rows[0].r, { allowed: false, reason: 'marketing_opt_in_required' });

      const optIn = await run(as, who, 'select public.set_whatsapp_marketing_optin(true) as r');
      assert.equal(optIn.rows[0].r.opted_in, true);

      const allowed = await service('select public.can_send_marketing_template($1, 2) as r', [phone]);
      assert.equal(allowed.rows[0].r.allowed, true);

      for (let i = 0; i < 2; i += 1) {
        const rec = await service('select public.record_marketing_template_send($1) as r', [phone]);
        assert.equal(rec.rows[0].r.recorded, true);
      }
      const capped = await service('select public.can_send_marketing_template($1, 2) as r', [phone]);
      assert.deepEqual(capped.rows[0].r, { allowed: false, reason: 'marketing_cap_reached' });

      // A send older than 7 days no longer counts towards the cap.
      await admin.query(
        `update public.whatsapp_marketing_consents set last_sent_at = now() - interval '8 days' where user_id = $1`,
        [u],
      );
      const reset = await service('select public.can_send_marketing_template($1, 2) as r', [phone]);
      assert.equal(reset.rows[0].r.allowed, true);

      await run(as, who, 'select public.set_whatsapp_marketing_optin(false) as r');
      const optedOut = await service('select public.can_send_marketing_template($1, 2) as r', [phone]);
      assert.equal(optedOut.rows[0].r.reason, 'marketing_opt_in_required');

      const blockedSend = await service('select public.record_marketing_template_send($1) as r', [phone]);
      assert.equal(blockedSend.rows[0].r.recorded, false);
    },
  },
  {
    name: 'a buyer can only read their own marketing consent row',
    async run({ admin, as }) {
      const a = await createUser(admin, 'rls-a');
      const b = await createUser(admin, 'rls-b');
      await withPhone(admin, a, `+2348038${Math.floor(100000 + Math.random() * 899999)}`);
      await withPhone(admin, b, `+2348039${Math.floor(100000 + Math.random() * 899999)}`);
      await run(as, { userId: a }, 'select public.set_whatsapp_marketing_optin(true) as r');

      const seenByB = await as(signedIn(b), (c) =>
        c.query('select user_id from public.whatsapp_marketing_consents'),
      );
      assert.equal(seenByB.rows.length, 0);

      const seenByA = await as(signedIn(a), (c) =>
        c.query('select user_id from public.whatsapp_marketing_consents'),
      );
      assert.equal(seenByA.rows.length, 1);
    },
  },
  {
    name: 'template health summary is admin-only and counts the registry',
    async run({ admin, as }) {
      const plain = await createUser(admin, 'health');
      await assert.rejects(
        () => run(as, { userId: plain }, 'select public.admin_template_health_summary() as r'),
        /forbidden_admin_only/,
      );

      const ops = await createAdmin(admin, 'admin_support');
      const summary = await run(as, ops, 'select public.admin_template_health_summary() as r');
      const r = summary.rows[0].r;
      assert.ok(r.total >= PACK_2.length, 'counts the registry');
      assert.equal(typeof r.approved, 'number');
      assert.equal(typeof r.rejected, 'number');
      assert.ok(Array.isArray(r.unused_templates));
      const names = r.templates.map((t) => t.name);
      assert.ok(PACK_2.every((n) => names.includes(n)), 'every pack 2 template is listed');
    },
  },
  {
    name: 'a skipped template is logged and raises one admin alert per hour',
    async run({ admin, as }) {
      const service = (sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));

      const first = await service(
        "select public.admin_record_template_fallback('askalert_vendor_lead_digest', 'template_not_approved', 'push') as r",
      );
      assert.equal(first.rows[0].r.recorded, true);

      // Same template, same hour: the alert is de-duplicated, the log still records the skip.
      const second = await service(
        "select public.admin_record_template_fallback('askalert_vendor_lead_digest', 'template_not_approved', 'email') as r",
      );
      assert.equal(second.rows[0].r.recorded, true);

      const logged = await admin.query(
        `select count(*)::int as n from public.whatsapp_template_fallback_log
          where template_name = 'askalert_vendor_lead_digest'`,
      );
      assert.equal(logged.rows[0].n, 2);

      const alerts = await admin.query(
        `select count(*)::int as n from public.admin_notifications
          where dedupe_key like 'wa-template-fallback:askalert_vendor_lead_digest:%'`,
      );
      assert.equal(alerts.rows[0].n, 1);

      const outsider = await createUser(admin, 'fb');
      await assert.rejects(
        () =>
          as(signedIn(outsider), (c) =>
            c.query("select public.admin_record_template_fallback('x', 'y', 'push')"),
          ),
        /permission denied|forbidden|not_authorised/,
      );
    },
  },
];
