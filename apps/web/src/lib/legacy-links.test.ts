import { describe, expect, it } from 'vitest';
import { legacyRedirectTarget } from './legacy-links';

const ID = '3f2b7c1e-8a44-4d59-9f0e-5a7d2c9b1e60';

describe('legacyRedirectTarget (the 404 page redirect)', () => {
  it('rewrites an old request link to the query-string page', () => {
    expect(legacyRedirectTarget(`/app/request/${ID}`, '')).toBe(`/app/request/open/?id=${ID}`);
    expect(legacyRedirectTarget(`/app/request/${ID}/`, '')).toBe(`/app/request/open/?id=${ID}`);
    expect(legacyRedirectTarget(`/app/request/${ID}/success/`, '')).toBe(`/app/request/done/?id=${ID}`);
  });

  it('rewrites the other old shapes', () => {
    expect(legacyRedirectTarget('/app/requests/detail/', `?id=${ID}`)).toBe('/app/requests/');
    expect(legacyRedirectTarget('/app/invoice/', `?id=${ID}`)).toBe(`/checkout/?id=${ID}`);
    expect(legacyRedirectTarget(`/app/chat/${ID}`, '')).toBe(`/app/chat/open/?id=${ID}`);
    expect(legacyRedirectTarget('/app/', '?tab=plan')).toBe('/app/plan/');
    expect(legacyRedirectTarget('/vendor/bank-account/', '')).toBe('/vendor/account/payout/');
  });

  it('leaves pages that are served, and pages it does not know, alone (no loop)', () => {
    expect(legacyRedirectTarget('/app/request/open/', `?id=${ID}`)).toBeNull();
    expect(legacyRedirectTarget('/app/requests/', '')).toBeNull();
    expect(legacyRedirectTarget('/nope/', '')).toBeNull();
  });
});
