import { z } from 'zod';
import {
  bytidFaceMatchScores,
  bytidFaceMatchVerdict,
  type IdentityVerdict,
  type LivenessStatus,
} from './identity-provider';

// The Edge Function reads provider replies through the bundle, so these are exported from here.
export {
  bytidFaceMatchScores,
  bytidFaceMatchVerdict,
  bytidLivenessSession,
  bytidLivenessStatus,
  validateBytidEnvironment,
  type BytidEnvironment,
} from './identity-provider';

/**
 * Vendor identity check (Prompts 71 and 76) with Bytid liveness.
 *
 * Two actions, both run by the Edge Function with its own network and storage calls:
 * - start: create a Bytid liveness session and send the vendor to its hosted camera page.
 * - check: once the session has passed, run one face match with liveness_session_id,
 *   store only the verdict and safe numeric scores, and return only the result word.
 *
 * Data rules:
 * - No name, date of birth or selfie is sent. The face match uses the face that passed liveness.
 * - Only the verdict and safe score numbers are stored. The provider body is never returned or logged.
 */

export const IDENTITY_CONSENT_VERSION = '2026-12-v1';

export const IDENTITY_LIMITS = {
  maxPerHour: 5,
  maxPerDay: 10,
  maxLifetime: 20,
} as const;

export const identityActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('start'),
    consentVersion: z.string().trim().min(1).max(40).optional(),
  }),
  z.object({ action: z.literal('check') }),
]);
export type IdentityAction = z.infer<typeof identityActionSchema>['action'];

export type IdentityKind = 'nin' | 'bvn';

export type IdentityCheckInputs = {
  kind: IdentityKind;
  idNumber: string;
  livenessSessionId: string;
};

export type FaceMatchCall =
  | { ok: true; body: unknown }
  | { ok: false; reason: 'http_error' | 'rejected' | 'network_error' | 'timeout' };

export type LivenessStartCall =
  | { ok: true; sessionId: string; url: string }
  | { ok: false; reason: 'http_error' | 'rejected' | 'network_error' | 'timeout' | 'bad_response' };

export type IdentityQuota = {
  hourCount: number;
  dayCount: number;
  lifetimeCount: number;
};

export type IdentityCheckDeps = {
  /** Is the identity check switched on? Off means nothing is sent to the provider. */
  checkEnabled(): Promise<boolean>;
  /** Super-admin kill switch: when true, every vendor routes to manual review without calling BytID. */
  killSwitchEnabled?: () => Promise<boolean>;
  /** Per-user rate limit & lifetime cost cap counts. */
  quota?: (vendorProfileId: string) => Promise<IdentityQuota>;
  /** What the server already knows about this vendor's checks. */
  state(vendorProfileId: string): Promise<IdentityState>;
  /** Decrypted ID number and the liveness session, or null when either is missing. */
  loadInputs(vendorProfileId: string): Promise<IdentityCheckInputs | null>;
  /** Status of a liveness session. Never throws: an error is 'unknown'. */
  livenessStatus(sessionId: string): Promise<LivenessStatus>;
  /** One face match with a passed liveness session. Never throws. */
  faceMatch(request: { path: string; body: Record<string, unknown> }): Promise<FaceMatchCall>;
  /** Creates a hosted liveness session. Never throws. */
  createLiveness(request: { reference: string; redirectUrl: string }): Promise<LivenessStartCall>;
  /** Remembers which session the vendor was sent to. */
  recordLivenessSession(
    vendorProfileId: string,
    sessionId: string,
    meta?: { reference: string; consentVersion?: string },
  ): Promise<void>;
  /** Stores the verdict. Returns how many face mismatches this vendor has had so far. */
  recordVerdict(
    vendorProfileId: string,
    verdict: IdentityVerdict,
    meta?: { sessionId?: string; scoreData?: Record<string, number>; errorCode?: string },
  ): Promise<number>;
  /** Unique per call, so a retry never reuses a provider reference (which would be refused). */
  newReference(vendorProfileId: string): string;
};

export type IdentityState = {
  /** The profile's identity_check_status. */
  status: string;
  /** Face mismatches so far. */
  mismatches: number;
  /** True once the vendor's ID number is saved. A camera check is useless without it. */
  hasIdNumber: boolean;
};

/**
 * A vendor gets two face matches that can come back as a mismatch: the first try and one retry.
 * After the second mismatch an admin decides by hand. Mirrors record_vendor_identity_check().
 */
export const MAX_IDENTITY_MISMATCHES = 2;

export type IdentityHold = 'already_matched' | 'retries_used';

/**
 * Why a vendor may not start or run another paid check, or null when they may.
 * A passed vendor is never charged again. A vendor with no retries left goes to an admin.
 */
export function identityHold(state: IdentityState): IdentityHold | null {
  if (state.status === 'matched') {
    return 'already_matched';
  }
  if (state.status === 'mismatch_final' || state.mismatches >= MAX_IDENTITY_MISMATCHES) {
    return 'retries_used';
  }
  return null;
}

