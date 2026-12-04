import assert from 'node:assert/strict';
import { APP_ORIGIN, BYTID_TEST_KEY, startEdgeHarness } from '../edge-harness.mjs';
import { createVendor, NIN, profileRow, setIdentitySwitch, setLocked } from '../helpers.mjs';

export const title = 'Edge Function vendor-identity-check: the real file under Deno, the real database';

export async function setup(ctx) {
  return { edge: await startEdgeHarness(ctx) };
}

export async function teardown({ edge }) {
  await edge?.stop();
}

/** Fresh vendor and a clean fake Bytid. */
async function arrange({ admin, as, edge }, options = {}) {
  edge.bytid.reset();
  await setIdentitySwitch(admin, options.switchOn ?? true);
  return createVendor(admin, as, options);
}

const livenessRow = async (admin, profileId) =>
  (await admin.query('select session_id, mismatches from private.vendor_identity_liveness where vendor_profile_id = $1', [profileId]))
    .rows[0];

export const tests = [
  // --- Request handling -------------------------------------------------------
  {
    name: 'OPTIONS answers with the vendor app origin and Supabase SDK headers',
    async run({ edge }) {
      const res = await edge.call({ method: 'OPTIONS' });
      assert.equal(res.status, 204);
      assert.equal(res.headers.get('access-control-allow-origin'), APP_ORIGIN);
      const allowedHeaders = (res.headers.get('access-control-allow-headers') ?? '').toLowerCase();
      assert.ok(allowedHeaders.includes('apikey'), 'apikey must be allowed for supabase.functions.invoke');
      assert.ok(allowedHeaders.includes('x-client-info'), 'x-client-info must be allowed for supabase.functions.invoke');
    },
  },
  {
    name: 'GET is refused, a missing or unknown token is refused, a bad body is refused',
    async run(ctx) {
      const { edge } = ctx;
      assert.equal((await edge.call({ method: 'GET', userId: 'x' })).status, 405);
      assert.equal((await edge.call({ body: { action: 'start' } })).status, 401);
      assert.equal((await edge.call({ token: 'not-a-real-token', body: { action: 'start' } })).status, 401);
      const v = await arrange(ctx);
      assert.equal((await edge.call({ userId: v.userId, body: { action: 'wipe' } })).status, 400);
      assert.equal((await edge.call({ userId: v.userId, body: 'not json' })).status, 400);
      assert.equal(edge.bytid.requests.length, 0, 'bad requests must never reach Bytid');
    },
  },
  {
    name: 'a user with no vendor profile gets no_profile and Bytid is not called',
    async run(ctx) {
      const { admin, edge } = ctx;
      edge.bytid.reset();
      const userId = crypto.randomUUID();
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [userId, `${userId}@verify.test`]);
      const res = await edge.call({ userId, body: { action: 'start' } });
      assert.equal(res.status, 404);
      assert.equal(edge.bytid.requests.length, 0);
    },
  },
  {
    name: 'a submitted profile gets not_ready and Bytid is not called',
    async run(ctx) {
      const { edge } = ctx;
      const v = await arrange(ctx, { status: 'pending_review' });
      const res = await edge.call({ userId: v.userId, body: { action: 'start' } });
      assert.equal(res.status, 409);
      assert.equal(edge.bytid.requests.length, 0);
    },
  },

  // --- start ------------------------------------------------------------------
  {
    name: 'start (switch ON): creates a session, returns the hosted https link, saves the session',
    async run(ctx) {
      const { admin, edge } = ctx;
      const v = await arrange(ctx);
      const res = await edge.call({ userId: v.userId, body: { action: 'start' } });
      assert.equal(res.status, 200);
      assert.equal(res.json.result, 'started');
      assert.match(res.json.url, /^https:\/\/liveness\.bytid\.test\/s\/\d+$/);

      const [create] = edge.bytid.requests;
      assert.equal(create.path, '/liveness/sessions');
      assert.equal(create.authorised, true);
      assert.equal(create.body.redirect_url, `${APP_ORIGIN}/vendor/onboarding/?identity=done`);
      assert.deepEqual(Object.keys(create.body).sort(), ['redirect_url', 'reference']);
      assert.ok(!JSON.stringify(create.body).includes(NIN), 'the ID number must not go to the liveness call');

      assert.match((await livenessRow(admin, v.profileId)).session_id, /^sess-\d+$/);
    },
  },
  {
    name: 'start (switch OFF): skipped, nothing is created or charged',
    async run(ctx) {
      const { edge } = ctx;
      const v = await arrange(ctx, { switchOn: false });
      const res = await edge.call({ userId: v.userId, body: { action: 'start' } });
      assert.deepEqual(res.json, { result: 'skipped' });
      assert.equal(edge.bytid.requests.length, 0);
    },
  },
  {
    name: 'start with no ID number saved: no_inputs, nothing is created or charged',
    async run(ctx) {
      const { admin, edge } = ctx;
      const v = await arrange(ctx);
      await admin.query('delete from private.vendor_identity_numbers where vendor_profile_id = $1', [v.profileId]);
      const res = await edge.call({ userId: v.userId, body: { action: 'start' } });
      assert.deepEqual(res.json, { result: 'no_inputs' });
      assert.equal(edge.bytid.requests.length, 0);
    },
  },
  {
    name: 'start after a pass: already_matched, no new session',
    async run(ctx) {
      const { edge } = ctx;
      const v = await arrange(ctx, { identityStatus: 'matched' });
      const res = await edge.call({ userId: v.userId, body: { action: 'start' } });
      assert.deepEqual(res.json, { result: 'already_matched' });
      assert.equal(edge.bytid.requests.length, 0);
    },
  },
  {
    name: 'a needs_info or rejected vendor can still do the check',
    async run(ctx) {
      const { edge } = ctx;
      for (const status of ['needs_info', 'rejected']) {
        const v = await arrange(ctx, { status });
        const res = await edge.call({ userId: v.userId, body: { action: 'start' } });
        assert.equal(res.json.result, 'started', status);
      }
    },
  },
  {
    name: 'start when Bytid is down: 502 provider_unavailable and no session is saved',
    async run(ctx) {
      const { admin, edge } = ctx;
      const v = await arrange(ctx);
      edge.bytid.state.createStatus = 500;
      const res = await edge.call({ userId: v.userId, body: { action: 'start' } });
      assert.equal(res.status, 502);
      assert.deepEqual(res.json, { error: 'provider_unavailable' });
      assert.equal(await livenessRow(admin, v.profileId), undefined, 'no session may be saved');
      assert.equal((await profileRow(admin, v.profileId)).identity_check_status, 'self_declared');
    },
  },

  // --- check ------------------------------------------------------------------
  {
    name: 'check: passed liveness and a face match saves matched, and sends only the allowed fields',
    async run(ctx) {
      const { admin, edge } = ctx;
      const v = await arrange(ctx);
      await edge.call({ userId: v.userId, body: { action: 'start' } });
      edge.bytid.requests.length = 0;

      const res = await edge.call({ userId: v.userId, body: { action: 'check' } });
      assert.deepEqual(res.json, { result: 'matched' });
      assert.equal((await profileRow(admin, v.profileId)).identity_check_status, 'matched');

      const match = edge.bytid.requests.find((r) => r.path === '/identity/nin/face-match');
      assert.ok(match, 'a face match call was made');
      assert.deepEqual(Object.keys(match.body).sort(), ['id_number', 'liveness_session_id', 'reference']);
      assert.equal(match.body.id_number, NIN);
      assert.match(match.body.liveness_session_id, /^sess-\d+$/);
      assert.equal(edge.bytid.requests.filter((r) => r.path === '/identity/nin/face-match').length, 1);
    },
  },
  {
    name: 'check while liveness is pending: liveness_pending, no face match, nothing saved',
    async run(ctx) {
      const { admin, edge } = ctx;
      const v = await arrange(ctx);
      await edge.call({ userId: v.userId, body: { action: 'start' } });
      edge.bytid.state.liveness = 'pending';
      edge.bytid.requests.length = 0;
      const res = await edge.call({ userId: v.userId, body: { action: 'check' } });
      assert.deepEqual(res.json, { result: 'liveness_pending' });
      assert.ok(!edge.bytid.requests.some((r) => r.path.includes('face-match')));
      assert.equal((await profileRow(admin, v.profileId)).identity_check_status, 'self_declared');
    },
  },
  {
    name: 'check after a failed or already-used liveness session: liveness_failed, no face match',
    async run(ctx) {
      const { edge } = ctx;
      const v = await arrange(ctx);
      await edge.call({ userId: v.userId, body: { action: 'start' } });
      edge.bytid.state.liveness = 'failed';
      assert.deepEqual((await edge.call({ userId: v.userId, body: { action: 'check' } })).json, { result: 'liveness_failed' });
      edge.bytid.state.liveness = 'passed';
      edge.bytid.state.usable = false;
      assert.deepEqual((await edge.call({ userId: v.userId, body: { action: 'check' } })).json, { result: 'liveness_failed' });
      assert.ok(!edge.bytid.requests.some((r) => r.path.includes('face-match')));
    },
  },
  {
    name: 'check without starting first: no_inputs and Bytid is not called',
    async run(ctx) {
      const { edge } = ctx;
      const v = await arrange(ctx);
      const res = await edge.call({ userId: v.userId, body: { action: 'check' } });
      assert.deepEqual(res.json, { result: 'no_inputs' });
      assert.equal(edge.bytid.requests.length, 0);
    },
  },
  {
    name: 'one retry, then an admin: mismatch_retry, then mismatch, then retries_used with no new session',
    async run(ctx) {
      const { admin, edge } = ctx;
      const v = await arrange(ctx);
      edge.bytid.state.faceMatch = 'not_matched';

      await edge.call({ userId: v.userId, body: { action: 'start' } });
      assert.deepEqual((await edge.call({ userId: v.userId, body: { action: 'check' } })).json, { result: 'mismatch_retry' });
      assert.equal((await profileRow(admin, v.profileId)).identity_check_status, 'mismatch');
      assert.equal((await profileRow(admin, v.profileId)).status, 'draft');

      const retry = await edge.call({ userId: v.userId, body: { action: 'start' } });
      assert.equal(retry.json.result, 'started', 'one retry is allowed');
      assert.deepEqual((await edge.call({ userId: v.userId, body: { action: 'check' } })).json, { result: 'mismatch' });
      assert.equal((await profileRow(admin, v.profileId)).identity_check_status, 'mismatch_final');
      assert.equal((await livenessRow(admin, v.profileId)).mismatches, 2);

      edge.bytid.requests.length = 0;
      const third = await edge.call({ userId: v.userId, body: { action: 'start' } });
      assert.deepEqual(third.json, { result: 'retries_used' });
      assert.deepEqual((await edge.call({ userId: v.userId, body: { action: 'check' } })).json, { result: 'retries_used' });
      assert.equal(edge.bytid.requests.length, 0, 'no third session and no third charge');
    },
  },
  {
    name: 'a provider error is not a verdict: the check is left for an admin (manual)',
    async run(ctx) {
      const { admin, edge } = ctx;
      const v = await arrange(ctx);
      await edge.call({ userId: v.userId, body: { action: 'start' } });
      edge.bytid.state.faceMatch = 'error';
      const res = await edge.call({ userId: v.userId, body: { action: 'check' } });
      assert.deepEqual(res.json, { result: 'manual' });
      assert.equal((await profileRow(admin, v.profileId)).identity_check_status, 'manual');
    },
  },
  {
    name: 'an unverified provider reply is left for an admin (manual)',
    async run(ctx) {
      const { admin, edge } = ctx;
      const v = await arrange(ctx);
      await edge.call({ userId: v.userId, body: { action: 'start' } });
      edge.bytid.state.faceMatch = 'unverified';
      assert.deepEqual((await edge.call({ userId: v.userId, body: { action: 'check' } })).json, { result: 'manual' });
      assert.equal((await profileRow(admin, v.profileId)).identity_check_status, 'manual');
    },
  },
  {
    name: 'a repeated check after a pass never runs a second face match',
    async run(ctx) {
      const { edge } = ctx;
      const v = await arrange(ctx);
      await edge.call({ userId: v.userId, body: { action: 'start' } });
      await edge.call({ userId: v.userId, body: { action: 'check' } });
      edge.bytid.requests.length = 0;
      const again = await edge.call({ userId: v.userId, body: { action: 'check' } });
      assert.deepEqual(again.json, { result: 'already_matched' });
      assert.equal(edge.bytid.requests.length, 0);
    },
  },
  {
    name: 'check (switch OFF): skipped, Bytid is not called',
    async run(ctx) {
      const { edge } = ctx;
      const v = await arrange(ctx, { switchOn: false });
      const res = await edge.call({ userId: v.userId, body: { action: 'check' } });
      assert.deepEqual(res.json, { result: 'skipped' });
      assert.equal(edge.bytid.requests.length, 0);
    },
  },
  {
    name: 'a vendor cannot check another vendor: the function only ever uses the caller’s own profile',
    async run(ctx) {
      const { admin, edge } = ctx;
      const mine = await arrange(ctx);
      const other = await createVendor(admin, ctx.as);
      await edge.call({ userId: other.userId, body: { action: 'start' } });
      await edge.call({ userId: mine.userId, body: { action: 'start' } });
      await edge.call({ userId: mine.userId, body: { action: 'check' } });
      assert.equal((await profileRow(admin, mine.profileId)).identity_check_status, 'matched');
      assert.equal((await profileRow(admin, other.profileId)).identity_check_status, 'self_declared');
    },
  },
  {
    name: 'the whole flow lets the vendor submit: start, check, then submit succeeds',
    async run(ctx) {
      const { admin, as, edge } = ctx;
      const v = await arrange(ctx);
      await assertRejectsSubmit(as, v.userId);
      await edge.call({ userId: v.userId, body: { action: 'start' } });
      await edge.call({ userId: v.userId, body: { action: 'check' } });
      await as({ role: 'authenticated', sub: v.userId }, (c) => c.query('select public.submit_vendor_profile()'));
      assert.equal((await profileRow(admin, v.profileId)).status, 'pending_review');
      await setLocked(admin, "update public.vendor_profiles set status = 'draft' where id = $1", [v.profileId]);
    },
  },

  // --- What the function prints ----------------------------------------------
  {
    name: 'the function never prints the ID number, the key, a token or a liveness link',
    async run({ edge, admin }) {
      const logs = edge.logs();
      for (const secret of [NIN, BYTID_TEST_KEY, 'liveness.bytid.test', 'tok-']) {
        assert.ok(!logs.includes(secret), `the logs must not contain "${secret}"`);
      }
      void admin;
    },
  },
];

async function assertRejectsSubmit(as, userId) {
  await assert.rejects(
    as({ role: 'authenticated', sub: userId }, (c) => c.query('select public.submit_vendor_profile()')),
    /incomplete:face_check/,
  );
}
