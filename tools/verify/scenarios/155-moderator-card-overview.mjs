import assert from 'node:assert/strict';
import { createAdmin, signedIn } from '../helpers.mjs';
import { world } from './144-moderator-whatsapp-path.mjs';

export const title = 'Moderator card: the overview is for admin_super only and holds counts, never message text; mode and cap changes are audit-logged';

const overview = (as, who) => as(signedIn(who.userId), (c) => c.query('select public.admin_moderator_overview() as r')).then((r) => r.rows[0].r);

export const tests = [
  {
    name: 'only admin_super can read the overview; every other admin role is refused',
    async run({ admin, as }) {
      const sup = await createAdmin(admin, 'admin_super');
      assert.equal((await overview(as, sup)).mode, (await admin.query("select coalesce(value->>'mode', 'off') as m from public.app_settings where key = 'moderator.mode'")).rows[0].m);
      for (const role of ['admin_operations', 'admin_support', 'admin_readonly']) {
        const other = await createAdmin(admin, role);
        await assert.rejects(() => overview(as, other), /permission_denied/, role);
      }
      await assert.rejects(() => as({ role: 'authenticated', sub: null }, (c) => c.query('select public.admin_moderator_overview()')), /permission_denied|invalid input/);
    },
  },
  {
    name: 'shadow results come back as counts by state, checker answer and sender, with no message text or ids',
    async run({ admin, as }) {
      const sup = await createAdmin(admin, 'admin_super');
      const w = await world(admin, as);
      const secret = 'p155 secret message text';
      const ids = [];
      for (const role of ['buyer', 'vendor', 'vendor']) {
        const sent = (await as({ role: 'service_role' }, (c) => c.query("select public.conversation_send($1, $2, 'in_app', $3) as r", [w.conversationId, secret, role]))).rows[0].r;
        ids.push(sent.message_id ?? sent.id);
      }
      const rows = (await admin.query('select id, sender_role from public.messages where conversation_id = $1 and body = $2 order by seq', [w.conversationId, secret])).rows;
      assert.equal(rows.length, 3);
      const plan = [['shadow_done', 'allow'], ['shadow_done', 'block'], ['shadow_failed', null]];
      for (const [i, row] of rows.entries()) {
        await admin.query(
          `insert into public.moderation_reviews (message_id, conversation_id, sender_role, mode_at_send, state, model_action)
           values ($1, $2, $3, 'shadow', $4, $5) on conflict (message_id) do update set mode_at_send = 'shadow', state = excluded.state, model_action = excluded.model_action`,
          [row.id, w.conversationId, row.sender_role, plan[i][0], plan[i][1]],
        );
      }
      const result = await overview(as, sup);
      const text = JSON.stringify(result);
      assert.ok(!text.includes(secret), 'no message text');
      for (const row of rows) assert.ok(!text.includes(row.id), 'no message id');
      for (const entry of result.shadow) assert.deepEqual(Object.keys(entry).sort(), ['count', 'model_action', 'sender_role', 'state']);
      const count = (state, action, role) => result.shadow.find((e) => e.state === state && e.model_action === action && e.sender_role === role)?.count ?? 0;
      assert.ok(count('shadow_done', 'allow', rows[0].sender_role) >= 1);
      assert.ok(count('shadow_done', 'block', rows[1].sender_role) >= 1);
      assert.ok(count('shadow_failed', 'none', rows[2].sender_role) >= 1);
      assert.equal(typeof result.cap.spent_today_kobo, 'number');
      assert.ok('effective_mode' in result && 'since' in result && 'outage_reason' in result);
      await admin.query('delete from public.moderation_reviews where conversation_id = $1', [w.conversationId]);
    },
  },
  {
    name: 'changing the mode and the cap goes through the existing functions: super only, validated, audit-logged',
    async run({ admin, as }) {
      const sup = await createAdmin(admin, 'admin_super');
      const ops = await createAdmin(admin, 'admin_operations');
      const call = (who, sql, params = []) => as(signedIn(who.userId), (c) => c.query(sql, params)).then((r) => r.rows[0].r);
      const before = (await overview(as, sup));
      await assert.rejects(() => call(ops, "select public.admin_set_moderator_mode($1, 'scenario check') as r", ['shadow']), /permission_denied/);
      await assert.rejects(() => call(ops, 'select public.admin_set_moderator_cap($1, 80) as r', [500000]), /permission_denied/);
      await assert.rejects(() => call(sup, "select public.admin_set_moderator_mode($1, 'scenario check') as r", ['always']), /invalid_mode/);
      await assert.rejects(() => call(sup, 'select public.admin_set_moderator_cap($1, 80) as r', [-1]), /invalid_cap/);

      assert.equal((await call(sup, "select public.admin_set_moderator_mode($1, 'scenario check') as r", ['shadow'])).mode, 'shadow');
      assert.equal((await call(sup, 'select public.admin_set_moderator_cap($1, 70) as r', [1234500])).day_kobo, 1234500);
      const after = await overview(as, sup);
      assert.equal(after.mode, 'shadow');
      assert.deepEqual([after.cap.day_kobo, after.cap.alert_pct], [1234500, 70]);
      const audit = (await admin.query("select action from public.audit_log where actor = $1 and action in ('moderator_mode', 'moderator_cap') order by created_at", [sup.userId])).rows.map((r) => r.action);
      assert.deepEqual(audit, ['moderator_mode', 'moderator_cap']);

      // put it back
      await call(sup, "select public.admin_set_moderator_mode($1, 'scenario check') as r", [before.mode]);
      await call(sup, 'select public.admin_set_moderator_cap($1, $2) as r', [before.cap.day_kobo ?? 1000000, before.cap.alert_pct ?? 80]);
    },
  },
  {
    name: 'migration 93 rolls back and applies again',
    async run({ admin }) {
      const { readFileSync } = await import('node:fs');
      const { join, dirname } = await import('node:path');
      const { fileURLToPath } = await import('node:url');
      const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
      const exists = async () => (await admin.query("select to_regprocedure('public.admin_moderator_overview()') as f")).rows[0].f !== null;
      await admin.query(readFileSync(join(repo, 'supabase', 'rollbacks', '20261211000093_admin_moderator_overview.down.sql'), 'utf8'));
      assert.equal(await exists(), false);
      await admin.query(readFileSync(join(repo, 'supabase', 'migrations', '20261211000093_admin_moderator_overview.sql'), 'utf8'));
      assert.equal(await exists(), true);
    },
  },
  {
    name: 'cleanup',
    async run({ admin }) {
      await admin.query("delete from public.catalog_versions where change_note = 'p144 moderator'");
      await admin.query("delete from public.catalog_drafts where category_slug like 'p144-%'");
      await admin.query("delete from public.catalog_service_rules where category_slug like 'p144-%'");
    },
  },
];
