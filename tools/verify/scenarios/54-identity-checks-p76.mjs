import assert from 'node:assert/strict';
import { startEdgeHarness } from '../edge-harness.mjs';
import {
  createAdmin,
  createVendor,
  review,
  run,
  setIdentitySwitch,
  signedIn,
  submit,
  tickAll,
} from '../helpers.mjs';

/** It needs settings and rows as the migrations made them. Earlier scenarios change those, and it then fails. */
export const ownDatabase = true;
export const title = 'Prompt 76: BytID identity checks hardening, rate limits, kill switch, sandbox guard';

export async function setup({ admin, as }) {
  const edge = await startEdgeHarness({ admin, as });
  return { edge };
}

export async function teardown({ edge }) {
  await edge?.stop();
}

async function setKillSwitch(admin, enabled) {
  await admin.query(
    `insert into public.app_settings (key, value)
     values ('verification.identity_kill_switch', $1::jsonb)
     on conflict (key) do update set value = excluded.value`,
    [JSON.stringify({ enabled })],
  );
}

async function arrangeVendor(ctx, { switchOn = true, killSwitch = false } = {}) {
  ctx.edge.bytid.reset();
  await setIdentitySwitch(ctx.admin, switchOn);
  await setKillSwitch(ctx.admin, killSwitch);
  return createVendor(ctx.admin, ctx.as);
}

