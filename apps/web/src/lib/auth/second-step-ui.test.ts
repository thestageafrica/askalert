import { describe, expect, it, vi } from 'vitest';
import {
  challengeReducer, copyText, countdown, countdownAnnouncement, eraseDigit, methodsFor, protectionChecks, resendWaitSeconds,
  secondsUntil, startChallenge, typeDigits,
} from './second-step-ui';

describe('digit boxes', () => {
  it('a paste fills all six, from any box, ignoring spaces', () => {
    expect(typeDigits('', 0, '123456')).toEqual({ value: '123456', focus: 5, complete: true });
    expect(typeDigits('99', 3, ' 123 456 ')).toEqual({ value: '123456', focus: 5, complete: true });
    expect(typeDigits('', 0, 'abc')).toEqual({ value: '', focus: 0, complete: false });
  });

  it('typing moves on, and only the sixth digit sends it', () => {
    expect(typeDigits('', 0, '1')).toEqual({ value: '1', focus: 1, complete: false });
    expect(typeDigits('12345', 5, '6')).toEqual({ value: '123456', focus: 5, complete: true });
    expect(typeDigits('123456', 5, '6').complete).toBe(false);
  });

  it('backspace empties, then moves back', () => {
    expect(eraseDigit('123', 2)).toMatchObject({ value: '12', focus: 2 });
    expect(eraseDigit('12', 2)).toMatchObject({ value: '1', focus: 1 });
    expect(eraseDigit('123', 1)).toMatchObject({ value: '13', focus: 0 });
    expect(eraseDigit('', 0)).toMatchObject({ value: '', focus: 0 });
  });
});

describe('method switch', () => {
  it('keeps "remember this device" and clears the code', () => {
    let state = challengeReducer(startChallenge('code'), { type: 'remember', on: true });
    state = challengeReducer(state, { type: 'code', value: '123' });
    state = challengeReducer(state, { type: 'method', method: 'whatsapp' });
    expect(state).toEqual({ method: 'whatsapp', recovery: false, remember: true, code: '' });
    expect(challengeReducer(state, { type: 'method', method: 'email' }).remember).toBe(true);
    expect(challengeReducer(startChallenge('totp'), { type: 'recovery', on: true })).toMatchObject({ method: 'totp', recovery: true });
  });

  it('offers only what the account can pass with', () => {
    expect(methodsFor('totp', true)).toEqual(['totp']);
    expect(methodsFor('code', true)).toEqual(['email', 'whatsapp']);
    expect(methodsFor('code', false)).toEqual(['email']);
  });
});

describe('countdowns', () => {
  it('counts down to expired, announcing by the minute', () => {
    expect(countdown(272)).toBe('4:32');
    expect(countdown(-3)).toBe('0:00');
    expect(secondsUntil(10_000, 4_000)).toBe(6);
    expect(secondsUntil(10_000, 20_000)).toBe(0);
    expect(countdownAnnouncement(272)).toBe(countdownAnnouncement(241));
    expect(countdownAnnouncement(0)).toBe('The code has expired.');
  });

  it('waits a minute after an emailed code, ten after three', () => {
    expect(resendWaitSeconds(undefined)).toBe(60);
    expect(resendWaitSeconds('wait')).toBe(60);
    expect(resendWaitSeconds('too_many_sends')).toBe(600);
    expect(resendWaitSeconds('email_failed')).toBe(0);
  });
});

describe('copy and summary', () => {
  it('says copied only when it was', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await copyText('LOGIN 123 456', { writeText })).toBe(true);
    expect(writeText).toHaveBeenCalledWith('LOGIN 123 456');
    expect(await copyText('x', { writeText: vi.fn().mockRejectedValue(new Error('no')) })).toBe(false);
    expect(await copyText('x', undefined)).toBe(false);
  });

  it('marks each protection check done, to do or still loading', () => {
    const done = (input: Parameters<typeof protectionChecks>[0]) => protectionChecks(input).map((check) => check.done);
    expect(done({ password: null, twoFactor: null, whatsapp: false, unsavedCodes: false })).toEqual([null, null, false, null]);
    expect(done({ password: true, twoFactor: true, whatsapp: true, unsavedCodes: false })).toEqual([true, true, true, true]);
    expect(done({ password: true, twoFactor: true, whatsapp: true, unsavedCodes: true })).toEqual([true, true, true, false]);
    expect(done({ password: false, twoFactor: false, whatsapp: false, unsavedCodes: false })).toEqual([false, false, false, false]);
  });
});
