import { describe, expect, it } from 'vitest';
import { callbackNextPath, safeNextPath, withNext } from './safe-next';

const claim = '/auth/claim/?token=ab%2Bc&x=1';

describe('next links', () => {
  it.each(['/app/', '/vendor/leads/?lead=1&filter=new', '/checkout/?id=2', claim])('accepts %s whole', (path) => {
    expect(safeNextPath(path)).toBe(path);
  });

  it.each([
    'https://evil.example/', '//evil.example/app/', '/\\evil.example', 'javascript:alert(1)', '/auth/sign-in/', '/plans',
    '/app/../auth/sign-in/', '/app/%2e%2e/plans', '/auth/claim/../../x', '/app/\n',
  ])('rejects %j', (path) => {
    expect(safeNextPath(path)).toBe('/app/');
  });

  it('is carried to sign-up and into the confirmation link, then read back exactly', () => {
    const redirect = withNext('/auth/callback/', claim);
    const carried = new URL(redirect, 'https://site.example').searchParams.get('next');
    expect(carried).toBe(claim);
    expect(callbackNextPath(carried)).toBe(claim);
    expect(withNext('/auth/callback/', '/app/')).toBe('/auth/callback/');
    expect(withNext('/auth/sign-up/', 'https://evil.example/')).toBe('/auth/sign-up/');
  });
});
