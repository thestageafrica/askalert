/**
 * Scenario 137: the vendor's answer on WhatsApp to "Is this your account: NAME?". Yes activates the
 * account the worker made at resolve time; No throws it away; a different name goes to an admin on
 * Yes; a second tap does nothing more; nobody else can answer for the vendor.
 */
import assert from 'node:assert/strict';
import { JOB, fixedBookingInService, makeWorld } from '../p13x-fixtures.mjs';

export const title = 'WhatsApp bank confirm: yes, no, review, repeat and wrong person';

const q = (ctx, sql, params = []) => ctx.admin.query(sql, params);

async function setup(ctx) {
  const w = await makeWorld(ctx);
  const x = await fixedBookingInService(ctx, w, JOB);
  const v = x.vendor;
  await q(ctx, 'begin');
  await q(ctx, "select set_config('askalert.vendor_internal','on',true)");
  await q(ctx, "update public.vendor_profiles set identity_check_status = 'matched' where id = $1", [v.profileId]);
  await q(ctx, 'commit');
  return v;
}

async function check(ctx, v, match = 'match') {
  const id = (await q(ctx, 'select public.service_vendor_bank_record_check($1,$2,$3,$4,$5,$6,$7) as id',
    [v.profileId, '044', 'Test Bank', '4321', 'Ada Obi', match, match === 'match' ? 1 : 0.2])).rows[0].id;
  if (match === 'match') await q(ctx, 'select public.service_vendor_bank_pending_set($1,$2,$3)', [id, 'RS_wa_1', '9001']);
  return id;
}

const answer = async (ctx, user, id, yes) =>
  (await q(ctx, 'select public.service_vendor_bank_answer($1,$2,$3) as r', [user, id, yes])).rows[0].r;

export const tests = [
  {
    name: 'Yes activates the account that was made at resolve time and keeps only the last four digits',
    async run(ctx) {
      const v = await setup(ctx);
      const id = await check(ctx, v);
      const r = await answer(ctx, v.userId, id, true);
      assert.equal(r.status, 'confirmed');
      const p = (await q(ctx, 'select payout_status, flutterwave_subaccount_id from public.vendor_profiles where id = $1', [v.profileId])).rows[0];
      assert.equal(p.payout_status, 'verified');
      assert.equal(p.flutterwave_subaccount_id, 'RS_wa_1');
      const c = (await q(ctx, 'select pending_subaccount_ref, pending_beneficiary_ref from public.vendor_bank_checks where id = $1', [id])).rows[0];
      assert.equal(c.pending_subaccount_ref, null);
      assert.equal(c.pending_beneficiary_ref, null);
      assert.equal((await answer(ctx, v.userId, id, true)).status, 'confirmed', 'a second tap changes nothing');
    },
  },
  {
    name: 'No discards the check and the account is not activated',
    async run(ctx) {
      const v = await setup(ctx);
      const id = await check(ctx, v);
      assert.equal((await answer(ctx, v.userId, id, false)).status, 'discarded');
      const p = (await q(ctx, 'select flutterwave_subaccount_id from public.vendor_profiles where id = $1', [v.profileId])).rows[0];
      assert.notEqual(p.flutterwave_subaccount_id, 'RS_wa_1');
      assert.equal((await answer(ctx, v.userId, id, true)).status, 'expired', 'a discarded check cannot be revived');
    },
  },
  {
    name: 'a different name goes to an admin on Yes, and nobody else can answer for the vendor',
    async run(ctx) {
      const v = await setup(ctx);
      const id = await check(ctx, v, 'review');
      const stranger = (await q(ctx, 'select gen_random_uuid() as id')).rows[0].id;
      assert.equal((await answer(ctx, stranger, id, true)).status, 'not_found');
      assert.equal((await answer(ctx, v.userId, id, true)).status, 'pending_review');
      const s = (await q(ctx, 'select status from public.vendor_bank_checks where id = $1', [id])).rows[0].status;
      assert.equal(s, 'pending_review');
    },
  },
  {
    name: 'the bank and booking questions can be remembered between messages',
    async run(ctx) {
      const id = (await q(ctx, "insert into public.whatsapp_identities (phone_e164, phone_hash) values ('+2348000000137', 'hash-137') returning id")).rows[0].id;
      for (const kind of ['bank_input', 'booking_input']) {
        await q(ctx, 'delete from public.whatsapp_pending_actions where identity_id = $1', [id]);
        await q(ctx, "insert into public.whatsapp_pending_actions (identity_id, kind, payload, expires_at) values ($1, $2, '{}'::jsonb, now() + interval '30 minutes')", [id, kind]);
      }
      await assert.rejects(
        () => q(ctx, "insert into public.whatsapp_pending_actions (identity_id, kind, payload, expires_at) values ($1, 'nonsense', '{}'::jsonb, now() + interval '30 minutes') on conflict (identity_id) do update set kind = excluded.kind", [id]),
        /kind_check/,
      );
    },
  },
  {
    name: 'a vendor an admin passed (manual identity check) can add a payout account; a self-declared one cannot',
    async run(ctx) {
      const v = await setup(ctx);
      const ok = async (s) => {
        await q(ctx, 'begin');
        await q(ctx, "select set_config('askalert.vendor_internal','on',true)");
        await q(ctx, 'update public.vendor_profiles set identity_check_status = $2 where id = $1', [v.profileId, s]);
        await q(ctx, 'commit');
        return (await q(ctx, 'select public.service_vendor_bank_context($1) as r', [v.userId])).rows[0].r.identity_ok;
      };
      assert.equal(await ok('manual'), true);
      assert.equal(await ok('mismatch_final'), true);
      assert.equal(await ok('self_declared'), false);
      assert.equal(await ok('mismatch'), false);
    },
  },
  {
    name: 'cleanup: the catalog published for these tests is removed so later scenarios start from no catalog',
    async run(ctx) {
      await q(ctx, "delete from public.catalog_versions where change_note = 'p13x'");
      await q(ctx, "delete from public.catalog_drafts where category_slug like 'p13x-%'");
      await q(ctx, "delete from public.catalog_service_rules where category_slug like 'p13x-%'");
    },
  },
];
