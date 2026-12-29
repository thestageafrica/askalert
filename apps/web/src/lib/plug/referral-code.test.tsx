import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ReferralCodeFieldView, offerLine } from '../../components/auth/referral-code-field';
import { submitSignUp, type SignUpClient } from '../auth/sign-up';
import { CODE_INVALID, cleanCode, codeMessage, groupCode, lateMessage, signUpSide } from './referral-code';

const props = {
  open: true, onOpen: () => undefined, code: '', onCode: () => undefined, invited: false, applied: false, busy: false, message: '', onApply: () => undefined, widget: null, bonusMinor: 0,
};
const show = (over: Partial<typeof props> = {}) => renderToStaticMarkup(<ReferralCodeFieldView {...props} {...over} />);

describe('the referral code on the sign-up form', () => {
  it('tidies what is typed or pasted, a whole invite link too', () => {
    expect(cleanCode(' k7m3-qab9 ')).toBe('K7M3QAB9');
    expect(cleanCode('https://www.askalert.com/p/K7M3QAB9?x=1')).toBe('K7M3QAB9');
    expect(cleanCode('K7M3QAB9ZZZ')).toBe('K7M3QAB9');
    expect(cleanCode(groupCode('K7M3QAB9'))).toBe('K7M3QAB9');
  });

  it('starts closed, and an opened invite shows as applied without its code', () => {
    const closed = show({ open: false });
    expect(closed).toContain('Have a referral code?');
    expect(closed).toContain('min-h-11');
    expect(closed).not.toContain('<input');
    expect(show({ invited: true })).toContain('Invite applied');
  });

  it('says what the person gets from the settings, and names the bonus only when there is one', () => {
    expect(show()).not.toContain('credit');
    expect(offerLine(20_000)).toContain('₦200.00 credit');
  });

  it('one sentence for every code that does not work, and never a reason', () => {
    expect(codeMessage('invalid')).toBe(CODE_INVALID);
    expect(codeMessage('revoked')).toBe(CODE_INVALID);
    expect(lateMessage('invalid')).toBe("That code isn't valid.");
    expect(lateMessage('not_usable')).toBe("This code can't be used for your account.");
  });

  it('knows the side from where the person is going', () => {
    expect([signUpSide('/app/'), signUpSide('/vendor/onboarding/')]).toEqual(['buyer', 'vendor']);
  });

  it('the sign-up carries the ticket only when there is one', async () => {
    const signUp = vi.fn(async () => ({ data: { user: null, session: null }, error: null }));
    const client = { rpc: async () => ({ data: false, error: null }), auth: { signUp } } as unknown as SignUpClient;
    const base = { email: 'a@b.test', password: 'x', displayName: 'A', phoneE164: '+2348000000001', redirectTo: '/' };
    await submitSignUp(client, { ...base, plugTicket: 't-1' });
    await submitSignUp(client, { ...base, plugTicket: null });
    const sent = (signUp.mock.calls as unknown as [{ options: { data: object } }][]).map(([input]) => input.options.data);
    expect(sent).toEqual([{ display_name: 'A', phone_e164: '+2348000000001', plug_ticket: 't-1' }, { display_name: 'A', phone_e164: '+2348000000001' }]);
  });
});