export type StartResult =
  | { result: 'skipped' }
  | { result: 'manual' }
  | { result: IdentityHold }
  | { result: 'no_inputs' }
  | { result: 'rate_limited' }
  | { result: 'cost_cap_reached' }
  | { result: 'started'; url: string }
  | { result: 'provider_rejected' }
  | { result: 'provider_unavailable' };

export type CheckResult =
  | { result: 'skipped' }
  | { result: IdentityHold }
  | { result: 'no_inputs' }
  | { result: 'liveness_pending' }
  | { result: 'liveness_failed' }
  | { result: 'matched' | 'manual' }
  /** A mismatch with one try left. */
  | { result: 'mismatch_retry' }
  /** A mismatch with no tries left. An admin decides. */
  | { result: 'mismatch' };

/** The provider path for each ID type. Both use the same body. */
export function faceMatchPath(kind: IdentityKind): string {
  return kind === 'nin' ? '/identity/nin/face-match' : '/identity/bvn/face-match';
}

/** Builds the request. Only the ID number, the passed liveness session and a reference are sent. */
export function buildFaceMatchRequest(
  inputs: IdentityCheckInputs,
  reference: string,
): { path: string; body: Record<string, unknown> } {
  return {
    path: faceMatchPath(inputs.kind),
    body: {
      id_number: inputs.idNumber,
      liveness_session_id: inputs.livenessSessionId,
      reference,
    },
  };
}

/** Starts a hosted liveness check. The vendor's browser is sent to the returned URL. */
export async function startVendorLivenessCheck(
  deps: IdentityCheckDeps,
  vendorProfileId: string,
  redirectUrl: string,
  consentVersion?: string,
): Promise<StartResult> {
  if (!(await deps.checkEnabled())) {
    return { result: 'skipped' };
  }
  if (deps.killSwitchEnabled && (await deps.killSwitchEnabled())) {
    await deps.recordVerdict(vendorProfileId, 'manual', { errorCode: 'kill_switch' });
    return { result: 'manual' };
  }
  const state = await deps.state(vendorProfileId);
  const hold = identityHold(state);
  if (hold) {
    return { result: hold };
  }
  // No camera check, and no charge, until there is an ID number to match the face against.
  if (!state.hasIdNumber) {
    return { result: 'no_inputs' };
  }
  if (deps.quota) {
    const q = await deps.quota(vendorProfileId);
    if (q.lifetimeCount >= IDENTITY_LIMITS.maxLifetime) {
      return { result: 'cost_cap_reached' };
    }
    if (q.hourCount >= IDENTITY_LIMITS.maxPerHour || q.dayCount >= IDENTITY_LIMITS.maxPerDay) {
      return { result: 'rate_limited' };
    }
  }
  const reference = deps.newReference(vendorProfileId);
  const call = await deps.createLiveness({ reference, redirectUrl });
  if (!call.ok) {
    return { result: call.reason === 'rejected' ? 'provider_rejected' : 'provider_unavailable' };
  }
  await deps.recordLivenessSession(vendorProfileId, call.sessionId, { reference, consentVersion });
  return { result: 'started', url: call.url };
}

export async function runVendorIdentityCheck(
  deps: IdentityCheckDeps,
  vendorProfileId: string,
): Promise<CheckResult> {
  if (!(await deps.checkEnabled())) {
    return { result: 'skipped' };
  }
  if (deps.killSwitchEnabled && (await deps.killSwitchEnabled())) {
    await deps.recordVerdict(vendorProfileId, 'manual', { errorCode: 'kill_switch' });
    return { result: 'manual' };
  }
  const hold = identityHold(await deps.state(vendorProfileId));
  if (hold) {
    return { result: hold };
  }

  const inputs = await deps.loadInputs(vendorProfileId);
  if (!inputs) {
    return { result: 'no_inputs' };
  }

  // A face match is only run once the vendor has passed the liveness check.
  const liveness = await deps.livenessStatus(inputs.livenessSessionId);
  if (liveness === 'failed' || liveness === 'expired') {
    return { result: 'liveness_failed' };
  }
  if (liveness !== 'passed') {
    return { result: 'liveness_pending' };
  }

  const request = buildFaceMatchRequest(inputs, deps.newReference(vendorProfileId));
  const call = await deps.faceMatch(request);

  // A provider failure is not a verdict. A person checks it by hand.
  const verdict: IdentityVerdict = call.ok ? bytidFaceMatchVerdict(call.body) : 'manual';
  const scoreData = call.ok ? bytidFaceMatchScores(call.body) : {};
  const errorCode = call.ok ? undefined : call.reason;

  const mismatches = await deps.recordVerdict(vendorProfileId, verdict, {
    sessionId: inputs.livenessSessionId,
    scoreData,
    errorCode,
  });

  if (verdict === 'mismatch') {
    return { result: mismatches < MAX_IDENTITY_MISMATCHES ? 'mismatch_retry' : 'mismatch' };
  }
  return { result: verdict };
}
