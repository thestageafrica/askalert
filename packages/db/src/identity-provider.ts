import { z } from 'zod';
import type { IdentityCheckStatus } from './vendor-verification';

/**
 * Reads Bytid responses and turns them into what we store. Only the verdict and the
 * session state are kept. Names, dates of birth and photos in a response are dropped here
 * and never stored or logged.
 */
export type IdentityVerdict = Extract<IdentityCheckStatus, 'matched' | 'mismatch' | 'manual'>;

export type LivenessStatus = 'pending' | 'passed' | 'failed' | 'expired' | 'unknown';

export type BytidEnvironment = 'sandbox' | 'production';

/**
 * Checks that the configured BytID environment matches the API key prefix so a sandbox key
 * can never run in production mode and a live key cannot run in sandbox mode.
 */
export function validateBytidEnvironment(
  rawEnv: string | undefined,
  apiKey: string,
): { ok: true; environment: BytidEnvironment } | { ok: false; code: 'config_missing' | 'env_mismatch' } {
  const key = apiKey.trim();
  if (!key) {
    return { ok: false, code: 'config_missing' };
  }
  const env = (rawEnv ?? '').trim().toLowerCase();
  const isTestKey = key.startsWith('uvk_test_') || key.startsWith('test-key');
  const isLiveKey = key.startsWith('uvk_live_');

  if (env === 'production') {
    if (isTestKey) return { ok: false, code: 'env_mismatch' };
    return { ok: true, environment: 'production' };
  }
  if (env === 'sandbox') {
    if (isLiveKey) return { ok: false, code: 'env_mismatch' };
    return { ok: true, environment: 'sandbox' };
  }
  if (env !== '') {
    return { ok: false, code: 'config_missing' };
  }
  return { ok: true, environment: isTestKey ? 'sandbox' : 'production' };
}

/** Extracts safe numeric match/liveness scores only. Never keeps photos or personal data. */
export function bytidFaceMatchScores(response: unknown): Record<string, number> {
  const parsed = faceMatchEnvelope.safeParse(response);
  if (!parsed.success) return {};
  const fm = parsed.data.data.face_match as Record<string, unknown> | null | undefined;
  if (!fm) return {};
  const out: Record<string, number> = {};
  for (const key of ['confidence', 'similarity', 'score', 'liveness_score']) {
    const v = fm[key];
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[key] = v;
    }
  }
  return out;
}

const faceMatchEnvelope = z
  .object({
    success: z.boolean(),
    data: z
      .object({
        status: z.string(),
        face_match: z.object({ status: z.string() }).passthrough().nullable().optional(),
      })
      .passthrough(),
  })
  .passthrough();

/**
 * Face-match verdict (Bytid docs, sandbox and live share the shape):
 * - verified + face matched          -> matched
 * - verified + face not matched      -> mismatch (the vendor is asked for more info, never rejected)
 * - anything else, or no verdict     -> manual (an admin decides by hand)
 */
export function bytidFaceMatchVerdict(response: unknown): IdentityVerdict {
  const parsed = faceMatchEnvelope.safeParse(response);
  if (!parsed.success) {
    return 'manual';
  }
  const { data } = parsed.data;
  if (data.status !== 'verified') {
    return 'manual';
  }
  const face = data.face_match?.status;
  if (face === 'matched') {
    return 'matched';
  }
  if (face === 'not_matched') {
    return 'mismatch';
  }
  return 'manual';
}

const livenessStatusEnvelope = z
  .object({
    data: z
      .object({
        status: z.enum(['pending', 'passed', 'failed', 'expired']),
        usable_for_face_match: z.boolean().optional(),
      })
      .passthrough(),
  })
  .passthrough();

/**
 * Liveness session state. Anything we cannot read is 'unknown', which means "not yet".
 * A passed session can be used for one face match only. Once it has been used, or it is
 * more than an hour old, it is no longer usable, so the vendor must start a new session.
 */
export function bytidLivenessStatus(response: unknown): LivenessStatus {
  const parsed = livenessStatusEnvelope.safeParse(response);
  if (!parsed.success) {
    return 'unknown';
  }
  const { status, usable_for_face_match: usable } = parsed.data.data;
  if (status === 'passed' && usable === false) {
    return 'expired';
  }
  return status;
}

const livenessCreatedEnvelope = z
  .object({
    data: z
      .object({
        id: z.string().min(1).max(100),
        url: z.string().url(),
      })
      .passthrough(),
  })
  .passthrough();

/** The session id and the hosted camera URL the vendor is sent to. Null when the reply is unusable. */
export function bytidLivenessSession(response: unknown): { sessionId: string; url: string } | null {
  const parsed = livenessCreatedEnvelope.safeParse(response);
  if (!parsed.success) {
    return null;
  }
  return { sessionId: parsed.data.data.id, url: parsed.data.data.url };
}
