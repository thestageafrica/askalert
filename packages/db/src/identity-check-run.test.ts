import { describe, expect, it, vi } from 'vitest';
import {
  buildFaceMatchRequest,
  faceMatchPath,
  identityActionSchema,
  identityHold,
  MAX_IDENTITY_MISMATCHES,
  runVendorIdentityCheck,
  startVendorLivenessCheck,
  type FaceMatchCall,
  type IdentityCheckDeps,
  type IdentityCheckInputs,
  type IdentityState,
  type LivenessStatus,
  type LivenessStartCall,
} from './identity-check-run';

const VENDOR = '11111111-1111-4111-8111-111111111111';
const REDIRECT = 'https://www.askalert.com/vendor/onboarding/?identity=done';
const INPUTS: IdentityCheckInputs = {
  kind: 'nin',
  idNumber: '22212345678',
  livenessSessionId: '5f1d9c2a-3b7e-4c0d-8a6f-2e9b1c4d7a30',
};

function matchedBody(status: string) {
  return { success: true, data: { status: 'verified', face_match: { status, score: 90, liveness: 'passed' } } };
}

type Overrides = Partial<IdentityCheckDeps> & {
  call?: FaceMatchCall;
  liveness?: LivenessStatus;
  start?: LivenessStartCall;
  /** What the server already knows. Defaults to a vendor with no checks yet. */
  known?: IdentityState;
  /** The mismatch count the database returns after the verdict is stored. */
  mismatchesAfter?: number;
};

const FRESH: IdentityState = { status: 'self_declared', mismatches: 0, hasIdNumber: true };

function makeDeps(overrides: Overrides = {}) {
  const faceMatch = vi.fn(async () => overrides.call ?? { ok: true as const, body: matchedBody('matched') });
  const recordVerdict = vi.fn(async () => overrides.mismatchesAfter ?? 0);
  const createLiveness = vi.fn(
    async () => overrides.start ?? { ok: true as const, sessionId: INPUTS.livenessSessionId, url: 'https://verify.example/x' },
  );
  const recordLivenessSession = vi.fn(async () => undefined);
  const livenessStatus = vi.fn(async () => overrides.liveness ?? ('passed' as const));
  const deps: IdentityCheckDeps = {
    checkEnabled: overrides.checkEnabled ?? (async () => true),
    state: async () => overrides.known ?? FRESH,
    loadInputs: overrides.loadInputs ?? (async () => INPUTS),
    livenessStatus,
    faceMatch,
    createLiveness,
    recordLivenessSession,
    recordVerdict,
    newReference: overrides.newReference ?? (() => 'ref-1'),
  };
  return { deps, faceMatch, recordVerdict, createLiveness, recordLivenessSession, livenessStatus };
}

describe('faceMatchPath', () => {
  it('uses the NIN or BVN face-match path', () => {
    expect(faceMatchPath('nin')).toBe('/identity/nin/face-match');
    expect(faceMatchPath('bvn')).toBe('/identity/bvn/face-match');
  });
});

describe('buildFaceMatchRequest', () => {
  it('sends the ID number, the passed liveness session and a reference', () => {
    expect(buildFaceMatchRequest(INPUTS, 'ref-9')).toEqual({
      path: '/identity/nin/face-match',
      body: {
        id_number: '22212345678',
        liveness_session_id: INPUTS.livenessSessionId,
        reference: 'ref-9',
      },
    });
  });

  it('never sends a selfie, a name or a date of birth', () => {
    const body = buildFaceMatchRequest(INPUTS, 'ref-9').body;
    expect(Object.keys(body).sort()).toEqual(['id_number', 'liveness_session_id', 'reference']);
  });
});

