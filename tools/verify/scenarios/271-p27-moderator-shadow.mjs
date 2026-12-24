import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { asUser, newUser, staffUser, svc } from '../p24x-fixtures.mjs';
import { reapplyLater } from '../p28-fixtures.mjs';
import { makeChat, send } from '../p23x-fixtures.mjs';

export const title = 'Moderator test mode: delivery unchanged, no text kept, errors recorded, super-admin switch, review marks';

const SECRET = 'I can come on Tuesday, the blue gate one';
const sqlFile = (dir, name) => readFileSync(new URL(`../../../supabase/${dir}/${name}`, import.meta.url), 'utf8');

const setMode = (admin, mode) =>
  admin.query("update public.app_settings set value = jsonb_build_object('mode', $1::text) where key = 'moderator.mode'", [mode]);
const resetState = (admin) =>
  admin.query(`update public.app_settings set value = '{"rules_only":false,"first_failure_at":null,"since":null,"last_probe_at":null}'::jsonb where key = 'moderator.state'`);
const verdict = async (admin, id) => (await admin.query('select * from public.moderation_verdicts where message_id = $1', [id])).rows[0];
const claim = async (as, id) => (await svc(as, 'select public.moderation_claim_pending($1, 20) as r', [id])).rows[0].r;
const stored = async (admin, id) =>
  (await admin.query('select body, status, filtered, flags, channel, sender_role from public.messages where id = $1', [id])).rows[0];
// Ids differ between any two sends; everything else must not.
const shape = (r) => ({
  ...JSON.parse(JSON.stringify(r).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'id')),
  seq: undefined,
  created_at: undefined,
});

async function chat(ctx) {
  await resetState(ctx.admin);
  return makeChat(ctx, { involvement: 'relay' });
}

