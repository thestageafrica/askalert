import { describe, expect, it } from 'vitest';
import {
  bytidFaceMatchScores,
  bytidFaceMatchVerdict,
  bytidLivenessSession,
  bytidLivenessStatus,
  validateBytidEnvironment,
} from './identity-provider';

function response(data: Record<string, unknown>) {
  return { success: true, data: { id: 'abc', reference: 'r1', ...data } };
}

describe('bytidFaceMatchVerdict', () => {
  it('returns matched when the record is verified and the face matches', () => {
    expect(
      bytidFaceMatchVerdict(response({ status: 'verified', face_match: { status: 'matched', score: 92 } })),
    ).toBe('matched');
  });

  it('returns mismatch when the face does not match, never a rejection', () => {
    expect(
      bytidFaceMatchVerdict(response({ status: 'verified', face_match: { status: 'not_matched' } })),
    ).toBe('mismatch');
  });

  it('sends an unavailable face match to a person', () => {
    expect(
      bytidFaceMatchVerdict(response({ status: 'verified', face_match: { status: 'unavailable' } })),
    ).toBe('manual');
  });

  it('sends a verified record with no face match to a person', () => {
    expect(bytidFaceMatchVerdict(response({ status: 'verified', face_match: null }))).toBe('manual');
  });

  it('sends a not found or failed lookup to a person', () => {
    expect(bytidFaceMatchVerdict(response({ status: 'not_found', face_match: null }))).toBe('manual');
    expect(bytidFaceMatchVerdict(response({ status: 'failed', face_match: null }))).toBe('manual');
  });

  it('sends an unreadable response to a person', () => {
    expect(bytidFaceMatchVerdict({ nonsense: true })).toBe('manual');
    expect(bytidFaceMatchVerdict(null)).toBe('manual');
    expect(bytidFaceMatchVerdict('oops')).toBe('manual');
  });

  it('never returns the name, date of birth or photo', () => {
    const verdict = bytidFaceMatchVerdict(
      response({
        status: 'verified',
        face_match: { status: 'matched', score: 92 },
        data: { first_name: 'ADAEZE', date_of_birth: '15-Jan-1990', photo: 'base64' },
      }),
    );
    expect(verdict).toBe('matched');
    expect(JSON.stringify(verdict)).not.toMatch(/ADAEZE|1990|base64/);
  });
});

describe('bytidLivenessStatus', () => {
  it('reads each known state', () => {
    for (const status of ['pending', 'passed', 'failed', 'expired'] as const) {
      expect(bytidLivenessStatus({ success: true, data: { status } })).toBe(status);
    }
  });

  it('treats a passed session that is already used or too old as expired', () => {
    expect(
      bytidLivenessStatus({ success: true, data: { status: 'passed', usable_for_face_match: false } }),
    ).toBe('expired');
  });

  it('treats a passed session that is still usable as passed', () => {
    expect(
      bytidLivenessStatus({ success: true, data: { status: 'passed', usable_for_face_match: true } }),
    ).toBe('passed');
  });

  it('treats anything else as unknown, which means not yet', () => {
    expect(bytidLivenessStatus({ success: true, data: { status: 'approved' } })).toBe('unknown');
    expect(bytidLivenessStatus({ success: true })).toBe('unknown');
    expect(bytidLivenessStatus(null)).toBe('unknown');
  });
});

describe('bytidLivenessSession', () => {
  it('returns the session id and the hosted URL', () => {
    expect(
      bytidLivenessSession({
        success: true,
        data: { id: '5f1d9c2a-3b7e-4c0d-8a6f-2e9b1c4d7a30', url: 'https://verify.example/liveness/x#t' },
      }),
    ).toEqual({
      sessionId: '5f1d9c2a-3b7e-4c0d-8a6f-2e9b1c4d7a30',
      url: 'https://verify.example/liveness/x#t',
    });
  });

  it('returns null when the reply has no usable id or URL', () => {
    expect(bytidLivenessSession({ success: true, data: { id: 'x' } })).toBeNull();
    expect(bytidLivenessSession({ success: true, data: { id: 'x', url: 'not a url' } })).toBeNull();
    expect(bytidLivenessSession(null)).toBeNull();
  });
});

describe('validateBytidEnvironment', () => {
  it('fails with config_missing when key is empty or env is unknown', () => {
    expect(validateBytidEnvironment('sandbox', '')).toEqual({ ok: false, code: 'config_missing' });
    expect(validateBytidEnvironment('staging', 'uvk_test_123')).toEqual({
      ok: false,
      code: 'config_missing',
    });
  });

  it('rejects sandbox key in production and live key in sandbox', () => {
    expect(validateBytidEnvironment('production', 'uvk_test_abc')).toEqual({
      ok: false,
      code: 'env_mismatch',
    });
    expect(validateBytidEnvironment('sandbox', 'uvk_live_abc')).toEqual({
      ok: false,
      code: 'env_mismatch',
    });
  });

  it('accepts matching key and env, or infers from prefix when env omitted', () => {
    expect(validateBytidEnvironment('sandbox', 'uvk_test_abc')).toEqual({
      ok: true,
      environment: 'sandbox',
    });
    expect(validateBytidEnvironment('production', 'uvk_live_abc')).toEqual({
      ok: true,
      environment: 'production',
    });
    expect(validateBytidEnvironment(undefined, 'uvk_test_abc')).toEqual({
      ok: true,
      environment: 'sandbox',
    });
    expect(validateBytidEnvironment(undefined, 'uvk_live_abc')).toEqual({
      ok: true,
      environment: 'production',
    });
  });
});

describe('bytidFaceMatchScores', () => {
  it('extracts only numeric scores and drops photos and PII', () => {
    expect(
      bytidFaceMatchScores({
        success: true,
        data: {
          status: 'verified',
          face_match: { status: 'matched', confidence: 0.98, similarity: 95, photo: 'base64' },
        },
      }),
    ).toEqual({ confidence: 0.98, similarity: 95 });
    expect(bytidFaceMatchScores(null)).toEqual({});
  });
});