describe('startVendorLivenessCheck', () => {
  it('does nothing when the check is switched off', async () => {
    const { deps, createLiveness, recordLivenessSession } = makeDeps({ checkEnabled: async () => false });
    expect(await startVendorLivenessCheck(deps, VENDOR, REDIRECT)).toEqual({ result: 'skipped' });
    expect(createLiveness).not.toHaveBeenCalled();
    expect(recordLivenessSession).not.toHaveBeenCalled();
  });

  it('never creates a second liveness session for a vendor who has passed', async () => {
    const { deps, createLiveness, recordLivenessSession } = makeDeps({
      known: { status: 'matched', mismatches: 0, hasIdNumber: true },
    });
    expect(await startVendorLivenessCheck(deps, VENDOR, REDIRECT)).toEqual({ result: 'already_matched' });
    expect(createLiveness).not.toHaveBeenCalled();
    expect(recordLivenessSession).not.toHaveBeenCalled();
  });

  it('does not open a paid camera check until an ID number is saved', async () => {
    const { deps, createLiveness, recordLivenessSession } = makeDeps({
      known: { status: 'self_declared', mismatches: 0, hasIdNumber: false },
    });
    expect(await startVendorLivenessCheck(deps, VENDOR, REDIRECT)).toEqual({ result: 'no_inputs' });
    expect(createLiveness).not.toHaveBeenCalled();
    expect(recordLivenessSession).not.toHaveBeenCalled();
  });

  it('lets a vendor start again after one mismatch', async () => {
    const { deps, createLiveness } = makeDeps({ known: { status: 'mismatch', mismatches: 1, hasIdNumber: true } });
    expect(await startVendorLivenessCheck(deps, VENDOR, REDIRECT)).toMatchObject({ result: 'started' });
    expect(createLiveness).toHaveBeenCalledTimes(1);
  });

  it('stops a third try. After two mismatches an admin decides', async () => {
    const { deps, createLiveness, recordLivenessSession } = makeDeps({
      known: { status: 'mismatch_final', mismatches: MAX_IDENTITY_MISMATCHES, hasIdNumber: true },
    });
    expect(await startVendorLivenessCheck(deps, VENDOR, REDIRECT)).toEqual({ result: 'retries_used' });
    expect(createLiveness).not.toHaveBeenCalled();
    expect(recordLivenessSession).not.toHaveBeenCalled();
  });

  it('returns the hosted URL and remembers the session', async () => {
    const { deps, createLiveness, recordLivenessSession } = makeDeps();
    expect(await startVendorLivenessCheck(deps, VENDOR, REDIRECT)).toEqual({
      result: 'started',
      url: 'https://verify.example/x',
    });
    expect(createLiveness).toHaveBeenCalledWith({ reference: 'ref-1', redirectUrl: REDIRECT });
    expect(recordLivenessSession).toHaveBeenCalledWith(VENDOR, INPUTS.livenessSessionId, {
      reference: 'ref-1',
      consentVersion: undefined,
    });
  });

  it('reports the provider as unavailable and remembers nothing', async () => {
    const { deps, recordLivenessSession } = makeDeps({ start: { ok: false, reason: 'timeout' } });
    expect(await startVendorLivenessCheck(deps, VENDOR, REDIRECT)).toEqual({ result: 'provider_unavailable' });
    expect(recordLivenessSession).not.toHaveBeenCalled();
  });
});