export const tests = [
  {
    name: 'test mode delivers exactly what off delivers, and keeps no copy of the text',
    async run(ctx) {
      const { admin, as } = ctx;
      await setMode(admin, 'off');
      const a = await chat(ctx);
      const off = await send(as, a.vendor, a.conversationId, SECRET);
      assert.equal(await verdict(admin, off.message_id), undefined);
      await setMode(admin, 'shadow');
      const b = await chat(ctx);
      const on = await send(as, b.vendor, b.conversationId, SECRET);
      assert.deepEqual(shape(on), shape(off));
      assert.deepEqual(await stored(admin, on.message_id), await stored(admin, off.message_id));
      const queued = (await admin.query('select * from public.moderation_reviews where message_id = $1', [on.message_id])).rows[0];
      assert.equal(queued.state, 'shadow_pending');
      assert.equal(queued.held_body, null, 'no copy of the text');
      const [job] = await claim(as, on.message_id);
      assert.equal(job.body, SECRET, 'the checker still reads the delivered text');
      await svc(as, "select public.moderation_model_result($1, 'block', array['scam','anger'], 'model_block', 0.91, 'claude-sonnet-5-5')", [job.review_id]);
      const v = await verdict(admin, on.message_id);
      assert.deepEqual(
        [v.category, Number(v.score), v.mode, v.reason_code, v.model],
        ['scam', 0.91, 'shadow', 'model_block', 'claude-sonnet-5-5'],
      );
      assert.equal((await stored(admin, on.message_id)).status, 'received', 'a "block" verdict changes nothing');
    },
  },
  {
    name: 'the verdict table holds no text, and no checker row contains the message',
    async run({ admin }) {
      const columns = (await admin.query("select column_name from information_schema.columns where table_schema = 'public' and table_name = 'moderation_verdicts' order by 1")).rows.map((r) => r.column_name);
      assert.deepEqual(columns, ['category', 'created_at', 'message_id', 'mode', 'model', 'reason_code', 'score']);
      for (const table of ['moderation_verdicts', 'moderation_reviews', 'moderation_verdict_marks', 'audit_log']) {
        const hit = await admin.query(`select count(*)::int as n from public.${table} t where t::text ilike '%blue gate%'`);
        assert.equal(hit.rows[0].n, 0, table);
      }
    },
  },
  {
    name: 'a checker error, no answer, a checker outage or a broken queue still delivers, with a reason code',
    async run(ctx) {
      const { admin, as } = ctx;
      await setMode(admin, 'shadow');
      const x = await chat(ctx);
      const failed = await send(as, x.vendor, x.conversationId, 'Morning, see you at ten');
      const [job] = await claim(as, failed.message_id);
      await svc(as, "select public.moderation_model_failed($1, 'timeout', false)", [job.review_id]);
      assert.deepEqual([(await verdict(admin, failed.message_id)).category, (await verdict(admin, failed.message_id)).reason_code], ['error', 'timeout']);

      const silent = await send(as, x.vendor, x.conversationId, 'Still on for today');
      await admin.query("update public.moderation_reviews set created_at = created_at - interval '31 minutes' where message_id = $1", [silent.message_id]);
      await svc(as, 'select public.moderation_sweep()');
      assert.equal((await verdict(admin, silent.message_id)).reason_code, 'not_checked');

      await admin.query(`update public.app_settings set value = value || '{"rules_only": true}'::jsonb where key = 'moderator.state'`);
      const down = await send(as, x.vendor, x.conversationId, 'I am on my way');
      assert.equal((await verdict(admin, down.message_id)).reason_code, 'checker_down');
      await resetState(admin);

      await admin.query("alter table public.moderation_reviews add constraint p271_break check (mode_at_send <> 'shadow') not valid");
      try {
        const broken = await send(as, x.vendor, x.conversationId, 'Arrived at the estate');
        assert.equal(broken.ok, true);
        assert.equal((await stored(admin, broken.message_id)).status, 'received');
      } finally {
        await admin.query('alter table public.moderation_reviews drop constraint p271_break');
      }
    },
  },
  {
    name: 'only admin_super changes the mode, with a reason, and each change is audited',
    async run({ admin, as }) {
      await setMode(admin, 'off');
      const others = [await newUser(admin), await staffUser(admin, 'admin_operations'), await staffUser(admin, 'admin_support')];
      for (const who of others) {
        await assert.rejects(asUser(as, who, "select public.admin_set_moderator_mode('shadow', 'pilot test')"), /permission_denied/);
      }
      const boss = await staffUser(admin, 'admin_super');
      await assert.rejects(asUser(as, boss, "select public.admin_set_moderator_mode('shadow')"), /reason_required/);
      await asUser(as, boss, "select public.admin_set_moderator_mode('shadow', 'start the tester week')");
      const audit = (await admin.query("select payload from public.audit_log where action = 'moderator_mode' and actor = $1", [boss])).rows;
      assert.equal(audit.length, 1);
      assert.deepEqual(audit[0].payload, { mode: 'shadow', reason: 'start the tester week' });
      assert.equal((await svc(as, 'select public.moderator_configured_mode() as m')).rows[0].m, 'shadow');
    },
  },
  {
    name: 'review: counts, flagged list and marks with the reviewer; support and super only',
    async run({ admin, as }) {
      const support = await staffUser(admin, 'admin_support');
      for (const who of [await newUser(admin), await staffUser(admin, 'admin_operations')]) {
        await assert.rejects(asUser(as, who, 'select public.admin_moderation_review()'), /permission_denied/);
      }
      const read = async () => (await asUser(as, support, 'select public.admin_moderation_review() as r')).rows[0].r;
      const data = await read();
      const flagged = data.flagged.find((f) => f.category === 'scam');
      assert.ok(flagged && !('body' in flagged));
      assert.ok(data.daily.some((d) => d.category === 'scam' && d.count >= 1));
      const mark = async (id, value) => (await asUser(as, support, 'select public.admin_moderation_mark($1, $2) as r', [id, value])).rows[0].r;
      assert.equal((await mark(flagged.message_id, 'missed')).error, 'already_flagged');
      assert.equal((await mark(flagged.message_id, 'wrong')).ok, true);
      const error = (await admin.query("select message_id from public.moderation_verdicts where category = 'error' limit 1")).rows[0].message_id;
      assert.equal((await mark(error, 'correct')).error, 'not_flagged');
      assert.equal((await mark(error, 'missed')).ok, true);
      const after = await read();
      assert.deepEqual(after.rates.find((r) => r.category === 'scam'), { category: 'scam', correct: 0, wrong: 1 });
      assert.equal(after.totals.missed_last_7_days, 1);
      const who = (await admin.query('select reviewer from public.moderation_verdict_marks where message_id = $1', [flagged.message_id])).rows[0];
      assert.equal(who.reviewer, support);
      await setMode(admin, 'off');
    },
  },
  {
    name: 'the rollback removes the new tables and restores the old switch; the migration applies again',
    async run({ admin }) {
      const exists = async () => (await admin.query("select to_regclass('public.moderation_verdicts') is not null as e")).rows[0].e;
      await admin.query('begin');
      try {
        await admin.query(sqlFile('rollbacks', '20261211000213_moderator_shadow_review.down.sql'));
        assert.equal(await exists(), false);
        assert.equal((await admin.query("select to_regprocedure('public.admin_set_moderator_mode(text)') is not null as e")).rows[0].e, true);
        await admin.query(sqlFile('migrations', '20261211000213_moderator_shadow_review.sql'));
        await reapplyLater(admin, 221);
        assert.equal(await exists(), true);
      } finally {
        await admin.query('rollback');
      }
    },
  },
];