export const tests = [
  {
    name: 'structured error taxonomy: bad/missing auth, oversized body, provider 400 vs 500',
    async run(ctx) {
      const { edge } = ctx;
      const v = await arrangeVendor(ctx);

      const noAuth = await edge.call({ body: { action: 'start' } });
      assert.equal(noAuth.status, 401);
      assert.deepEqual(noAuth.json, { error: 'not_signed_in' });

      const badAuth = await edge.call({ token: 'bogus-token', body: { action: 'start' } });
      assert.equal(badAuth.status, 401);
      assert.deepEqual(badAuth.json, { error: 'not_signed_in' });

      const hugeBody = await edge.call({
        userId: v.userId,
        body: JSON.stringify({ action: 'start', pad: 'x'.repeat(5000) }),
      });
      assert.equal(hugeBody.status, 413);
      assert.deepEqual(hugeBody.json, { error: 'body_too_large' });

      edge.bytid.state.createStatus = 400;
      const rejected = await edge.call({ userId: v.userId, body: { action: 'start' } });
      assert.equal(rejected.status, 502);
      assert.deepEqual(rejected.json, { error: 'provider_rejected' });

      edge.bytid.state.createStatus = 500;
      const unavailable = await edge.call({ userId: v.userId, body: { action: 'start' } });
      assert.equal(unavailable.status, 502);
      assert.deepEqual(unavailable.json, { error: 'provider_unavailable' });
    },
  },
  {
    name: 'env guard: sandbox key with BYTID_ENV=production fails with 503 env_mismatch',
    async run(ctx) {
      const badEdge = await startEdgeHarness({
        admin: ctx.admin,
        as: ctx.as,
        envOverrides: { BYTID_ENV: 'production', BYTID_API_KEY: 'uvk_test_fake_sandbox_key' },
      });
      try {
        const v = await arrangeVendor(ctx);
        const res = await badEdge.call({ userId: v.userId, body: { action: 'start' } });
        assert.equal(res.status, 503);
        assert.deepEqual(res.json, { error: 'env_mismatch' });
      } finally {
        await badEdge.stop();
      }
    },
  },
  {
    name: 'identity_checks persists attempt & verdict, records consent version, enforces RLS',
    async run(ctx) {
      const { admin, as, edge } = ctx;
      const v = await arrangeVendor(ctx);
      const other = await createVendor(admin, as);

      const started = await edge.call({
        userId: v.userId,
        body: { action: 'start', consentVersion: '2026-12-v1' },
      });
      assert.equal(started.status, 200);
      assert.equal(started.json.result, 'started');

      const checked = await edge.call({ userId: v.userId, body: { action: 'check' } });
      assert.equal(checked.status, 200);
      assert.deepEqual(checked.json, { result: 'matched' });

      // Vendor sees own row; other vendor sees 0 rows.
      const own = await as(signedIn(v.userId), (c) =>
        c.query('select environment, status, verdict from public.identity_checks where vendor_profile_id = $1', [
          v.profileId,
        ]),
      );
      assert.equal(own.rows.length, 1);
      assert.equal(own.rows[0].environment, 'sandbox');
      assert.equal(own.rows[0].status, 'passed');
      assert.equal(own.rows[0].verdict, 'matched');

      const stranger = await as(signedIn(other.userId), (c) =>
        c.query('select id from public.identity_checks where vendor_profile_id = $1', [v.profileId]),
      );
      assert.equal(stranger.rows.length, 0);

      // Consent version recorded on profile.
      const prof = await admin.query(
        'select identity_check_env, identity_consent_version, identity_consented_at from public.vendor_profiles where id = $1',
        [v.profileId],
      );
      assert.equal(prof.rows[0].identity_check_env, 'sandbox');
      assert.equal(prof.rows[0].identity_consent_version, '2026-12-v1');
      assert.ok(prof.rows[0].identity_consented_at);
    },
  },
  {
    name: 'rate limit: 6th start attempt in an hour returns 429 rate_limited without calling BytID',
    async run(ctx) {
      const { edge } = ctx;
      const v = await arrangeVendor(ctx);
      for (let i = 0; i < 5; i += 1) {
        const res = await edge.call({ userId: v.userId, body: { action: 'start' } });
        assert.equal(res.status, 200);
        assert.equal(res.json.result, 'started');
      }
      const beforeCalls = edge.bytid.requests.length;
      const sixth = await edge.call({ userId: v.userId, body: { action: 'start' } });
      assert.equal(sixth.status, 429);
      assert.deepEqual(sixth.json, { error: 'rate_limited' });
      assert.equal(edge.bytid.requests.length, beforeCalls);
    },
  },
  {
    name: 'kill switch routes vendor straight to manual review without calling BytID and alerts admins',
    async run(ctx) {
      const { admin, edge } = ctx;
      const v = await arrangeVendor(ctx, { switchOn: true, killSwitch: true });
      const res = await edge.call({ userId: v.userId, body: { action: 'start' } });
      assert.equal(res.status, 200);
      assert.deepEqual(res.json, { result: 'manual' });
      assert.equal(edge.bytid.requests.length, 0);

      const notif = await admin.query(
        "select count(*)::int as n from public.admin_notifications where type = 'system' and entity_id = $1",
        [v.profileId],
      );
      assert.ok(notif.rows[0].n >= 1);

      await setKillSwitch(admin, false);
    },
  },
  {
    name: 'sandbox match blocks admin_review_vendor(approve); admin_resolve_identity_check unblocks or resets',
    async run(ctx) {
      const { admin, as, edge } = ctx;
      const opsAdmin = await createAdmin(admin, 'admin_operations');
      const v = await arrangeVendor(ctx, { switchOn: true, killSwitch: false });

      // Complete sandbox liveness + face match.
      await edge.call({ userId: v.userId, body: { action: 'start' } });
      const checked = await edge.call({ userId: v.userId, body: { action: 'check' } });
      assert.deepEqual(checked.json, { result: 'matched' });

      // Submit profile and finish required checklist items.
      await submit(as, v.userId);
      const detail = await run(as, opsAdmin, 'select public.admin_get_vendor($1) as d', [v.profileId]);
      assert.equal(detail.rows[0].d.identity_check_env, 'sandbox');
      assert.ok(Array.isArray(detail.rows[0].d.identity_checks));
      assert.ok(detail.rows[0].d.identity_checks.length >= 1);

      await tickAll(as, opsAdmin, v.profileId);

      // Approving a sandbox-matched vendor must fail!
      await assert.rejects(
        () => review(as, opsAdmin, v.profileId, 'approve', { reason: 'looks good' }),
        /sandbox_identity_cannot_approve/,
      );

      // Admin marks manually verified (audited) -> now approve succeeds!
      await run(
        as,
        opsAdmin,
        "select public.admin_resolve_identity_check($1, 'mark_manual_verified', 'Verified ID photo and selfie manually')",
        [v.profileId],
      );
      const approved = await review(as, opsAdmin, v.profileId, 'approve', {
        reason: 'Verified manually',
      });
      assert.equal(approved.rows[0].r.status, 'approved');

      // Audit log recorded the resolution.
      const audit = await admin.query(
        "select count(*)::int as n from public.audit_log where action = 'vendor_identity_mark_manual_verified' and record_id = $1",
        [v.profileId],
      );
      assert.equal(audit.rows[0].n, 1);

      // Also verify reset_retry works on a second vendor.
      const v2 = await arrangeVendor(ctx);
      await edge.call({ userId: v2.userId, body: { action: 'start' } });
      await edge.call({ userId: v2.userId, body: { action: 'check' } });
      await run(
        as,
        opsAdmin,
        "select public.admin_resolve_identity_check($1, 'reset_retry', 'Reset sandbox run for live retry')",
        [v2.profileId],
      );
      const resetRow = await admin.query(
        'select identity_check_status, identity_check_env from public.vendor_profiles where id = $1',
        [v2.profileId],
      );
      assert.equal(resetRow.rows[0].identity_check_status, 'self_declared');
      assert.equal(resetRow.rows[0].identity_check_env, null);
    },
  },
];