describe('runVendorIdentityCheck', () => {
  it('does nothing when the check is switched off', async () => {
    const { deps, faceMatch, recordVerdict, livenessStatus } = makeDeps({ checkEnabled: async () => false });
    expect(await runVendorIdentityCheck(deps, VENDOR)).toEqual({ result: 'skipped' });
    expect(livenessStatus).not.toHaveBeenCalled();
    expect(faceMatch).not.toHaveBeenCalled();
    expect(recordVerdict).not.toHaveBeenCalled();
  });

  it('never runs a second paid face match for a vendor who has passed', async () => {
    const { deps, faceMatch, recordVerdict, livenessStatus } = makeDeps({
      known: { status: 'matched', mismatches: 0, hasIdNumber: true },
    });
    expect(await runVendorIdentityCheck(deps, VENDOR)).toEqual({ result: 'already_matched' });
    expect(livenessStatus).not.toHaveBeenCalled();
    expect(faceMatch).not.toHaveBeenCalled();
    expect(recordVerdict).not.toHaveBeenCalled();
  });

  it('never runs a paid face match once both tries are used', async () => {
    const { deps, faceMatch, recordVerdict } = makeDeps({
      known: { status: 'mismatch_final', mismatches: MAX_IDENTITY_MISMATCHES, hasIdNumber: true },
    });
    expect(await runVendorIdentityCheck(deps, VENDOR)).toEqual({ result: 'retries_used' });
    expect(faceMatch).not.toHaveBeenCalled();
    expect(recordVerdict).not.toHaveBeenCalled();
  });

  it('stops when the vendor has no ID number or liveness session yet', async () => {
    const { deps, faceMatch, recordVerdict } = makeDeps({ loadInputs: async () => null });
    expect(await runVendorIdentityCheck(deps, VENDOR)).toEqual({ result: 'no_inputs' });
    expect(faceMatch).not.toHaveBeenCalled();
    expect(recordVerdict).not.toHaveBeenCalled();
  });

  it('does not run a face match while the liveness check is still pending', async () => {
    for (const liveness of ['pending', 'unknown'] as const) {
      const { deps, faceMatch, recordVerdict } = makeDeps({ liveness });
      expect(await runVendorIdentityCheck(deps, VENDOR)).toEqual({ result: 'liveness_pending' });
      expect(faceMatch).not.toHaveBeenCalled();
      expect(recordVerdict).not.toHaveBeenCalled();
    }
  });

  it('asks the vendor to try again when liveness failed or expired', async () => {
    for (const liveness of ['failed', 'expired'] as const) {
      const { deps, faceMatch, recordVerdict } = makeDeps({ liveness });
      expect(await runVendorIdentityCheck(deps, VENDOR)).toEqual({ result: 'liveness_failed' });
      expect(faceMatch).not.toHaveBeenCalled();
      expect(recordVerdict).not.toHaveBeenCalled();
    }
  });

  it('records matched when the face matches a passed liveness session', async () => {
    const { deps, recordVerdict, faceMatch } = makeDeps();
    expect(await runVendorIdentityCheck(deps, VENDOR)).toEqual({ result: 'matched' });
    expect(recordVerdict).toHaveBeenCalledWith(VENDOR, 'matched', expect.objectContaining({ sessionId: INPUTS.livenessSessionId }));
    expect(faceMatch.mock.calls[0]?.[0]).toMatchObject({
      body: { liveness_session_id: INPUTS.livenessSessionId },
    });
  });

  it('offers one retry after the first mismatch', async () => {
    const { deps, recordVerdict } = makeDeps({
      call: { ok: true, body: matchedBody('not_matched') },
      mismatchesAfter: 1,
    });
    expect(await runVendorIdentityCheck(deps, VENDOR)).toEqual({ result: 'mismatch_retry' });
    expect(recordVerdict).toHaveBeenCalledWith(VENDOR, 'mismatch', expect.objectContaining({ sessionId: INPUTS.livenessSessionId }));
  });

  it('hands the vendor to an admin after the second mismatch', async () => {
    const { deps, recordVerdict } = makeDeps({
      known: { status: 'mismatch', mismatches: 1, hasIdNumber: true },
      call: { ok: true, body: matchedBody('not_matched') },
      mismatchesAfter: MAX_IDENTITY_MISMATCHES,
    });
    expect(await runVendorIdentityCheck(deps, VENDOR)).toEqual({ result: 'mismatch' });
    expect(recordVerdict).toHaveBeenCalledWith(VENDOR, 'mismatch', expect.objectContaining({ sessionId: INPUTS.livenessSessionId }));
  });

  it('lets a vendor who mismatched once pass on the retry', async () => {
    const { deps, recordVerdict } = makeDeps({ known: { status: 'mismatch', mismatches: 1, hasIdNumber: true } });
    expect(await runVendorIdentityCheck(deps, VENDOR)).toEqual({ result: 'matched' });
    expect(recordVerdict).toHaveBeenCalledWith(VENDOR, 'matched', expect.objectContaining({ sessionId: INPUTS.livenessSessionId }));
  });

  it('records manual when the provider returns an error, times out or cannot be reached', async () => {
    for (const reason of ['http_error', 'timeout', 'network_error'] as const) {
      const { deps, recordVerdict } = makeDeps({ call: { ok: false, reason } });
      expect(await runVendorIdentityCheck(deps, VENDOR)).toEqual({ result: 'manual' });
      expect(recordVerdict).toHaveBeenLastCalledWith(
        VENDOR,
        'manual',
        expect.objectContaining({ sessionId: INPUTS.livenessSessionId, errorCode: reason }),
      );
    }
  });

  it('uses a new reference for each face match', async () => {
    let n = 0;
    const { deps, faceMatch } = makeDeps({ newReference: () => `ref-${++n}` });
    await runVendorIdentityCheck(deps, VENDOR);
    await runVendorIdentityCheck(deps, VENDOR);
    const refs = faceMatch.mock.calls.map((call) => (call[0] as { body: { reference: string } }).body.reference);
    expect(refs).toEqual(['ref-1', 'ref-2']);
  });

  it('returns only the result word, never the provider body', async () => {
    const { deps } = makeDeps({
      call: {
        ok: true,
        body: {
          success: true,
          data: { status: 'verified', face_match: { status: 'matched' }, data: { first_name: 'ADAEZE', photo: 'base64' } },
        },
      },
    });
    const result = await runVendorIdentityCheck(deps, VENDOR);
    expect(JSON.stringify(result)).not.toMatch(/ADAEZE|base64/);
    expect(Object.keys(result)).toEqual(['result']);
  });
});

