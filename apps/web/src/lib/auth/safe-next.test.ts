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

  it('keeps a pay link with its whole query through sign-in, sign-up and the confirmation link', () => {
    const pay = '/checkout/?id=7b0c2f4e-1111-4222-8333-944445555666&status=successful&tx_ref=AA%2F1';
    // What RequireAuth puts in the address, and what the sign-in page reads from it.
    const signIn = new URL(`/auth/sign-in/?next=${encodeURIComponent(safeNextPath(pay))}`, 'https://site.example');
    const atSignIn = safeNextPath(signIn.searchParams.get('next'));
    expect(atSignIn).toBe(pay);
    const callback = new URL(withNext('/auth/callback/', atSignIn), 'https://site.example');
    expect(callbackNextPath(callback.searchParams.get('next'))).toBe(pay);
    expect(callbackNextPath(encodeURIComponent(pay))).toBe(pay);
  });

  it('keeps only the payment page\'s own parameters and drops every other one', () => {
    const back = '/checkout/?id=p1&status=successful&tx_ref=AA-1&transaction_id=9&next=https%3A%2F%2Fevil.example&paid=1&%73tatus2=x#frag';
    expect(safeNextPath(back)).toBe('/checkout/?id=p1&status=successful&tx_ref=AA-1');
    expect(safeNextPath('/checkout/?payment=p1&utm=x')).toBe('/checkout/?payment=p1');
    expect(safeNextPath('/checkout/?evil=1')).toBe('/checkout/');
    expect(safeNextPath('/app/../checkout/?id=p1&x=1')).toBe('/checkout/?id=p1');
    expect(safeNextPath('/checkout/other/?id=p1')).toBe('/app/');
    // Other routes keep their query as before.
    expect(safeNextPath('/vendor/leads/?lead=1&filter=new')).toBe('/vendor/leads/?lead=1&filter=new');
  });

  it.each(['/checkout', '/checkoutx/?id=1', '/checkout-evil/?id=1', '/pay/?id=1', '/admin/?id=1', '/checkout/../admin/?id=1'])(
    'rejects the unknown route %s',
    (path) => {
      expect(safeNextPath(path)).toBe('/app/');
      expect(callbackNextPath(encodeURIComponent(path))).toBe('/app/');
    },
  );

  it('is carried to sign-up and into the confirmation link, then read back exactly', () => {
    const redirect = withNext('/auth/callback/', claim);
    const carried = new URL(redirect, 'https://site.example').searchParams.get('next');
    expect(carried).toBe(claim);
    expect(callbackNextPath(carried)).toBe(claim);
    expect(withNext('/auth/callback/', '/app/')).toBe('/auth/callback/');
    expect(withNext('/auth/sign-up/', 'https://evil.example/')).toBe('/auth/sign-up/');
  });
});
