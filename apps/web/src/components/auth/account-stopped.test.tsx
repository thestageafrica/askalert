import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { AccountState } from '../../lib/auth/account-state';

let View: typeof import('./account-stopped').AccountStoppedView;
beforeAll(async () => {
  vi.stubGlobal('React', React);
  View = (await import('./account-stopped')).AccountStoppedView;
}, 120_000);

const none = () => undefined;
const state = (over: Partial<AccountState>): AccountState => ({ state: 'suspended', case_id: 'c1', reason: 'unusual activity on your account', since: '2026-12-31T09:00:00Z', until: '2027-01-14T09:00:00Z', appeal: null, appeal_text: 1000, appeal_photos: 3, restrictions: [], ...over });
const draw = (over: Partial<AccountState>) => renderToStaticMarkup(<View state={state(over)} onSent={none} onSignOut={none} />);

describe('the only screen of a stopped account', () => {
  it('says why, until when, and how to ask again', () => {
    const html = draw({});
    for (const words of ['Your account is suspended', 'Reason: unusual activity on your account', 'Until 14 January 2027', 'Tell us what happened and why we should review this', 'Send appeal', 'Log out']) expect(html).toContain(words);
  });
  it('a ban has no end date, and an open appeal takes the place of the form', () => {
    const html = draw({ state: 'banned', until: null, appeal: { status: 'open', sent_at: '2027-01-02T09:00:00Z', decided_at: null, answer: '' } });
    expect(html).toContain('There is no end date.');
    expect(html).toContain('We have your appeal');
    expect(html).not.toContain('Send appeal');
  });
  it('shows our answer', () => {
    expect(draw({ appeal: { status: 'upheld', sent_at: '2027-01-02T09:00:00Z', decided_at: '2027-01-03T09:00:00Z', answer: 'Our decision stays.' } })).toContain('Our decision stays.');
  });
});