describe('identityHold', () => {
  it('lets a new vendor, a manual result and one mismatch go on', () => {
    expect(identityHold({ status: 'self_declared', mismatches: 0, hasIdNumber: true })).toBeNull();
    expect(identityHold({ status: 'manual', mismatches: 0, hasIdNumber: true })).toBeNull();
    expect(identityHold({ status: 'mismatch', mismatches: 1, hasIdNumber: true })).toBeNull();
  });

  it('stops a vendor who has passed', () => {
    expect(identityHold({ status: 'matched', mismatches: 0, hasIdNumber: true })).toBe('already_matched');
  });

  it('stops a vendor with no tries left', () => {
    expect(identityHold({ status: 'mismatch_final', mismatches: 2, hasIdNumber: true })).toBe('retries_used');
    expect(identityHold({ status: 'mismatch', mismatches: 5, hasIdNumber: true })).toBe('retries_used');
    // The saved status alone is enough, even if the counter is not at hand.
    expect(identityHold({ status: 'mismatch_final', mismatches: 0, hasIdNumber: true })).toBe('retries_used');
  });

  it('allows exactly one retry', () => {
    expect(MAX_IDENTITY_MISMATCHES).toBe(2);
  });
});

describe('identityActionSchema', () => {
  it('accepts start (with optional consentVersion) and check', () => {
    expect(identityActionSchema.safeParse({ action: 'start' }).success).toBe(true);
    expect(identityActionSchema.safeParse({ action: 'start', consentVersion: '2026-12-v1' }).success).toBe(true);
    expect(identityActionSchema.safeParse({ action: 'check' }).success).toBe(true);
  });

  it('rejects anything else', () => {
    expect(identityActionSchema.safeParse({ action: 'delete' }).success).toBe(false);
    expect(identityActionSchema.safeParse({}).success).toBe(false);
    expect(identityActionSchema.safeParse(null).success).toBe(false);
  });
});

describe('Prompt 76 hardening (kill switch, rate limit, cost cap, provider_rejected)', () => {
  it('routes straight to manual when kill switch is on without calling BytID', async () => {
    const { deps, createLiveness, recordVerdict } = makeDeps();
    deps.killSwitchEnabled = vi.fn().mockResolvedValue(true);
    expect(await startVendorLivenessCheck(deps, VENDOR, REDIRECT)).toEqual({ result: 'manual' });
    expect(createLiveness).not.toHaveBeenCalled();
    expect(recordVerdict).toHaveBeenCalledWith(VENDOR, 'manual', { errorCode: 'kill_switch' });
  });

  it('enforces hourly, daily, and lifetime caps before calling BytID', async () => {
    const { deps, createLiveness } = makeDeps();
    deps.quota = vi.fn().mockResolvedValue({ hourCount: 5, dayCount: 5, lifetimeCount: 5 });
    expect(await startVendorLivenessCheck(deps, VENDOR, REDIRECT)).toEqual({ result: 'rate_limited' });
    expect(createLiveness).not.toHaveBeenCalled();

    deps.quota = vi.fn().mockResolvedValue({ hourCount: 1, dayCount: 1, lifetimeCount: 20 });
    expect(await startVendorLivenessCheck(deps, VENDOR, REDIRECT)).toEqual({ result: 'cost_cap_reached' });
    expect(createLiveness).not.toHaveBeenCalled();
  });

  it('returns provider_rejected separately from provider_unavailable', async () => {
    const { deps } = makeDeps({ start: { ok: false, reason: 'rejected' } });
    expect(await startVendorLivenessCheck(deps, VENDOR, REDIRECT)).toEqual({ result: 'provider_rejected' });
  });
});
