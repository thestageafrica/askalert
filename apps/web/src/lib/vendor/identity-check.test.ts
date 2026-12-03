import { identityCheckDone } from '@askalert/db';
import { describe, expect, it } from 'vitest';
import {
  identityErrorMessage,
  identityMessageFor,
  identityMessageForStatus,
  identityReplySchema,
  identityStatusAfter,
  returnedFromLiveness,
} from './identity-check';

describe('identityReplySchema', () => {
  it('accepts a known result word', () => {
    expect(identityReplySchema.safeParse({ result: 'matched' }).success).toBe(true);
  });

  it('accepts a started reply with an https link', () => {
    expect(
      identityReplySchema.safeParse({ result: 'started', url: 'https://verify.example/liveness/x' })
        .success,
    ).toBe(true);
  });

  it('rejects an unknown result word', () => {
    expect(identityReplySchema.safeParse({ result: 'approved' }).success).toBe(false);
  });

  it('rejects a link that is not https', () => {
    expect(
      identityReplySchema.safeParse({ result: 'started', url: 'http://verify.example/liveness/x' })
        .success,
    ).toBe(false);
    expect(identityReplySchema.safeParse({ result: 'started', url: 'javascript:alert(1)' }).success).toBe(
      false,
    );
  });

  it('rejects anything that is not an object', () => {
    expect(identityReplySchema.safeParse(null).success).toBe(false);
    expect(identityReplySchema.safeParse('matched').success).toBe(false);
  });
});

describe('returnedFromLiveness', () => {
  it('is true when Bytid sent the vendor back with identity=done', () => {
    expect(returnedFromLiveness('?identity=done&liveness_session_id=abc&status=passed')).toBe(true);
  });

  it('is false for any other page visit', () => {
    expect(returnedFromLiveness('')).toBe(false);
    expect(returnedFromLiveness('?identity=start')).toBe(false);
    expect(returnedFromLiveness('?step=review')).toBe(false);
  });
});

describe('identityMessageFor', () => {
  it('tells a matched vendor the check passed', () => {
    expect(identityMessageFor('matched', 'check')).toEqual({
      tone: 'good',
      text: 'Your face check passed. You do not need to do it again.',
      next: null,
    });
  });

  it('tells a vendor who already passed not to check again, with no button', () => {
    const message = identityMessageFor('already_matched', 'start');
    expect(message.tone).toBe('good');
    expect(message.text).toMatch(/already passed/);
    expect(message.next).toBeNull();
  });

  it('accepts the already_matched reply from the server', () => {
    expect(identityReplySchema.safeParse({ result: 'already_matched' }).success).toBe(true);
  });

  it('never says a mismatch is a rejection', () => {
    const message = identityMessageFor('mismatch', 'check');
    expect(message.text).toMatch(/check by hand/);
    expect(message.text).not.toMatch(/reject|fail|fraud/i);
    expect(message.next).toBeNull();
  });

  it('tells the vendor they can still submit after the last try or a manual check', () => {
    for (const result of ['mismatch', 'retries_used', 'manual'] as const) {
      expect(identityMessageFor(result, 'check').text).toMatch(/submit your profile/);
    }
  });

  it('offers one more try after the first mismatch, with a way to start again', () => {
    const message = identityMessageFor('mismatch_retry', 'check');
    expect(message.tone).toBe('retry');
    expect(message.text).toMatch(/try once more/);
    expect(message.text).not.toMatch(/reject|fail|fraud/i);
    expect(message.next).toBe('start');
  });

  it('hands the vendor to our team after the last try, with no button', () => {
    for (const result of ['mismatch', 'retries_used'] as const) {
      const message = identityMessageFor(result, 'start');
      expect(message.text).toMatch(/check by hand/);
      expect(message.next).toBeNull();
    }
  });

  it('accepts the retry results from the server', () => {
    expect(identityReplySchema.safeParse({ result: 'mismatch_retry' }).success).toBe(true);
    expect(identityReplySchema.safeParse({ result: 'retries_used' }).success).toBe(true);
  });

  it('sends a manual result to our team with nothing more to do', () => {
    expect(identityMessageFor('manual', 'check').next).toBeNull();
  });

  it('asks the vendor to check again while liveness is still pending', () => {
    expect(identityMessageFor('liveness_pending', 'check')).toMatchObject({ tone: 'wait', next: 'check' });
  });

  it('asks the vendor to start again after a failed liveness check', () => {
    expect(identityMessageFor('liveness_failed', 'check')).toMatchObject({ tone: 'retry', next: 'start' });
  });

  it('asks for the ID number when it is missing', () => {
    expect(identityMessageFor('no_inputs', 'check').text).toMatch(/Add your ID number/);
  });

  it('says so when face checks are off', () => {
    expect(identityMessageFor('skipped', 'start').text).toMatch(/not needed right now/);
  });

  it('treats an unexpected reply as a failed try of the same action', () => {
    expect(identityMessageFor(undefined, 'start')).toEqual(identityErrorMessage('start'));
    expect(identityMessageFor('started', 'check').next).toBe('check');
  });
});

describe('identityStatusAfter', () => {
  it('moves to matched when the face matched', () => {
    expect(identityStatusAfter('matched', 'self_declared')).toBe('matched');
    expect(identityStatusAfter('already_matched', 'self_declared')).toBe('matched');
  });

  it('moves to manual when the provider could not decide', () => {
    expect(identityStatusAfter('manual', 'self_declared')).toBe('manual');
  });

  it('moves to mismatch after the first miss, and to mismatch_final after the second', () => {
    expect(identityStatusAfter('mismatch_retry', 'self_declared')).toBe('mismatch');
    expect(identityStatusAfter('mismatch', 'mismatch')).toBe('mismatch_final');
    expect(identityStatusAfter('retries_used', 'mismatch_final')).toBe('mismatch_final');
  });

  it('keeps the current status when nothing was decided', () => {
    for (const result of ['started', 'liveness_pending', 'liveness_failed', 'no_inputs', 'skipped', undefined] as const) {
      expect(identityStatusAfter(result, 'mismatch')).toBe('mismatch');
    }
  });

  it('only ever gives a status that lets a vendor submit when the check is really finished', () => {
    expect(identityCheckDone(identityStatusAfter('mismatch_retry', 'self_declared'))).toBe(false);
    expect(identityCheckDone(identityStatusAfter('mismatch', 'mismatch'))).toBe(true);
  });
});

describe('identityMessageForStatus', () => {
  it('shows nothing before the vendor has tried', () => {
    expect(identityMessageForStatus('self_declared')).toBeNull();
  });

  it('shows a passed check with no button', () => {
    expect(identityMessageForStatus('matched')).toMatchObject({ tone: 'good', next: null });
  });

  it('offers one more try after the first mismatch', () => {
    expect(identityMessageForStatus('mismatch')).toMatchObject({ tone: 'retry', next: 'start' });
  });

  it('shows no button once the check is with our team', () => {
    expect(identityMessageForStatus('manual')?.next).toBeNull();
    expect(identityMessageForStatus('mismatch_final')?.next).toBeNull();
  });

  it('shows nothing for an unknown status', () => {
    expect(identityMessageForStatus('weird')).toBeNull();
  });
});

describe('identityErrorMessage', () => {
  it('offers to try the same action again', () => {
    expect(identityErrorMessage('start')).toMatchObject({ tone: 'retry', next: 'start' });
    expect(identityErrorMessage('check')).toMatchObject({ tone: 'retry', next: 'check' });
  });

  it('never shows provider details', () => {
    expect(identityErrorMessage('start').text).not.toMatch(/bytid|http|token|status/i);
  });
});
